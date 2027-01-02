import assert from "node:assert/strict"
import { build } from "esbuild"
import { fileURLToPath } from "node:url"

const bundle = await build({
  stdin: {
    resolveDir: fileURLToPath(new URL("../src/yanfield/lib/", import.meta.url)),
    contents: 'export * from "./archive-coverage"; export * from "./editor/agent-review"; export * from "./ai/agent/client"; export * from "../app/api/ai/sse"; export * from "../components/ai/editor-shortcuts"; export { installLocaleBridge } from "./i18n/core"',
  },
  bundle: true, platform: "browser", format: "esm", write: false,
})
const { archiveCoverage, reviewUnits, retainReviewChoices, selectedReviewBlocks, commitAgent, updateCandidate, AGENT_UPDATED, sseResponse, hasActiveAiStreams,
  editorShortcut, shortcutLabels, shortcutError, installLocaleBridge } =
  await import("data:text/javascript;base64," + Buffer.from(bundle.outputFiles[0].text).toString("base64"))

// Quick actions use the live UI language and must never queue across chats or silently widen context.
{
  const context = { includeSelection: true, outlineOnly: false }
  const passage = "钟停了。"
  const restore = installLocaleBridge({ getLocale: () => "en", subscribe: () => () => {} })
  try {
    for (const key of Object.keys(shortcutLabels)) {
      const task = editorShortcut(key, "chapter-a", passage)
      assert.equal(task.autoSend, true)
      assert.equal(task.taskId, "shortcut-" + key)
      assert.deepEqual(task.reference, { type: "chapter", id: "chapter-a", label: "Current chapter" })
      assert.doesNotMatch(task.prompt + task.taskLabel, /\p{Script=Han}/u)
      assert.equal(shortcutError(task, "auto", context, false), undefined)
      assert.match(shortcutError(task, "auto", context, true), /still running/i)
      if (["deai", "expand", "polish"].includes(key)) {
        assert.equal(task.selection, passage)
        assert.equal(shortcutError(task, "revise", context, false), undefined)
        assert.match(shortcutError(editorShortcut(key, "chapter-a", "  "), "auto", context, false), /select/i)
        assert.match(shortcutError(task, "auto", { ...context, includeSelection: false }, false), /selected text/i)
        assert.match(shortcutError(task, "auto", { ...context, outlineOnly: true }, false), /outlines only/i)
        for (const mode of ["draft", "review", "research", "materials", "plan"]) {
          assert.match(shortcutError(task, mode, context, false), /Revise existing prose/)
        }
      } else assert.equal(task.selection, undefined)
    }
    const next = editorShortcut("continue", "chapter-a", passage)
    assert.equal(editorShortcut("deai", "chapter-a", passage).taskLabel, "De-AI the Prose")
    assert.equal(shortcutError(next, "draft", { ...context, includeSelection: false }, false), undefined)
    assert.match(shortcutError(next, "revise", context, false), /Collaborate/)
  } finally {
    restore()
  }
  assert.match(editorShortcut("deai", "chapter-a", passage).prompt, /去 AI 味/)
}

const coverage = archiveCoverage([{ id: "a" }, { id: "b" }], [
  { chapterId: null, status: "fresh", conflicts: [] },
  { chapterId: "removed", status: "stale", conflicts: [] },
  { chapterId: "a", status: "pending", conflicts: [] },
])
assert.equal(coverage.archivedCount, 1)
assert.equal(coverage.pendingCount, 1)
assert.deepEqual(coverage.missingChapters, [{ id: "b" }])
assert.equal(coverage.freshCount + coverage.staleCount, 0)

// Two rewrites of the same paragraph (and two new drafts) share the review unit ID.
for (const before of ["<p>Old</p>", ""]) {
  const first = { key: "first", before, after: "<p>Draft A</p>" }
  const other = { ...first, key: "other" }
  const revised = { ...first, after: "<p>Draft B</p>" }
  const [{ id }] = reviewUnits(before, first.after)
  assert.equal(reviewUnits(before, revised.after)[0].id, id)
  const choices = { first: { ...first, decisions: { [id]: true } }, other: { ...other, decisions: { [id]: false } } }
  assert.equal(retainReviewChoices(choices, [first, other]), choices)
  assert.deepEqual(retainReviewChoices(choices, [revised, other]), { other: choices.other })
}

// Both entry points must preserve a partial review and distinguish none from all.
{
  const before = "<p>One</p>"
  const after = before + "<p>Two</p><p>Three</p><p>Four</p>"
  const [skip, keep] = reviewUnits(before, after)
  const draft = { before, after, decisions: { [skip.id]: false, [keep.id]: true } }
  const choices = { "run:a": draft, "other:b": draft }
  assert.deepEqual(selectedReviewBlocks(choices, "run:a", before, after), keep.ids)
  assert.equal(selectedReviewBlocks(choices, "run:a", before, after + "<p>New</p>"), undefined)
  assert.deepEqual(retainReviewChoices(choices, [], "run"), { "other:b": draft })
  delete draft.decisions[keep.id]
  assert.deepEqual(selectedReviewBlocks(choices, "run:a", before, after), [])
  delete draft.decisions[skip.id]
  assert.equal(selectedReviewBlocks(choices, "run:a", before, after), undefined)
}

const originalWindow = globalThis.window
const originalFetch = globalThis.fetch
try {
  const run = { id: "run", novelId: "book", updatedAt: "v1" }
  const saved = { ...run, updatedAt: "v2", changes: [{ kind: "chapter", state: "applied", appliedId: "current" }] }
  const updates = []
  globalThis.window = new EventTarget()
  window.addEventListener(AGENT_UPDATED, event => updates.push(event.detail.id))
  const requests = []
  globalThis.fetch = async (url, options) => {
    requests.push(JSON.parse(options.body))
    return Response.json(saved)
  }
  await updateCandidate(run, "draft", { op: "restore-version", index: 0 })
  await updateCandidate(run, "draft", { op: "reject" })
  assert.deepEqual(requests.map(r => [r.op, r.expectedUpdatedAt]), [["restore-version", "v1"], ["reject", "v1"]])
  assert.deepEqual(updates, ["run", "run"])

  const steps = []
  const bridge = {
    setReadOnly: locked => steps.push(locked ? "lock" : "unlock"),
    flush: async () => steps.push("flush"),
    getChapterId: () => "current",
    syncSaved: () => steps.push("sync"),
  }
  globalThis.fetch = async (url, options) => {
    steps.push(options.method ?? "GET")
    return Response.json(options.method === "POST" ? saved : { id: "current" })
  }
  await commitAgent(run, { selections: [{ id: "draft" }] }, bridge)
  assert.deepEqual(steps, ["lock", "flush", "POST", "GET", "sync", "unlock"])
  assert.deepEqual(updates, ["run", "run", "run"])
  globalThis.fetch = async () => Response.json({ error: "conflict" }, { status: 409 })
  await assert.rejects(commitAgent(run, { op: "undo" }, bridge), { status: 409 })
  assert.deepEqual(steps.slice(-3), ["lock", "flush", "unlock"])
} finally {
  globalThis.fetch = originalFetch
  if (originalWindow === undefined) delete globalThis.window
  else globalThis.window = originalWindow
}
{
  let produced = 0
  let released = false
  const stream = sseResponse(async function* (signal) {
    try {
      while (produced < 10) yield { type: "delta", text: String(++produced) }
    } finally {
      released = signal.aborted
    }
  }).body.getReader()
  await stream.read()
  await new Promise(resolve => setImmediate(resolve))
  assert(produced <= 2, "slow clients must not accumulate the full stream")
  assert(hasActiveAiStreams())
  await stream.cancel()
  assert(released && !hasActiveAiStreams())

  const started = Promise.withResolvers()
  const pending = sseResponse(async function* (signal) {
    started.resolve()
    await new Promise(resolve => signal.addEventListener("abort", resolve, { once: true }))
    signal.throwIfAborted()
  }).body.getReader()
  const read = pending.read()
  await started.promise
  await pending.cancel()
  assert.equal((await read).done, true)
  assert(!hasActiveAiStreams())
}
console.log("[dsh-yanfield] review, commit and stream cancellation ok")
