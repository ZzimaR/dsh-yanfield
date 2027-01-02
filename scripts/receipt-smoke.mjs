import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

// Exercise the real tool loop with a scripted model and in-memory materials.
const bundle = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../src/yanfield/lib/ai/agent/", import.meta.url)),
    contents: 'export { runTools } from "./loop"; export { messageTokens } from "./complete"',
  },
  bundle: true, platform: "node", format: "esm", write: false,
})
const { runTools, messageTokens } = await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].contents).toString("base64"))

const text = "窗台的灰里留着两道指印。".repeat(22)
const call = (id, name, args) => ({ id, name, input: JSON.stringify(args) })
const read = (id, card = "A", offset = 0) => call(id, "read", { kind: "character", id: card, offset })
const search = id => call(id, "search", { kind: "character" })
const tokens = messages => messages.reduce((total, message) => total + messageTokens(message), 0)
const results = messages => messages.filter(m => m.role === "tool").map(m => JSON.parse(m.content))

async function simulate(rounds, budget = 0, cards = () => []) {
  const run = { request: "核对人物资料", steps: [], changes: [], metrics: { repeatedReads: 0 } }
  const requests = []
  const workspace = {
    chapters: [], observed: new Map([["chapter:source", { content: text }]]),
    permitted() {}, cards, candidate() {}, pendingProse() {}, readContains: (_, quote) => text.includes(quote),
    resolveQuotes: value => value,
    search: () => ({ total: 1, items: [{ kind: "character", id: "A", title: "甲", summary: text }] }),
    readPage: ({ id, offset }) => id === "missing" ? { id, missing: true, title: text } : ({
      id, offset, nextOffset: offset + 200, updatedAt: id === "version" ? requests.length : 1,
      content: id === "long" ? text.repeat(5) : text,
    }),
  }
  const stream = runTools({
    run, request: { message: run.request }, workspace, budget, toolTokens: 0, checkpoint() {},
    messages: [{ role: "user", content: run.request }],
    policy: { allows: () => true, limits: { rounds: rounds.length + 1, calls: 60 } },
    async *complete(messages) {
      const round = rounds[requests.length]
      const calls = typeof round === "function" ? round(results(messages).at(-1)) : round
      requests.push(structuredClone(messages))
      if (calls) yield { type: "tool-calls", calls }
      else yield { type: "delta", text: "已核对。" }
    },
  })
  for await (const event of stream) assert.ok(event.type)
  assert.equal(requests.length, rounds.length + 1)
  return { run, requests, last: requests.at(-1) }
}

const batch = prefix => [
  ...Array.from({ length: 6 }, (_, i) => read(prefix + i, String(i))),
  search(prefix + "search"), read(prefix + "long", "long"),
]
const repeated = await simulate([batch("a"), batch("b")])
const receipts = repeated.last.filter(m => m.role === "tool")
const previous = structuredClone(receipts)
for (let i = 0; i < 8; i++) {
  assert.deepEqual(JSON.parse(receipts[i + 8].content), { sameResultAs: receipts[i].toolCallId })
  // The previous implementation already referenced duplicates over 1,024 characters.
  if (receipts[i].content.length <= 1024) previous[i + 8].content = receipts[i].content
}
assert.equal(repeated.run.metrics.repeatedReads, 8)
assert.ok(tokens(receipts) < tokens(previous))

const changed = await simulate([
  [read("a"), read("b"), read("c", "version")],
  [read("d", "version"), read("e", "A", 200), read("f", "B")],
])
const pages = results(changed.last)
assert.deepEqual(pages[1], { sameResultAs: "a" })
assert.equal(pages[2].updatedAt, 1)
assert.equal(pages[3].updatedAt, 2)
assert.equal(pages[4].offset, 200)
assert.equal(pages[5].id, "B")

const reused = await simulate([[read("a"), read("b")], [call("a", "read", {}), read("c")]])
assert.deepEqual(results(reused.requests[1])[1], { sameResultAs: "a" })
assert.equal(results(reused.last)[1].content, text)
assert.equal(results(reused.last)[2].ok, false)
assert.deepEqual(results(reused.last)[3], { sameResultAs: "b" })

const statuses = await simulate([[read("a", "missing"), read("b", "missing"), read("x".repeat(500)), read("c")]])
assert.equal(results(statuses.last)[1].missing, true)
assert.equal(results(statuses.last)[3].content, text)

const item = {
  kind: "character", fields: { name: "甲", goals: "核对记录", secrets: "痕迹" },
  evidence: [
    { field: "goals", sourceId: "source", quote: "窗台" },
    { field: "goals", sourceId: "source", quote: "指印" },
    { field: "secrets", sourceId: "source", quote: "指印" },
  ],
}
const rounds = [[call("write", "write", { items: [item] }), read("a")], [read("b"), read("c")]]
const full = await simulate(rounds)
const written = results(full.last)[0]
assert.equal(written.ok, true)
assert.equal(written.hint, undefined)
assert.equal(written.items[0].changeId, full.run.changes[0].id)
assert.deepEqual(written.items[0].evidence, ["goals", "secrets"].map(field => ({ field, sourceId: "source" })))
assert.deepEqual(full.run.changes[0].evidence.map(e => e.quote), ["窗台", "指印", "指印"])
const budget = tokens(full.last) - 1
const trimmed = await simulate(rounds, budget)
assert.ok(tokens(trimmed.last) <= budget)
assert.deepEqual(trimmed.last.map(m => m.role), ["user", "assistant", "tool", "tool", "user"])
assert.deepEqual(trimmed.last[1].toolCalls, rounds[1])
assert.equal(results(trimmed.last)[0].content, text)
assert.deepEqual(results(trimmed.last)[1], { sameResultAs: "b" })
assert.equal(JSON.parse(trimmed.last.at(-1).content).memory[0].id, trimmed.run.changes[0].id)

const partial = await simulate([[call("write", "write", {
  items: [item, { kind: "character", fields: { name: "乙", role: "invalid" } }],
})]])
const failed = results(partial.last)[0]
assert.equal(failed.accepted, 1)
assert.match(failed.hint, /retryId/)
assert.ok(failed.items[1].retryable && failed.items[1].retryId && failed.items[1].error)

// A failed creation may recover only its own label. Each retry still has to
// supply valid fields, evidence and a matching local receipt.
const writeBatch = (id, ...items) => [call(id, "write", { items })]
const clue = { kind: "foreshadow", fields: { title: "指印", tags: ["invalid"] } }
const corrected = await simulate([
  writeBatch("create", clue, { kind: "character", fields: { name: "乙", role: "invalid" } }),
  ({ items }) => writeBatch("correct",
    { kind: "character", id: items[1].retryId, fields: { role: "supporting" } },
    { kind: "foreshadow", id: items[0].retryId, fields: { description: "两道指印" },
      evidence: [{ field: "description", sourceId: "source", quote: "未核实" }] }),
  ({ items }) => {
    assert.equal(items[0].ok, true)
    assert.equal(items[1].ok, false)
    return writeBatch("cite", { kind: "foreshadow", id: items[1].retryId, fields: { description: "两道指印" },
      evidence: [{ field: "description", sourceId: "source", quote: "两道指印" }] })
  },
])
assert.equal(corrected.run.incomplete, undefined)
assert.deepEqual(corrected.run.changes.map(c => [c.targetId, c.after]), [
  [null, { name: "乙", role: "supporting" }], [null, { title: "指印", description: "两道指印" }],
])
const scoped = await simulate([
  writeBatch("create", clue),
  ({ items: [failed] }) => writeBatch("retry",
    { kind: "world", id: failed.retryId, fields: { summary: "灰尘" } },
    { kind: "foreshadow", id: "retry_unknown", fields: { description: "灰尘" } },
    { kind: "foreshadow", id: failed.retryId, fields: { title: " ", description: "灰尘" } },
    { kind: "foreshadow", id: failed.retryId, fields: { title: "改名", description: "灰尘" } }),
])
assert.deepEqual(results(scoped.last).at(-1).items.map(entry => entry.ok), [false, false, false, true])
assert.deepEqual(scoped.run.changes.map(c => [c.targetId, c.title]), [[null, "改名"]])
const duplicate = await simulate([
  writeBatch("create", clue),
  ({ items: [failed] }) => writeBatch("retry",
    { kind: "foreshadow", id: failed.retryId, fields: { description: "新内容" } }),
], 0, () => [{ id: "saved", title: "指印" }])
assert.equal(duplicate.run.changes.length, 0)
assert.match(results(duplicate.last).at(-1).items[0].error.message, /已存在同名资料/)
console.log("Receipt smoke passed. Estimated tool-result tokens for two identical batches:", tokens(previous), "->", tokens(receipts))
