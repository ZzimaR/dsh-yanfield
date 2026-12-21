import assert from "node:assert/strict"

export async function checkManuscript({ api, agentRun, tool }) {
  const novelId = (await api("POST", "/novels", { title: "The missing key" })).data.id
  const create = async (title, content) => (await api("POST", "/chapters", { novelId, title, content })).data
  const first = await create("Storm", "<p>The <em>brass</em> key sank.</p><p>No brass key remained.</p>")
  const second = await create("Flood", "<p>She opened the gate with the brass key.</p>")
  const sessionId = (await api("POST", "/chat/sessions", { novelId, agentId: "supervisor" })).data.id
  const search = async (q, params = {}) => (await api("GET", "/book-search?" + new URLSearchParams({ novelId, q, ...params }))).data
  const results = await search("brass key")
  assert.equal(results.total, 3)
  assert.deepEqual(results.items.map(item => item.source.occurrence), [0, 1, 0])
  assert.equal((await search("brass key", { from: 2, to: 2 })).total, 1)
  assert.equal((await search("<em>")).total, 0)
  const other = (await api("POST", "/novels", { title: "Other" })).data.id
  await api("POST", "/chapters", { novelId: other, title: "Storm", content: "<p>brass key</p>" })
  assert.equal((await search("brass key")).total, 3)
  await api("POST", "/characters", { novelId, name: "Mira", currentState: "No brass key" })
  assert.equal((await search("brass key", { kind: "character" })).items[0].title, "Mira")

  const context = { novelId, sessionId, chapterId: second.id, taskMode: "research" }
  const verified = await agentRun("Where?", [
    tool("read", { kind: "chapter", id: first.id }),
    tool("verify_quotes", { quotes: ["brass key sank", "opened the gate"] }),
    "“brass key sank” and “opened the gate”",
  ], context)
  assert.deepEqual(verified.citations.map(c => c.quote), ["brass key sank"])
  assert.equal(verified.citations[0].updatedAt, first.updatedAt)
  assert.equal(verified.reading[0].complete, true)

  const audit = { topics: ["object"], from: 1, to: 2, firstId: first.id, lastId: second.id }
  const finding = {
    category: "object", severity: "conflict", reason: "The lost key reappears.", suggestion: "Clarify the recovery.",
    evidence: ["C1P1", "C2P1"],
  }
  const invalid = { ...finding, evidence: ["C1P1", "C2P99"] }
  const note = JSON.stringify({ summary: "Key", anchors: [1] })
  const run = await agentRun("Review the key", [note, note, JSON.stringify({ memory: "", findings: [finding, invalid] })], { ...context, audit })
  assert.equal(run.status, "complete")
  assert.equal(run.audit.unverified, 1)
  assert.equal(run.audit.findings.length, 1)
  assert.deepEqual(run.changes, [])
  const update = () => api("PATCH", "/ai/agent/" + run.id, {
    op: "finding", novelId, findingId: run.audit.findings[0].id, decision: "intentional", expectedUpdatedAt: run.updatedAt,
  })
  assert.equal((await update()).data.audit.findings[0].decision, "intentional")
  assert.equal((await update()).status, 409)
  assert.equal((await api("GET", "/chapters/" + first.id)).data.content, first.content)

  const more = []
  for (let i = 3; i <= 11; i++) more.push(await create(String(i), "<p>A quiet day.</p>"))
  const options = { ...context, audit: { ...audit, to: 11, lastId: more.at(-1).id } }
  const batch = JSON.stringify({ memory: "Key at the gate", findings: [] })
  const stopped = await agentRun("Full review", [...Array(11).fill(note), batch, { finish: "aborted" }], options)
  assert.equal(stopped.audit.through, 8)
  const resumed = await agentRun("Full review", [messages => {
    assert.match(JSON.stringify(messages), /Key at the gate/)
    return JSON.stringify({ memory: "", findings: [{ ...finding, evidence: ["C1P1", "C11P1"] }] })
  }], { ...context, retryRunId: stopped.id })
  assert.equal(resumed.audit.through, 11)
  assert.equal(resumed.review.finished, true)
  assert.deepEqual(resumed.audit.findings[0].evidence.map(e => e.chapterId), [first.id, more.at(-1).id])
  await api("DELETE", "/novels/" + other)
  await api("DELETE", "/novels/" + novelId)
  console.log("[dsh-yanfield] manuscript search, citations, audit and recovery ok")
}
