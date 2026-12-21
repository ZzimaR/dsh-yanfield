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
  const outlined = (await api("POST", "/novels", { title: "Seasons" })).data.id
  const volume = (await api("POST", "/volumes", { novelId: outlined, title: "Spring" })).data
  await api("POST", "/chapters", { novelId: outlined, volumeId: volume.id, title: "March" })
  await api("PATCH", "/outlines/volume/" + volume.id, { summary: "Snow melts", expectedUpdatedAt: null })
  assert.deepEqual((await search("Snow melts", { novelId: outlined })).items[0].outline, { kind: "volume", id: volume.id })
  const other = (await api("POST", "/novels", { title: "Other" })).data.id
  await api("POST", "/chapters", { novelId: other, title: "Storm", content: "<p>brass key</p>" })
  assert.equal((await search("brass key")).total, 3)
  await api("POST", "/characters", { novelId, name: "Mira", aliases: ["Captain"], currentState: "No brass key" })
  assert.equal((await search("brass key", { kind: "character" })).items[0].title, "Mira")

  const context = { novelId, sessionId, chapterId: second.id, taskMode: "research" }
  const locations = tool("search", { match: "chapters", query: "brass key" })
  await agentRun("Which chapters mention the key?", [tool("search", { match: "chapters", scope: "book", query: "brass key" }), messages => {
    const result = JSON.parse(messages.filter(m => m.role === "tool").at(-1).content[0].text)
    assert.deepEqual(result.hits.map(h => [h.chapterNumber, h.count]), [[1, 2], [2, 1]])
    assert.equal(result.occurrencesFound, 3)
    assert.equal(result.nextOffset, null)
    return "Both."
  }], { ...context, chapterId: first.id })
  const partialSearch = await agentRun("Up to this point?", [locations, messages => {
    const result = JSON.parse(messages.filter(m => m.role === "tool").at(-1).content[0].text)
    assert.equal(result.total, 1)
    assert.equal(result.throughChapter, 1)
    assert.equal(result.unsearchedFromChapter, 2)
    return "Storm."
  }], { ...context, chapterId: first.id })
  assert.deepEqual(partialSearch.searchScope, { throughChapter: 1, totalChapters: 2 })
  await agentRun("Look up Mira", [tool("search", { match: "chapters", query: "Mira" }), messages => {
    const result = JSON.parse(messages.filter(m => m.role === "tool").at(-1).content[0].text)
    assert.equal(result.total, 0)
    assert.deepEqual(result.relatedNames, ["Captain"])
    return "No literal match."
  }], context)
  const malformed = { finish: "error", failure: { message: 'Tool call "write": invalid JSON\n\nReceived arguments:\nprivate draft' } }
  const recovered = await agentRun("Check the gate", [malformed, "No gate."], context)
  assert.equal(recovered.status, "complete")
  const rejected = await agentRun("Check the gate", [malformed, malformed], context)
  assert.equal(rejected.status, "error")
  assert.doesNotMatch(JSON.stringify(rejected), /private draft/)
  assert.match(rejected.error, /工具参数/)
  const pastEnd = await agentRun("Read beyond the end", [
    tool("read", { kind: "chapter", id: first.id, offset: first.content.length + 1 }), "No excerpt.",
  ], context)
  assert.equal(pastEnd.status, "complete")
  assert.deepEqual(pastEnd.reading, [])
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
  const assessment = { index: 0, facts: ["The key sank.", "The key was used."], verdict: "possible" }
  const verdict = JSON.stringify({ assessments: [assessment] })
  const duplicate = JSON.stringify({ assessments: [assessment, { ...assessment, verdict: "discard" }] })
  const retry = await agentRun("Review malformed verdicts", ["invalid", note, note,
    JSON.stringify({ memory: "", findings: [finding, ...Array(8).fill(invalid)] }), duplicate, verdict], { ...context, audit })
  assert.equal(retry.audit.omitted, 1)
  assert.equal(retry.audit.unverified, 7)
  assert.equal(retry.audit.findings[0].severity, "possible")
  assert.equal(retry.metrics.requests, 6)
  const bad = await agentRun("Review invalid responses", [note, note, "{}", "{}"], { ...context, audit })
  assert.equal(bad.status, "error")
  assert.equal(bad.audit.through, 0)
  assert.equal(bad.metrics.requests, 4)
  const recent = async id => (await api("GET", "/ai/agent?view=recent-audits&novelId=" + id)).data.items
  assert.deepEqual((await recent(novelId)).map(item => [item.id, item.count]), [[retry.id, 1]])
  assert.deepEqual(await recent(other), [])
  const run = await agentRun("Review the key", [note, note, JSON.stringify({ memory: "", findings: [finding, invalid, finding] }), messages => {
    assert.match(JSON.stringify(messages), /The brass key sank/)
    assert.match(JSON.stringify(messages), /No brass key remained/)
    return JSON.stringify({ assessments: [assessment, { ...assessment, index: 1, verdict: "discard" }] })
  }], { ...context, audit })
  assert.equal(run.status, "complete")
  assert.equal(run.audit.unverified, 1)
  assert.equal(run.audit.findings.length, 1)
  assert.equal(run.audit.findings[0].severity, "possible")
  assert.deepEqual(run.changes, [])
  const update = () => api("PATCH", "/ai/agent/" + run.id, {
    op: "finding", novelId, findingId: run.audit.findings[0].id, decision: "intentional", expectedUpdatedAt: run.updatedAt,
  })
  assert.equal((await update()).data.audit.findings[0].decision, "intentional")
  assert.equal((await update()).status, 409)
  assert.equal((await api("GET", "/chapters/" + first.id)).data.content, first.content)

  const revision = { chapterId: first.id, updatedAt: first.updatedAt }
  const fixed = await agentRun("Revise only the loss", [
    tool("read", { kind: "chapter", id: second.id }),
    tool("edit_prose", { mode: "rewrite", id: second.id, instruction: "Wrong chapter" }),
    tool("read", { kind: "chapter", id: first.id }),
    tool("edit_prose", { mode: "rewrite", id: first.id, instruction: "Clarify the loss" }),
    "The brass key sank.\nNo brass key remained.", "The brass key sank beyond reach.", "Done.",
  ], { ...context, revision, selection: "gate", continuesCandidate: true })
  assert.equal(fixed.chapterId, first.id)
  assert.equal(fixed.requestContext.selection, undefined)
  assert.equal(fixed.requestContext.taskMode, "revise")
  assert.deepEqual(fixed.changes.map(c => c.targetId), [first.id])
  assert.match(fixed.changes[0].after.content, /beyond reach/)
  const more = []
  for (let i = 3; i <= 11; i++) more.push(await create(String(i), "<p>A quiet day.</p>"))
  const options = { ...context, audit: { ...audit, to: 11, lastId: more.at(-1).id } }
  const batch = JSON.stringify({ memory: "Key at the gate", findings: [] })
  const stopped = await agentRun("Full review", [...Array(11).fill(note), batch, { finish: "aborted" }], options)
  assert.equal(stopped.audit.through, 8)
  const resumed = await agentRun("Full review", [messages => {
    assert.match(JSON.stringify(messages), /Key at the gate/)
    return JSON.stringify({ memory: "", findings: [{ ...finding, evidence: ["C1P1", "C11P1"] }] })
  }, verdict], { ...context, retryRunId: stopped.id })
  assert.equal(resumed.audit.through, 11)
  assert.equal(resumed.review.finished, true)
  assert.deepEqual(resumed.audit.findings[0].evidence.map(e => e.chapterId), [first.id, more.at(-1).id])
  const long = await create("Letter", "<p>" + "Where did the key go? ".repeat(60) + "End of letter.</p>")
  const readLetter = () => tool("read", { kind: "chapter", id: long.id })
  await agentRun("Check the letter twice", [readLetter(), readLetter(), messages => {
    const receipts = messages.filter(m => m.role === "tool").slice(-2).map(m => m.content[0].text)
    assert.match(receipts[0], /End of letter/)
    assert.ok(JSON.parse(receipts[1]).sameResultAs)
    return "Checked."
  }], { ...context, chapterId: long.id })
  await api("DELETE", "/novels/" + other)
  await api("DELETE", "/novels/" + novelId)
  console.log("[dsh-yanfield] manuscript search, citations, audit and recovery ok")
}
