import assert from "node:assert/strict"
import { DatabaseSync } from "node:sqlite"
import "./archive-trace-smoke.mjs"

export async function checkReviewRegressions({ api, call, dbPath, agentRun, tool, reply, scriptedReplies }) {
  // Directory and archive regressions use an isolated book within the temporary host.
  const { id: reviewBook } = (await api("POST", "/novels", { title: "Directory and archive regression fixture" })).data
  const reviewVolume = async title => (await api("POST", "/volumes", { novelId: reviewBook, title })).data.id
  const firstVolume = await reviewVolume("First volume")
  const secondVolume = await reviewVolume("Second volume")
  const reviewChapter = async (volumeId, title, content = "<p>Original manuscript.</p>") =>
    (await api("POST", "/chapters", { novelId: reviewBook, volumeId, title, content })).data
  const [anchorOne, deletedOne, deletedTwo, anchorTwo] = await Promise.all(
    ["Anchor A", "Delete A", "Delete B", "Anchor B"].map(title => reviewChapter(firstVolume, title)),
  )
  for (const removed of [deletedOne, deletedTwo]) assert.equal((await api("DELETE", `/chapters/${removed.id}`)).status, 200)
  const appended = await reviewChapter(firstVolume, "Appended")
  assert.equal(appended.orderIndex, anchorTwo.orderIndex + 1)
  const fixtureOrder = async () => (await api("GET", `/novels/${reviewBook}/tree`)).data.volumes[0].chapters.map(item => item.title)
  const initialFixtureOrder = [anchorOne.title, anchorTwo.title, appended.title]
  assert.deepEqual(await fixtureOrder(), initialFixtureOrder)

  const insertionContext = { novelId: reviewBook, chapterId: anchorOne.id }
  const insertAt = (title, anchorId, placement = "after") => tool("edit_prose", {
    mode: "rewrite", title, instruction: "Draft a short chapter.", insert: { anchorId, placement },
  })
  const applyFixture = (run, changes = run.changes) =>
    api("POST", `/ai/agent/${run.id}/apply`, { novelId: reviewBook, selections: changes.map(({ id }) => ({ id })) })
  const undoFixture = run => api("POST", `/ai/agent/${run.id}/apply`, { novelId: reviewBook, op: "undo" })
  const invalidOperation = await api("POST", "/ai/agent", {
    novelId: reviewBook, message: "Move a chapter", chapterOperation: "unknown_operation",
  })
  assert.equal(invalidOperation.status, 400)
  assert.equal(invalidOperation.data.error, "所选章节操作无效")

  const chineseMaterial = await reviewChapter(secondVolume, "渡口", "<p>江面升起薄雾。</p>")
  const longRequest = `「${"江面升起薄雾。".repeat(70)}」Summarize the scene. Reply in English.`
  for (const [locale, request] of [["zh", "Shorten it."], ["en", "把这一章缩短。"], ["zh", longRequest]]) {
    const summary = await agentRun(request, [
      tool("read", { kind: "chapter", id: chineseMaterial.id, field: "content" }),
      messages => {
        const context = JSON.parse(messages[1].content[0].text).current
        const receipt = messages.findLast(message => message.role === "tool")
        assert.match(receipt.content[0].text, /江面升起薄雾/)
        assert.equal(messages.at(-1).role, "user")
        // The reply language follows the author's words, not the UI locale or the material.
        const reminder = JSON.parse(messages.at(-1).content[0].text).replyInstruction
        if (locale === "zh") assert.match(reminder.rule, /^Reply in English\./)
        else assert.match(reminder.rule, /the language of the author's instruction/)
        if (request === longRequest) {
          assert(reminder.authorRequest.endsWith("Summarize the scene. Reply in English."))
          assert(reminder.authorRequest.length < request.length)
        } else assert.equal(reminder.authorRequest, request)
        assert.equal(context.novelTitle, "Directory and archive regression fixture")
        return `In 《${context.novelId}》, mist rises on the river.`
      },
    ], { novelId: reviewBook, chapterId: chineseMaterial.id, locale })
    assert.equal(summary.summary, "In 《Directory and archive regression fixture》, mist rises on the river.")
  }

  const endDraft = volumeId => tool("edit_prose", {
    mode: "rewrite", title: "Volume ending", instruction: "Draft a short chapter.", volumeId, insert: { placement: "end" },
  })
  for (const volumeId of [undefined, null]) {
    const result = await agentRun("Append a chapter to the second volume.", [endDraft(volumeId), reply], insertionContext)
    assert.equal(result.steps[0].detail, "请为卷末新章指定目标卷")
    assert.equal(result.changes.length, 0)
  }
  const volumeEnd = await agentRun("Append a chapter to the second volume.", [
    endDraft(secondVolume), "The mist lifted.", reply,
  ], insertionContext)
  assert.equal(volumeEnd.changes[0].after.volumeId, secondVolume)
  assert.equal((await applyFixture(volumeEnd)).status, 200)
  const volumeTree = (await api("GET", `/novels/${reviewBook}/tree`)).data
  assert.deepEqual(volumeTree.volumes[1].chapters.map(chapter => chapter.title), ["渡口", "Volume ending"])
  assert.equal(volumeTree.looseChapters.length, 0)
  assert.equal((await undoFixture(volumeEnd)).status, 200)
  assert.equal((await api("DELETE", `/chapters/${chineseMaterial.id}`)).status, 200)

  const referenceOnly = [
    "写一个新章节，参考第2章前面的伏笔。",
    "新建一章，承接第3章后面的剧情。",
    "新写一章，第3章后的那场战斗要呼应。",
    "在本卷卷末新建一章，参考第2章前面的伏笔。",
    "新建一章，呼应第2章前面的伏笔和第3章后的战斗。",
    "Draft a chapter that recalls the battle after chapter 2.",
    "Write a chapter about the events in the chapter after chapter 2",
  ]
  for (const request of referenceOnly) {
    const title = "Ordinary new chapter"
    const result = await agentRun(request, [
      tool("edit_prose", { mode: "rewrite", title, instruction: "Draft a short chapter.", volumeId: firstVolume, insert: { placement: "end" } }),
      "This chapter recalls the battle.", reply,
    ], insertionContext)
    assert.equal(result.changes.length, 1, request)
    assert.equal(result.changes[0].chapterInsertion, undefined, request)
    assert.equal((await applyFixture(result)).status, 200, request)
    assert.deepEqual(await fixtureOrder(), [...initialFixtureOrder, title], request)
    assert.equal((await undoFixture(result)).status, 200, request)
  }

  const anchored = [
    ["在第一章后新增一个过渡章节", anchorOne, "after"],
    ["Write a chapter after chapter 2", anchorTwo, "after"],
    ["在第一章和第二章之间加一章，参考第3章后的战斗。", anchorTwo, "before"],
    ["请在第一卷里的第二章后插一章，呼应第3章后的战斗。", anchorTwo, "after"],
    ["After chapter 2 in volume 1, add a chapter about the battle after chapter 3.", anchorTwo, "after"],
  ]
  for (const [request, anchor, placement] of anchored) {
    const result = await agentRun(request, [
      insertAt("Anchored draft", anchor.id, placement),
      "The scouts heard a bell.", reply,
    ], insertionContext)
    assert.equal(result.changes.length, 1, request)
    assert.equal(result.changes[0].chapterInsertion?.anchorId, anchor.id, request)
    assert.equal(result.changes[0].chapterInsertion?.placement, placement, request)
    assert.equal((await applyFixture(result)).status, 200, request)
    const saved = await fixtureOrder()
    assert.equal(saved.indexOf("Anchored draft") - saved.indexOf(anchor.title), placement === "after" ? 1 : -1, request)
    assert.equal((await undoFixture(result)).status, 200, request)
  }

  for (const request of [
    "在第一章后插入一章，第三章后再插入一章。",
    "Insert a chapter after chapter 1 and add a chapter after chapter 3.",
  ]) {
    const multiPosition = await agentRun(request, [
      insertAt("Middle", anchorOne.id), "The bell rang.",
      insertAt("Ending", appended.id), "The ocean was calm.", reply,
    ], insertionContext)
    assert.equal(multiPosition.changes.length, 2)
    assert.equal((await applyFixture(multiPosition)).status, 200)
    assert.deepEqual(await fixtureOrder(), [anchorOne.title, "Middle", anchorTwo.title, appended.title, "Ending"])
    assert.equal((await undoFixture(multiPosition)).status, 200)
  }

  const unclearPosition = await agentRun("在第九十九章后新增一个过渡章节。", [
    tool("edit_prose", { mode: "rewrite", title: "Unresolved position", instruction: "Draft a short chapter." }), reply,
  ], insertionContext)
  assert.equal(unclearPosition.changes.length, 0)
  assert.equal(unclearPosition.steps[0].detail, "请为新章指定卷末或明确的插入位置")
  const unknownAnchor = await agentRun("Insert after a missing chapter.", [
    insertAt("Invalid anchor", "missing-chapter"), reply,
  ], insertionContext)
  assert.equal(unknownAnchor.changes.length, 0)
  assert.equal(unknownAnchor.steps[0].detail, "请核对新章的插入位置")

  for (const placement of ["after", "before"]) {
    const siblings = await agentRun(`Insert two chapters ${placement} chapter 1, in order.`, [
      insertAt("First draft", anchorOne.id, placement), "The first bell rang.",
      insertAt("Second draft", anchorOne.id, placement), "The second bell rang.", reply,
    ], insertionContext)
    assert.equal(siblings.changes.length, 2)
    // Applying the second candidate first should still produce the reviewed order.
    assert.equal((await applyFixture(siblings, [siblings.changes[1]])).status, 200)
    assert.equal((await applyFixture(siblings, [siblings.changes[0]])).status, 200)
    const at = placement === "after" ? 1 : 0
    assert.deepEqual((await fixtureOrder()).slice(at, at + 2), ["First draft", "Second draft"])
    assert.equal((await undoFixture(siblings)).status, 200)
    assert.deepEqual(await fixtureOrder(), initialFixtureOrder)
  }

  const preview = chapterId => api("POST", "/ai/context", { novelId: reviewBook, chapterId,
    context: { includeArchives: true, includeChapterBlueprint: true } })
  const insertion = await agentRun("Insert a chapter after chapter 1.", [
    insertAt("Preview fixture", anchorOne.id), "It was raining.", reply,
  ], insertionContext)
  const appliedInsertion = await applyFixture(insertion)
  assert.equal(appliedInsertion.status, 200)
  const insertedChapterId = appliedInsertion.data.changes[0].appliedId
  assert.equal((await preview(insertedChapterId)).status, 200)
  const inspectBlueprint = new DatabaseSync(dbPath)
  try {
    const storedBlueprint = () => inspectBlueprint.prepare("SELECT id FROM chapter_blueprints WHERE chapter_id = ?").get(insertedChapterId)
    assert.equal(storedBlueprint(), undefined)
    // Rows created by the old preview should not block undo either.
    inspectBlueprint.prepare("INSERT INTO chapter_blueprints (id, chapter_id, novel_id, updated_at, notes) VALUES (?, ?, ?, ?, ?)")
      .run("legacy-preview-blueprint", insertedChapterId, reviewBook, new Date().toISOString(), "  ")
    assert.equal((await undoFixture(insertion)).status, 200)
    assert.equal(storedBlueprint(), undefined)
  } finally {
    inspectBlueprint.close()
  }

  const createArchive = (chapterId, chapterSummary) => api("POST", "/archives", {
    novelId: reviewBook, chapterId, chapterSummary, generatedBy: "manual",
  })
  const readArchiveFixture = async chapterId => (await api("GET", `/archives?chapterId=${chapterId}`)).data.item
  const extractArchiveFixture = async (chapterId, modelReply, locale = "zh") => {
    if (modelReply) scriptedReplies.push(modelReply)
    const result = await call("POST", "/yanfield/api/ai/archives/extract", JSON.stringify({ novelId: reviewBook, chapterId, locale }))
    assert.equal(result.status, 200)
    assert.equal(scriptedReplies.length, 0)
    return result.body.split(/\r?\n/).filter(line => line.startsWith("data: ")).map(line => JSON.parse(line.slice(6)))
  }
  const validArchive = {
    chapterSummary: "Model summary.", characterStates: [{ name: "Mira", state: "Asleep", changes: "" }],
    settingStates: [], ledger: [], timeline: [], foreshadows: [], conflicts: [],
  }
  const archivePayload = JSON.stringify(validArchive)
  const assertArchiveConflict = events => {
    assert(events.some(event => event.type === "error" && event.code === "archive_conflict"))
    assert(!events.some(event => event.type === "action"))
  }
  const laterChapterFixture = await reviewChapter(secondVolume, "Later volume chapter")
  assert.equal((await createArchive(laterChapterFixture.id, "Future archive marker")).data.orderIndex, 4)
  const legacyArchive = new DatabaseSync(dbPath)
  try {
    legacyArchive.prepare("UPDATE story_archives SET order_index = 1 WHERE chapter_id = ?").run(laterChapterFixture.id)
  } finally {
    legacyArchive.close()
  }
  assert.equal((await readArchiveFixture(laterChapterFixture.id)).orderIndex, 4)
  assert.doesNotMatch((await preview(anchorTwo.id)).data.text, /Future archive marker/)
  const trackedObjects = [{ name: "Key", delta: "Mira gave it to Alex", balance: "Alex", note: "Original manuscript." }]
  await extractArchiveFixture(anchorTwo.id, messages => {
    assert.match(messages[0].content[0].text, /You are a story archivist/)
    assert.match(messages[0].content[0].text, /holder, location, or balance/)
    assert.doesNotMatch(messages[1].content[0].text, /Future archive marker/)
    return JSON.stringify({ ...validArchive, ledger: trackedObjects })
  }, "en")
  const beforeInvalid = await readArchiveFixture(anchorTwo.id)
  assert.deepEqual(beforeInvalid.characterStates, validArchive.characterStates)
  assert.deepEqual(beforeInvalid.ledger, trackedObjects)
  assert.match((await preview(laterChapterFixture.id)).data.text, /章末持有人、位置或结余 Alex/)
  for (const invalid of [{}, [], { ...validArchive, chapterSummary: " " }, { ...validArchive, ledger: undefined },
    { ...validArchive, timeline: {} }, { ...validArchive, characterStates: [{}] }]) {
    const response = JSON.stringify(invalid)
    scriptedReplies.push(response)
    const events = await extractArchiveFixture(anchorTwo.id, response)
    assert(events.some(event => event.type === "error" && event.code === "parse"))
    assert(!events.some(event => event.type === "action" || event.type === "done"))
    assert.deepEqual(await readArchiveFixture(anchorTwo.id), beforeInvalid)
  }
  scriptedReplies.push("{}")
  const retry = await extractArchiveFixture(anchorTwo.id, JSON.stringify({ ...validArchive, chapterSummary: "Recovered." }))
  assert.equal(retry.filter(event => event.type === "action").length, 1)
  assert.equal((await readArchiveFixture(anchorTwo.id)).chapterSummary, "Recovered.")
  assert.equal((await preview(laterChapterFixture.id)).data.chapterIndex, 4)
  const archiveListing = () => api("GET", `/archives?novelId=${reviewBook}&chapterId=${laterChapterFixture.id}`)
  assert.equal((await archiveListing()).data.item.orderIndex, 4)
  assert.equal((await api("PATCH", `/volumes/${secondVolume}`, { orderIndex: 0 })).status, 200)
  const reordered = (await archiveListing()).data
  assert.equal(reordered.item.orderIndex, 1)
  assert.deepEqual(reordered.item, reordered.items[0])
  assert.equal((await api("PATCH", `/volumes/${secondVolume}`, { orderIndex: 1 })).status, 200)
  assert.equal((await archiveListing()).data.item.orderIndex, 4)


  assert.equal((await createArchive(anchorOne.id, "First author summary.")).status, 201)
  assert((await extractArchiveFixture(anchorOne.id, archivePayload)).some(event => event.type === "action"))
  assert.equal((await readArchiveFixture(anchorOne.id)).chapterSummary, "First author summary.")
  assertArchiveConflict(await extractArchiveFixture(anchorOne.id, async () => {
    assert.equal((await createArchive(anchorOne.id, "New author summary.")).status, 201)
    return archivePayload
  }))
  assert.equal((await readArchiveFixture(anchorOne.id)).chapterSummary, "New author summary.")
  assertArchiveConflict(await extractArchiveFixture(appended.id, async () => {
    assert.equal((await createArchive(appended.id, "New manual archive.")).status, 201)
    return archivePayload
  }))
  assert.equal((await readArchiveFixture(appended.id)).generatedBy, "manual")
  assertArchiveConflict(await extractArchiveFixture(anchorTwo.id, async () => {
    assert.equal((await api("PATCH", `/chapters/${anchorTwo.id}`, { content: "<p>New author prose.</p>" })).status, 200)
    return archivePayload
  }))
  assert.equal((await readArchiveFixture(anchorTwo.id)).status, "stale")
  assert.equal((await readArchiveFixture(anchorOne.id)).status, "fresh")
  assert.equal((await readArchiveFixture(laterChapterFixture.id)).status, "stale")

  const longArchiveChapter = await reviewChapter(secondVolume, "Long source", `<p>${"甲".repeat(12_000)} COMPLETE_TAIL_MARKER</p>`)
  assert((await extractArchiveFixture(longArchiveChapter.id, messages => {
    assert.match(messages[1].content[0].text, /COMPLETE_TAIL_MARKER/)
    return archivePayload
  })).some(event => event.type === "action"))
  const completeArchive = await readArchiveFixture(longArchiveChapter.id)
  assert.equal(completeArchive.sourceWordCount, longArchiveChapter.wordCount)
  assert.equal(completeArchive.status, "fresh")
  assert.equal((await api("PATCH", "/settings", { defaultContext: { contextBudget: 2000 } })).status, 200)
  const tooLong = await extractArchiveFixture(longArchiveChapter.id)
  assert(tooLong.some(event => event.type === "error" && event.code === "source_length"))
  assert(!tooLong.some(event => event.type === "action"))
  assert.deepEqual(await readArchiveFixture(longArchiveChapter.id), completeArchive)
  assert.equal((await api("PATCH", "/settings", { defaultContext: { contextBudget: 12000 } })).status, 200)

  for (const [route, options, calls] of [
    ["task", { feature: "deai", selection: "Original manuscript." }, 1],
    ["chat", { mode: "chat" }, 1],
    ["chat", { mode: "collaborate" }, 2],
  ]) {
    for (const locale of ["en", "zh"]) {
      const systems = []
      for (let index = 0; index < calls; index++) scriptedReplies.push(messages => {
        systems.push(messages[0].content[0].text)
        return "Ready."
      })
      const result = await call("POST", "/yanfield/api/ai/" + route, JSON.stringify({
        novelId: reviewBook, chapterId: anchorOne.id, locale, message: "Revise the text.", ...options,
      }))
      assert.equal(result.status, 200)
      assert.match(result.body, /"type":"done"/)
      assert.equal(systems.length, calls)
      for (const system of systems) assert.match(system, locale === "en" ? /Language: always write/ : /语言要求：/)
      if (locale === "en" && route === "task") assert.match(systems[0], /De-AI principles/)
      if (locale === "en" && options.mode === "chat") assert.match(systems[0], /professional long-form fiction writing partner/)
    }
  }
  assert.equal((await api("DELETE", `/novels/${reviewBook}`)).status, 200)
  {
    const novelId = (await api("POST", "/novels", { title: "Storage regression" })).data.id
    const create = async title => (await api("POST", "/chapters", { novelId, title, content: "<p>" + title + "</p>" })).data
    const first = await create("North")
    const last = await create("South")
    const archive = async chapterId => (await api("POST", "/archives", { novelId, chapterId, chapterSummary: "Original", status: "fresh" })).data
    const getArchive = async id => (await api("GET", "/archives/" + id)).data
    const firstArchive = await archive(first.id)
    const lastArchive = await archive(last.id)
    const applyRun = (run, op) => api("POST", "/ai/agent/" + run.id + "/apply", {
      novelId, op, selections: run.changes.map(({ id }) => ({ id })),
    })
    const edit = await agentRun("Replace South with East.", [
      tool("read", { kind: "chapter", id: last.id }),
      tool("edit_prose", { mode: "patch", id: last.id, instruction: "Change direction", edits: [{ original: "South", replacement: "East" }] }), reply,
    ], { novelId, chapterId: last.id })
    assert.equal((await applyRun(edit)).status, 200)
    assert.equal((await getArchive(firstArchive.id)).status, "fresh")
    const stale = await getArchive(lastArchive.id)
    assert.equal(stale.status, "stale")
    assert.notEqual(stale.updatedAt, lastArchive.updatedAt)
    const patchArchive = expectedUpdatedAt => api("PATCH", "/archives/" + lastArchive.id, {
      novelId, expectedUpdatedAt, status: "fresh", chapterSummary: "Revised",
    })
    assert.equal((await patchArchive(lastArchive.updatedAt)).status, 409)
    assert.equal((await patchArchive(stale.updatedAt)).data.status, "stale")
    const inserted = await agentRun("Insert an interlude.", [
      tool("edit_prose", { mode: "rewrite", title: "Interlude", instruction: "Draft an interlude.",
        insert: { anchorId: first.id, placement: "after" } }),
      "A bell rang.", reply,
    ], { novelId, chapterId: first.id })
    assert.equal((await applyRun(inserted)).status, 200)
    await archive(last.id)
    assert.equal((await getArchive(lastArchive.id)).status, "fresh")
    assert.equal((await applyRun(inserted, "undo")).status, 200)
    assert.equal((await getArchive(lastArchive.id)).status, "stale")
    assert.equal((await getArchive(firstArchive.id)).status, "fresh")
    const chapter = "/chapters/" + last.id
    assert.equal((await api("DELETE", chapter, { expectedUpdatedAt: last.updatedAt })).status, 409)
    const current = (await api("GET", chapter)).data
    assert.equal((await api("DELETE", chapter, { expectedUpdatedAt: current.updatedAt })).status, 200)
    const orphan = await getArchive(lastArchive.id)
    assert.equal(orphan.chapterId, null)
    const saved = await patchArchive(orphan.updatedAt)
    assert.equal(saved.data.id, orphan.id)
    assert.equal(saved.data.generatedBy, "manual")
    assert.equal((await patchArchive(orphan.updatedAt)).status, 409)
    assert.equal((await api("GET", "/archives?novelId=" + novelId)).data.items.length, 2)
    await api("DELETE", "/novels/" + novelId)
  }

  console.log("[dsh-yanfield] review regression smoke ok (directory, archive races and context, full source, insertion undo)")
}
