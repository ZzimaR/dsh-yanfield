import assert from "node:assert/strict"
import { EventEmitter } from "node:events"
import { Readable } from "node:stream"

export async function checkWriterCompare({ api, call, handler, scriptedReplies, requestedRoutes, requestCaps, writers }) {
  const novelId = (await api("POST", "/novels", { title: "Comparison fixture" })).data.id
  const content = "<p><strong>PRIVATE</strong> One</p><p></p><p>Two PRIVATE</p>"
  const chapter = (await api("POST", "/chapters", { novelId, title: "Hidden title", content })).data
  const path = "/chapters/" + chapter.id
  const selection = "One\n\nTwo"
  const passage = {
    novelId, chapterId: chapter.id, expectedUpdatedAt: chapter.updatedAt, selection,
    range: { from: 8, to: 8 + selection.length, startLine: 1, endLine: 3 },
  }
  const instruction = "Make the opening brisk."
  const body = { ...passage, instruction, writers, locale: "en", context: { maxTokens: 600 } }
  const compare = patch => call("POST", "/yanfield/api/ai/compare", JSON.stringify({ ...body, ...patch }))
  const save = replacements => api("PATCH", "/ai/compare", { ...passage, replacements })
  const baseline = requestedRoutes.length
  assert.equal((await compare({ writers: [writers[0], writers[0]] })).status, 400)
  assert.equal((await compare({ writers: [writers[0], { ...writers[1], model: "unknown" }] })).status, 400)
  assert.equal((await compare({ selection: "unmatched" })).status, 409)
  assert.equal((await compare({ novelId: "wrong" })).status, 404)
  assert.equal((await compare({ context: { outlineOnly: true } })).status, 403)
  assert.equal((await compare({ context: { contextBudget: 1 } })).status, 400)
  const settings = (await api("GET", "/settings")).data
  const configure = async patch => assert.equal((await api("PATCH", "/settings", patch)).status, 200)
  await configure({ defaultContext: { includeSelection: false } })
  assert.equal((await compare({ context: { includeSelection: true } })).status, 403)
  await configure({ defaultContext: { includeSelection: settings.defaultContext.includeSelection }, agentTokenLimit: 1 })
  assert.equal((await compare()).status, 400)
  await configure({ agentTokenLimit: settings.agentTokenLimit, agentCostLimit: 0.001 })
  assert.equal((await compare()).status, 400)
  await configure({ agentCostLimit: settings.agentCostLimit })
  assert.equal(requestedRoutes.length, baseline)

  const first = { id: 1, text: "Red & gold" }
  const second = { id: 3, text: "Blue" }
  const draft = (...replacements) => JSON.stringify({ replacements })
  const events = async (...fixtures) => {
    assert.equal(scriptedReplies.length, 0)
    scriptedReplies.push(...fixtures)
    const response = await compare()
    assert.equal(response.status, 200, response.body)
    const results = response.body.split(/\r?\n/).filter(line => line.startsWith("data: "))
      .map(line => JSON.parse(line.slice(6))).sort((a, b) => a.side - b.side)
    assert.deepEqual(results.map(item => item.type), ["writer-result", "writer-result"])
    assert.deepEqual(results.map(item => item.side), [0, 1])
    assert.deepEqual(requestCaps.slice(-2), [600, 600])
    assert.ok(results.every(item => item.tokens > 0))
    return results.map(item => item.replacements)
  }
  let release
  const gate = new Promise(resolve => { release = resolve })
  const prompts = []
  const pair = await events(async messages => {
    prompts.push(messages)
    let timer
    try {
      await Promise.race([gate, new Promise((_, reject) => { timer = setTimeout(reject, 2500) })])
      return draft(first)
    } finally {
      clearTimeout(timer)
    }
  }, messages => {
    prompts.push(messages)
    release()
    return draft(second)
  })
  assert.deepEqual(pair, [[first], [second]])
  const contentOf = messages => messages.map(({ role, content }) => ({ role, content }))
  assert.deepEqual(contentOf(prompts[0]), contentOf(prompts[1]))
  assert.doesNotMatch(JSON.stringify(prompts), /PRIVATE|Hidden title/)
  assert.deepEqual(JSON.parse(prompts[0].at(-1).content[0].text), {
    instruction, fragments: [{ id: 1, text: "One" }, { id: 3, text: "Two" }],
  })
  const cut = { id: 3, text: "" }
  const clearAll = [{ id: 1, text: "" }, cut]
  assert.deepEqual(await events(draft(cut), draft(...clearAll)), [[cut], null])
  assert.equal((await save(clearAll)).status, 400)
  assert.deepEqual(await events(draft(first), draft(first, first)), [[first], null])
  assert.deepEqual(await events({ reply: draft(first), finish: "max-tokens" }, draft(second)), [null, [second]])
  // A user may close the dialog before either writer has emitted a draft.
  const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(body))]), {
    method: "POST", url: "/yanfield/api/ai/compare", headers: { "content-type": "application/json" },
  })
  const res = Object.assign(new EventEmitter(), {
    setHeader() {}, end() {}, destroyed: false, write() { return true },
  })
  const signals = []
  const waiting = (_, __, signal) => new Promise(resolve => {
    signals.push(signal)
    signal.addEventListener("abort", () => resolve(""), { once: true })
    if (signals.length === 2) setImmediate(() => {
      res.destroyed = true
      res.emit("close")
    })
  })
  scriptedReplies.push(waiting, waiting)
  let deadline
  try {
    await Promise.race([handler(req, res), new Promise((_, reject) => {
      deadline = setTimeout(() => reject(new Error("Writers did not stop after cancellation")), 3000)
    })])
    await new Promise(resolve => setImmediate(resolve))
    assert.deepEqual(signals.map(signal => signal.aborted), [true, true])
  } finally {
    clearTimeout(deadline)
  }
  for (const invalid of [[first, first], [{ id: 2, text: "Extra" }], [{ id: 1, text: "<h1>Title</h1>" }]]) {
    assert.equal((await save(invalid)).status, 400)
  }
  assert.equal((await api("GET", path)).data.content, content)
  assert.deepEqual((await api("GET", path + "/versions")).data.items, [])
  const accepted = await save(pair.flat())
  assert.equal(accepted.status, 200)
  assert.equal(accepted.data.content, "<p><strong>PRIVATE</strong> Red &amp; gold</p><p></p><p>Blue PRIVATE</p>")
  assert.equal((await save([second])).status, 409)
  const versions = (await api("GET", path + "/versions")).data.items
  assert.equal(versions.length, 1)
  const restored = await api("PATCH", path + "/versions/" + versions[0].id, { expectedUpdatedAt: accepted.data.updatedAt })
  assert.equal(restored.data.content, content)
  await api("DELETE", "/novels/" + novelId)
}
