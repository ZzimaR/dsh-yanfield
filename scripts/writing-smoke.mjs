import assert from "node:assert/strict"
import { DatabaseSync } from "node:sqlite"

export async function checkWriting({ api, call, dbPath, agentRun, tool, restart }) {
  const novelId = (await api("POST", "/novels", { title: "Writing regression tests" })).data.id
  const post = async (path, data) => {
    const result = await api("POST", path, { novelId, ...data })
    assert.ok(result.status < 300, result.body)
    return result.data
  }
  const volume = await post("/volumes", { title: "Book I" })
  const chapters = []
  for (let n = 1; n <= 11; n++) {
    chapters.push(await post("/chapters", { title: "Scene " + n, content: "<p>Scene " + n + " begins.</p>", volumeId: volume.id }))
  }
  const [first, second] = chapters
  const hidden = await post("/characters", { name: "HiddenTwin", aiVisible: false })
  await post("/characters", { name: "Visible", currentState: "Carries the compass", relations: [{ targetId: hidden.id, relation: "hidden relation" }] })
  const preview = () => post("/ai/context", { chapterId: second.id, context: { includeArchives: true, includeCharacters: true } })
  assert.doesNotMatch((await preview()).text, /HiddenTwin|hidden relation/)
  const parent = await post("/world", { title: "Parent" })
  const child = await post("/world", { title: "Child", parentId: parent.id })
  assert.equal((await api("PATCH", "/world/" + parent.id, { parentId: child.id })).status, 400)
  assert.equal((await api("DELETE", "/world/" + parent.id)).status, 409)
  assert.equal((await api("GET", "/world/" + child.id)).status, 200)
  for (const [route, field] of [
    ["/chapters/" + first.id + "/blueprint", "goal"],
    ["/outlines/novel/" + novelId, "theme"],
    ["/outlines/volume/" + volume.id, "arcGoal"],
  ]) {
    const save = (value, expectedUpdatedAt) => api("PATCH", route, { [field]: value, expectedUpdatedAt })
    const initial = await save("first version", null)
    assert.equal(initial.status, 200)
    assert.equal((await save("stale", null)).status, 409)
    assert.equal((await save("latest", initial.data.updatedAt)).status, 200)
    assert.equal((await save("lost update", initial.data.updatedAt)).status, 409)
    assert.equal((await api("GET", route)).data[field], "latest")
  }
  await post("/archives", { chapterId: first.id, chapterSummary: "obsolete detail" })
  assert.match((await preview()).text, /obsolete detail/)
  await post("/chapters/" + second.id + "/move", { orderIndex: 0 })
  assert.equal((await api("GET", "/archives?chapterId=" + first.id)).data.item.status, "stale")
  await post("/chapters/" + second.id + "/move", { orderIndex: 1 })
  assert.doesNotMatch((await preview()).text, /obsolete detail/)

  const sessionId = (await post("/chat/sessions", { title: "Drafting" })).id
  const context = { novelId, sessionId, context: { contextBudget: 0 } }
  const read = chapter => tool("read", { kind: "chapter", id: chapter.id })
  const missing = await agentRun("请通读前3章", [read(first), "已读完全部"], context)
  assert.equal(missing.status, "partial")
  assert.equal(missing.incomplete, 2)
  assert.doesNotMatch(missing.summary, /已读完全部/)
  const lookup = await agentRun("Check a scene", [tool("read", { kind: "chapter", id: first.id, field: "unknown" }), "Done"], context)
  assert.equal(lookup.status, "partial")
  for (const auxiliary of [
    tool("calculate_time", { times: ["16:00"], minutes: 90 }),
    tool("verify_quotes", { quotes: ["Scene 1 begins."] }),
    read(second),
  ]) {
    const failed = await agentRun("Check the crossing", [
      read({ id: "missing-chapter" }), auxiliary, "Done",
    ], context)
    assert.equal(failed.status, "partial")
    assert.equal(failed.incomplete, 1)
  }
  const unrelatedRead = await agentRun("Check two scenes", [
    tool("read", { kind: "chapter", id: first.id, field: "unknown" }), read(second), "Done",
  ], context)
  assert.equal(unrelatedRead.status, "partial")
  const corrected = await agentRun("Check the opening", [
    tool("read", { kind: "chapter", id: first.id, field: "unknown" }), read(first), "Done",
  ], context)
  assert.equal(corrected.status, "complete")
  const task = "Create two characters"
  const write = names => tool("write", { items: names.map(name => ({ kind: "character", fields: { name } })) })
  const original = await agentRun(task, [write(["Ana", "Ben"]), "Ready"], context)
  const retry = await agentRun(task, [write(["Ana"]), "Ready"], { ...context, retryRunId: original.id })
  assert.equal(retry.incomplete, 1)
  const getRun = async id => (await api("GET", "/ai/agent/" + id + "?novelId=" + novelId)).data
  assert.deepEqual((await getRun(original.id)).changes.map(change => change.state), ["pending", "pending"])

  const mixed = await agentRun(task, [tool("write", { items: [
    { kind: "character", fields: { name: "Alice" } },
    { kind: "character", fields: { name: "Bob", invalid: true } },
  ] }), "Ready"], context)
  assert.equal(mixed.plan[0].done, 1)
  assert.equal(mixed.failedItems[0].title, "Bob")
  const fixed = await agentRun(task, [write(["Alice", "Mallory", "Bob"]), "Ready"],
    { ...context, retryRunId: mixed.id, retryFailed: true })
  assert.equal(fixed.id, mixed.id)
  assert.deepEqual(fixed.changes.map(c => c.title), ["Alice", "Bob"])
  assert.deepEqual(fixed.changes[0], mixed.changes[0])
  assert.equal(fixed.plan[0].done, 2)
  assert.equal(fixed.incomplete, undefined)
  assert.ok(fixed.spending.calls > mixed.spending.calls)

  const range = await agentRun("续写第1章到第3章", [
    read(chapters[3]), tool("edit_prose", { mode: "append", id: chapters[3].id, instruction: "Continue" }), "Wrong chapter.", "Done",
  ], context)
  assert.equal(range.incomplete, 3)
  assert.equal(range.plan[0].expected, 3)
  const append = tool("edit_prose", { id: first.id, mode: "append", instruction: "Continue" })
  const short = tool("edit_prose", { id: first.id, mode: "append", words: 100, instruction: "Continue" })
  const shortRequest = 'Continue for about 100 words. Reveal a secret and keep "latch".'
  const scene = words => "latch " + "footsteps ".repeat(words - 1).trim()
  for (const message of ["续写约180个汉字。第一人称。", "Continue for about 180 words."]) {
    const inferred = await agentRun(message, [read(first), append, messages => {
      const task = JSON.parse(messages.at(-1).content[0].text)
      assert.equal(task.targetWords, 180)
      return scene(179)
    }, "Done"], { ...context, chapterId: first.id })
    assert.equal(inferred.changes[0].check.generated, 179)
  }
  const calibrated = await agentRun(shortRequest, [read(first), short,
    messages => {
      const source = JSON.parse(messages.at(-2).content[0].text)
      assert.equal(source.current.content, "Scene 1 begins.")
      assert.equal(JSON.stringify(messages).split("Scene 1 begins.").length - 1, 1)
      assert.equal(source.sceneChecks.length, 2)
      return scene(60)
    },
    messages => {
      const feedback = JSON.parse(messages.at(-1).content[0].text)
      assert.equal(feedback.actualWords, 60)
      assert.match(feedback.instruction, /还差 40 字/)
      assert.doesNotMatch(JSON.stringify(messages), /referenceMaterials/)
      return scene(72)
    },
    messages => {
      assert.equal(messages.at(-2).content[0].text, scene(72))
      assert.equal(JSON.parse(messages.at(-1).content[0].text).actualWords, 72)
      return scene(95)
    }, "Done",
  ], { ...context, chapterId: first.id })
  assert.equal(calibrated.changes[0].check.generated, 95)
  assert.equal(calibrated.changes[0].after.content, first.content + "<p>" + scene(95) + "</p>")
  const protectedDraft = await agentRun(shortRequest, [
    read(first), short, scene(65), scene(100).replace("latch", "lock"), "Done",
  ], { ...context, chapterId: first.id })
  assert.equal(protectedDraft.changes[0].check.generated, 65)
  assert.deepEqual(protectedDraft.changes[0].check.missing, [])
  const completeDraft = await agentRun(shortRequest, [read(first), short, scene(96), "Done"], { ...context, chapterId: first.id })
  assert.equal(completeDraft.metrics.requests, 4)
  assert.equal((await api("GET", "/chapters/" + first.id)).data.content, first.content)
  const interrupted = await agentRun("Continue", [read(first), append, { finish: "aborted" }], { ...context, taskMode: "draft" })
  assert.equal(interrupted.failedItems[0].targetId, first.id)
  const resumedDraft = await agentRun("Continue", [read(first), append, "A fresh start.", "Ready"],
    { ...context, retryRunId: interrupted.id, retryFailed: true })
  assert.equal(resumedDraft.requestContext.taskMode, "draft")
  assert.equal(resumedDraft.changes.length, 1)
  assert.equal(resumedDraft.failedItems.length, 0)
  const prompt = 'Continue and keep "water"'
  const draft = await agentRun(prompt, [read(first), append, "The river rose.\nThe river rose.", "Ready"], context)
  assert.equal(draft.changes[0].check.duplicate, "The river rose.")
  assert.deepEqual(draft.changes[0].check.missing, ["water"])
  const next = await agentRun(prompt, [read(first), append, "Clear water.", "Ready"], { ...context, retryRunId: draft.id })
  const current = next.changes[0]
  assert.equal(current.drafts[0].content, draft.changes[0].after.content)
  const swap = () => api("PATCH", "/ai/agent/" + next.id, {
    novelId, op: "restore-version", changeId: current.id, index: 0, expectedUpdatedAt: next.updatedAt,
  })
  const restored = await swap()
  assert.equal(restored.status, 200)
  assert.equal(restored.data.draftSwitched, true)
  assert.equal(restored.data.changes[0].after.content, draft.changes[0].after.content)
  assert.equal(restored.data.changes[0].drafts[0].content, current.after.content)
  assert.equal((await swap()).status, 409)
  assert.equal((await api("PATCH", "/ai/agent/" + next.id, {
    novelId, op: "reject", changeId: current.id, expectedUpdatedAt: next.updatedAt,
  })).status, 409)
  assert.equal((await api("GET", "/chapters/" + first.id)).data.content, first.content)

  for (const [key, value] of [["agentTokenLimit", 10], ["agentCostLimit", 0.000001]]) {
    assert.equal((await api("PATCH", "/settings", { [key]: value })).status, 200)
    const limited = await agentRun("Check this", [], context)
    assert.equal(limited.errorCode, "TASK_BUDGET")
    assert.equal(limited.spending.calls, 0)
    assert.equal(limited.summary, "")
    assert.equal((await api("PATCH", "/settings", { [key]: 0 })).status, 200)
  }

  await post("/foreshadows", { title: "Copper key", plantedChapterId: first.id, payoffChapterId: second.id })
  await post("/characters", { name: "Later", currentState: "A secret role", revealAtChapter: 8 })
  const checkFacts = enabled => async messages => {
    const material = JSON.stringify(messages)
    assert.equal(material.includes("Carries the compass"), enabled)
    assert.equal(material.includes("Copper key"), enabled)
    assert.doesNotMatch(material, /hidden relation|A secret role|obsolete detail/)
    return "The compass turned."
  }
  for (const enabled of [true, false]) {
    await agentRun("Continue with Visible and Later", [read(first), append, checkFacts(enabled), "Ready"], {
      ...context, chapterId: first.id,
      context: { contextBudget: 0, includeCharacters: enabled, includeForeshadows: enabled },
    })
  }
  // Read later prose first, then write at an earlier point in the story.
  const archivedState = async (chapter, state) => post("/archives", {
    chapterId: chapter.id, status: "fresh", generatedBy: "manual",
    characterStates: [{ name: "Visible", state, changes: "" }],
  })
  await archivedState(second, "Compass lent to Mira")
  await archivedState(chapters[3], "Compass shattered")
  for (const depth of [0, 1]) {
    const handoff = await agentRun("Continue", [
      read(chapters[2]),
      messages => {
        const receipt = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
        assert.equal(receipt.background?.length ?? 0, depth)
        return tool("edit_prose", { mode: "append", id: chapters[2].id, instruction: "Continue" })
      },
      messages => {
        const prompt = JSON.stringify(messages)
        assert.equal(prompt.includes("Scene 2 begins."), depth === 1)
        assert.doesNotMatch(prompt, /Scene [14] begins/)
        return "They waited."
      }, "Ready",
    ], { ...context, chapterId: chapters[2].id, context: { includeChapterSummaries: depth } })
    assert.equal(handoff.status, "ready", handoff.error)
    assert.equal(handoff.reading.length, 1)
  }
  const memory = await agentRun("Continue Visible's journey", [
    read(chapters[4]), read(chapters[2]), read(chapters[2]),
    tool("edit_prose", { mode: "append", id: chapters[2].id, instruction: "Follow Visible" }),
    messages => {
      const prompt = JSON.stringify(messages)
      assert.match(prompt, /Compass lent to Mira/)
      assert.doesNotMatch(prompt, /Compass shattered|Scene 5 begins|Carries the compass|obsolete detail/)
      return "Visible waited by the river."
    }, "Ready",
  ], { ...context, taskMode: "draft", chapterId: chapters[4].id,
    context: { includeArchives: true, archiveDepth: 3, includeCharacters: true } })
  assert.equal(memory.metrics.repeatedReads, 1)
  assert.equal(memory.metrics.requests, 6)
  assert.equal(memory.metrics.toolCalls, 4)
  assert.ok(memory.metrics.peakInput > 0)
  assert.equal((await api("GET", "/archives?chapterId=" + second.id)).data.item.generatedBy, "manual")
  const historical = await agentRun("Continue Visible's journey", [
    read(first), append, messages => {
      assert.doesNotMatch(JSON.stringify(messages), /Compass lent|Compass shattered|Carries the compass/)
      return "Visible waited."
    }, "Ready",
  ], { ...context, taskMode: "draft", chapterId: chapters[4].id })
  assert.equal(historical.status, "ready")
  const stopped = await agentRun("Append", [read(second),
    tool("edit_prose", { mode: "append", id: second.id, instruction: "Continue" }), { finish: "aborted" }], context)
  assert.ok(stopped.failedItems[0].updatedAt)
  const command = "/review 1-3 Check the timeline"
  const paused = await agentRun(command, ["First note", "Second note", { finish: "aborted" }], context)
  assert.equal(paused.status, "aborted")
  assert.equal(paused.review.chapters.filter(item => item.note).length, 2)
  await api("PATCH", "/chapters/" + second.id, { content: "<p>Revised scene.</p>" })
  const staleRetry = await call("POST", "/yanfield/api/ai/agent", JSON.stringify({
    ...context, message: "Append", retryRunId: stopped.id, retryFailed: true,
  }))
  assert.match(staleRetry.body, /任务所用的正文或资料已变化/)
  assert.doesNotMatch(staleRetry.body, /"type":"agent"/)
  const resumed = await agentRun(command, [messages => {
    assert.match(JSON.stringify(messages), /Revised scene/)
    return "Updated note"
  }, "Last note", messages => {
    assert.match(JSON.stringify(messages), /Copper key/)
    assert.match(JSON.stringify(messages), /First note.*Updated note.*Last note/)
    return "Timeline checked"
  }], { ...context, retryRunId: paused.id })
  assert.equal(resumed.id, paused.id)
  assert.equal(resumed.review.finished, true)
  assert.equal(resumed.steps.filter(s => s.status === "complete").length, 3)
  assert.equal(resumed.status, "complete")
  assert.deepEqual(resumed.changes, [])
  assert.equal((await agentRun("/review 1-11 Check", [], context)).status, "error")
  const sequence = []
  for (const [index, chapter] of chapters.entries()) {
    sequence.push(read(chapter), tool("edit_prose", { id: chapter.id, mode: "append", instruction: "Continue" }))
    if (index < 10) sequence.push(messages => {
      if (index) assert.ok(JSON.stringify(messages).includes("Draft ending " + index))
      return "Draft ending " + (index + 1)
    })
  }
  const drafts = await agentRun("Continue these chapters", [...sequence, "Ready"], context)
  assert.equal(drafts.changes.length, 10)
  assert.equal(drafts.incomplete, 1)
  assert.equal(drafts.failedItems?.length ?? 0, 0)
  assert.match(drafts.steps.at(-1).detail, /10/)
  assert.equal((await api("GET", "/chapters/" + first.id)).data.content, first.content)

  const overflow = await agentRun("Continue the first two scenes", [
    read(first), append, "The tide ebbed.",
    read(second), tool("edit_prose", { mode: "append", id: second.id, instruction: "Continue" }),
    { deltas: ["wave ".repeat(6000), "crest ".repeat(4000), "not a complete draft"] }, "Stopped",
  ], context)
  assert.equal(overflow.changes.length, 1)
  assert.match(overflow.changes[0].after.content, /The tide ebbed/)
  assert.equal(overflow.preview, "")
  assert.match(overflow.steps.at(-1).detail, /单章容量/)

  const boundaries = await agentRun("续写第1章到第2章", [
    read(first), append, "第1章 Scene 1\nFirst.\n第2章 Scene 2\nSecond.", "Only the first.",
    read(second), tool("edit_prose", { mode: "append", id: second.id, instruction: "Continue" }),
    "Chapter 1 Scene 1\nFirst.\nChapter 2 Scene 2\nSecond.", "Wrong.\nChapter 3 Scene 3\nExtra.", "Done",
  ], context)
  assert.equal(boundaries.changes.length, 1)
  assert.match(boundaries.changes[0].after.content, /Only the first/)
  assert.equal(boundaries.incomplete, 1)
  assert.equal(boundaries.failedItems[0].targetId, second.id)
  const empty = await post("/chapters", { title: "Next scene", volumeId: volume.id })
  const last = chapters.at(-1)
  const continueChapter = chapter => tool("edit_prose", { id: chapter.id, mode: "append", instruction: "Continue" })
  const repeated = await agentRun("Continue the last two scenes", [
    read(last), continueChapter(last), "小满没伸手，周晚也没伸手，两人站在水里看着。",
    read(empty), continueChapter(empty), messages => {
      assert.match(JSON.stringify(messages), /previousChapterEnding.*小满没伸手/)
      return "小满没伸手。周晚也没伸手。两人站在水里看着。"
    }, "Ready",
  ], context)
  assert.ok(repeated.changes[1].check.repeatedOpening)
  const createDraft = (title, volumeId = volume.id) => tool("edit_prose", {
    mode: "rewrite", title, volumeId, insert: { placement: "end" }, instruction: "Continue the journey.",
  })
  const otherVolume = await post("/volumes", { title: "Book II" })
  const crossing = await agentRun("Continue the journey", [
    createDraft("Departure"), "The boat slipped beyond the breakwater.",
    createDraft("Future", otherVolume.id), "A secret at the far shore.",
    createDraft("Crossing"), messages => {
      const payload = JSON.stringify(messages)
      assert.match(payload, /previousChapterEnding.*The boat slipped beyond the breakwater/)
      assert.doesNotMatch(payload, /A secret at the far shore/)
      return "The boat slipped beyond the breakwater. It drifted east."
    }, "Ready",
  ], context)
  assert.equal(crossing.changes.length, 3)
  assert.ok(crossing.changes[2].check.repeatedOpening)

  const long = await post("/chapters", { title: "Small budget", content: "<p>" + "山".repeat(3500) + "</p>" })
  const receipt = messages => JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
  const paged = await agentRun("Read this chapter", [
    // Exercise pagination even when a smaller tool catalog leaves room for the entire chapter.
    tool("read", { kind: "chapter", id: long.id, limit: 2000 }),
    messages => {
      const page = receipt(messages)
      assert.ok(page.nextOffset > 0)
      return tool("read", { kind: "chapter", id: long.id, offset: page.nextOffset })
    },
    messages => {
      assert.equal(receipt(messages).nextOffset, null)
      return "Read both pages"
    },
  ], { ...context, context: { contextBudget: 12000 } })
  assert.equal(paged.status, "complete")
  assert.ok(paged.metrics.peakInput <= 12000)

  // End-to-end de-AI architecture: local craft pre-screening, zh/en presets,
  // clean-prose omission, selection HTML preservation, apply and undo.
  const aiProse = "空气仿佛凝固了，她眼中闪过一抹复杂的情绪，不由自主地攥紧了那张 840 元的收据。\n这不仅是一次退件，更是一场告别。或许，这就是成长的代价。"
  const cleanProse = "沈禾把 840 元收据折了两折，压在窗台玻璃板底下。"
  const deaiChapter = await post("/chapters", {
    title: "De-AI fixture",
    content: `<p>${aiProse.replace("\n", "</p><p>")}</p><p>${cleanProse}</p>`,
    volumeId: volume.id,
  })
  const deaiZh = await agentRun("去 AI 味", [
    read(deaiChapter),
    tool("edit_prose", { id: deaiChapter.id, mode: "selection", instruction: "去除选中段落的 AI 味，保留 840 元收据和原事件" }),
    messages => {
      const system = messages[0].content[0].text
      const payload = JSON.parse(messages.at(-1).content[0].text)
      assert.match(system, /去 AI 味原则（结构重构，而非机械换词）/)
      assert.ok(payload.craftSignals?.signals?.some(s => s.kind === "staged-emotion"))
      assert.ok(payload.craftSignals?.signals?.some(s => s.kind === "symmetric-frame"))
      assert.ok(payload.craftSignals?.signals?.some(s => s.kind === "thematic-wrapup"))
      return JSON.stringify({
        replacements: [
          { id: 1, text: "她捏着那张 840 元的收据，指节发白。" },
          { id: 2, text: "这封退件寄回来，那头的事就算断了。" },
        ],
      })
    },
    "已按最小改动去除 AI 味",
  ], { ...context, chapterId: deaiChapter.id, selection: aiProse, writingPreset: "deai", locale: "zh", context: { contextBudget: 0, includeSelection: true } })
  assert.equal(deaiZh.status, "ready", deaiZh.error)
  assert.equal(deaiZh.changes.length, 1)
  assert.equal(deaiZh.changes[0].check.changedNumbers, undefined)
  assert.equal(deaiZh.changes[0].check.dialogueChanged, undefined)
  assert.equal(
    deaiZh.changes[0].after.content,
    `<p>她捏着那张 840 元的收据，指节发白。</p><p>这封退件寄回来，那头的事就算断了。</p><p>${cleanProse}</p>`,
  )
  assert.equal((await api("POST", `/ai/agent/${deaiZh.id}/apply`, { novelId, selections: [{ id: deaiZh.changes[0].id }] })).status, 200)
  assert.match((await api("GET", `/chapters/${deaiChapter.id}`)).data.content, /指节发白/)
  assert.equal((await api("POST", `/ai/agent/${deaiZh.id}/apply`, { novelId, op: "undo" })).status, 200)
  assert.match((await api("GET", `/chapters/${deaiChapter.id}`)).data.content, /空气仿佛凝固/)

  // A redundant ending may be cut without generating a substitute action.
  // Reject deleting every fragment and retry, retaining all unrelated HTML.
  const cut = await agentRun("去 AI 味", [
    read(deaiChapter),
    tool("edit_prose", { id: deaiChapter.id, mode: "selection", instruction: "只做减法" }),
    messages => {
      const task = JSON.parse(messages.at(-1).content[0].text)
      assert.equal(task.targetWords, undefined)
      assert.match(task.outputRule, /空字符串/)
      assert.deepEqual(task.selection.map(row => row.text), aiProse.split("\n"))
      for (const message of messages.slice(0, -1)) {
        assert.ok(!message.content[0].text.includes(aiProse.split("\n")[0]), "selection must not be replayed")
      }
      return JSON.stringify({ replacements: [{ id: 1, text: "" }, { id: 2, text: "" }] })
    },
    JSON.stringify({ replacements: [{ id: 2, text: "" }] }),
    messages => {
      assert.deepEqual(receipt(messages).selectionEdits, { total: 1, examples: [{ id: 2, text: "" }] })
      return "请审阅"
    },
  ], { ...context, chapterId: deaiChapter.id, selection: aiProse, writingPreset: "deai", context: { includeSelection: true } })
  assert.equal(cut.status, "ready", cut.error)
  assert.equal(cut.changes[0].after.content, deaiChapter.content.replace(aiProse.split("\n")[1], ""))
  assert.equal((await api("GET", "/chapters/" + deaiChapter.id)).data.content, deaiChapter.content)

  const deaiCleanEn = await agentRun("De-AI selection", [
    read(deaiChapter),
    tool("edit_prose", { id: deaiChapter.id, mode: "selection", instruction: "De-AI this line" }),
    messages => {
      const system = messages[0].content[0].text
      const payload = JSON.parse(messages.at(-1).content[0].text)
      assert.match(system, /De-AI principles \(structural rework, not mechanical synonym swapping\)/)
      // Clean human prose triggers zero craft signals and injects nothing extra.
      assert.equal(payload.craftSignals, undefined)
      return JSON.stringify({ replacements: [] })
    },
    "Already natural",
  ], { ...context, chapterId: deaiChapter.id, selection: cleanProse, writingPreset: "deai", locale: "en", context: { contextBudget: 0, includeSelection: true } })
  assert.equal(deaiCleanEn.status, "complete")
  assert.equal(deaiCleanEn.changes.length, 0)

  // A partial selection can begin or end inside a quote. A matching amount in
  // untouched text must not hide the loss of another occurrence.
  const spoken = "我没收 840 元"
  const quoteChapter = await post("/chapters", {
    title: "Quoted sum", content: "<p>“" + spoken + "。”</p><p>收据上是 840 元。</p>", volumeId: volume.id,
  })
  const directEdit = { ...context, chapterId: deaiChapter.id, selection: aiProse, writingPreset: "deai",
    locale: "zh", context: { includeSelection: true } }
  for (const [deaiLevel, hint] of [["light", "轻度。"], ["standard", "标准。"], ["deep", "深度。"]]) {
    const suggested = await agentRun("选区改稿", [messages => {
      const payload = JSON.parse(messages.at(-1).content[0].text)
      assert.ok(payload.authorContext.includes(hint))
      assert.equal(payload.authorContext.includes("重点核对编号 2"), deaiLevel !== "light")
      assert.equal(payload.outputRule.includes("空字符串"), deaiLevel !== "light")
      return JSON.stringify({ replacements: deaiLevel === "light" ? [] : [
        { id: 1, text: "她攥紧了那张 84 元的收据。" }, { id: 2, text: "" },
      ] })
    }], { ...directEdit, deaiLevel })
    assert.equal(suggested.status, deaiLevel === "light" ? "complete" : "ready", suggested.error)
    assert.equal(suggested.metrics.requests, 1)
    assert.equal(suggested.requestContext.deaiLevel, deaiLevel)
    if (deaiLevel !== "light") {
      assert.equal(suggested.changes[0].after.content, deaiChapter.content.replace(aiProse.split("\n")[1], ""))
      assert.match(suggested.summary, /已跳过/)
    }
  }
  const mixedLines = ["海面仿佛凝固了。", "这一刻我才明白，船晚了两天，直到三年后才回来。"]
  const mixedChapter = await post("/chapters", {
    title: "Mixed", content: mixedLines.map(line => "<p>" + line + "</p>").join(""), volumeId: volume.id,
  })
  const repairRequest = { ...directEdit, chapterId: mixedChapter.id, selection: mixedLines.join("\n"), deaiLevel: "standard" }
  for (const valid of [true, false]) {
    const revised = await agentRun("选区改稿", [
      JSON.stringify({ replacements: [{ id: 1, text: "海面平静。" }, { id: 2, text: "船晚了两天。三年。" }] }),
      messages => {
        assert.match(messages.at(-1).content[0].text, /只重做编号 2/)
        return JSON.stringify({ replacements: [{ id: 1, text: "不应改动。" },
          { id: 2, text: valid ? "船晚了两天，三年后才回来。" : "" }] })
      },
    ], repairRequest)
    assert.equal(revised.metrics.requests, 2)
    assert.equal(revised.changes[0].after.content, "<p>海面平静。</p><p>" +
      (valid ? "船晚了两天，三年后才回来。" : mixedLines[1]) + "</p>")
  }
  const section = await post("/chapters", { title: "Section", content: "<p>序</p><p>一阵风。</p>", volumeId: volume.id })
  const keptLabel = await agentRun("保留标题", [JSON.stringify({ replacements: [{ id: 1, text: "" }] })],
    { ...directEdit, chapterId: section.id, selection: "序\n一阵风。", deaiLevel: "standard" })
  assert.equal(keptLabel.changes.length, 0)
  assert.match(keptLabel.summary, /短行/)
  const protectedQuote = await agentRun("Preserve dialogue", [
    JSON.stringify({ replacements: [{ id: 1, text: "我收了 840 元" }] }),
  ], { ...directEdit, deaiLevel: "deep", locale: "en", chapterId: quoteChapter.id, selection: spoken })
  assert.equal(protectedQuote.status, "complete", protectedQuote.error)
  assert.equal(protectedQuote.changes.length, 0)
  assert.match(protectedQuote.summary, /dialogue/)
  assert.equal((await api("GET", "/chapters/" + deaiChapter.id)).data.content, deaiChapter.content)

  const flagged = await agentRun("去 AI 味", [
    read(quoteChapter),
    tool("edit_prose", { id: quoteChapter.id, mode: "selection", instruction: "保留原话和数字" }),
    JSON.stringify({ replacements: [{ id: 1, text: "我收了 1840 元" }] }),
    "请核对改动。",
  ], { ...context, chapterId: quoteChapter.id, selection: spoken, writingPreset: "deai", locale: "zh", context: { includeSelection: true } })
  assert.equal(flagged.status, "ready", flagged.error)
  assert.equal(flagged.metrics.requests, 4)
  const candidate = (await getRun(flagged.id)).changes[0]
  assert.equal(candidate.state, "pending")
  assert.deepEqual(candidate.check.changedNumbers, ["840", "1840"])
  assert.equal(candidate.check.dialogueChanged, true)
  assert.equal(candidate.after.content, "<p>“我收了 1840 元。”</p><p>收据上是 840 元。</p>")
  assert.equal((await api("GET", "/chapters/" + quoteChapter.id)).data.content, quoteChapter.content)

  // Verify the direct /api/ai/task endpoint also uses the synced de-AI preset
  // and local craft pre-screening end-to-end.
  const presets = (await api("GET", `/presets?novelId=${novelId}`)).data.items
  const syncedDeai = presets.find(item => item.feature === "deai" && item.isBuiltin)
  assert.ok(syncedDeai && /去 AI 味原则（结构重构，而非机械换词）/.test(syncedDeai.systemPrompt))
  const taskDeai = await call("POST", "/yanfield/api/ai/task", JSON.stringify({
    novelId, chapterId: deaiChapter.id, feature: "deai", selection: aiProse, locale: "zh",
  }))
  assert.equal(taskDeai.status, 200)
  assert.match(taskDeai.body, /"type":"action"/)
  assert.match(taskDeai.body, /"type":"replace-selection"/)

  const db = new DatabaseSync(dbPath)
  try {
    db.prepare("UPDATE agent_runs SET data=? WHERE id=?").run(JSON.stringify({ ...drafts, status: "running" }), drafts.id)
    db.prepare("UPDATE chat_messages SET status='streaming' WHERE id=?").run(drafts.messageId)
    await restart()
    assert.equal((await getRun(drafts.id)).status, "aborted")
    assert.equal(db.prepare("SELECT status FROM chat_messages WHERE id=?").get(drafts.messageId).status, "aborted")
    const imported = [{ title: "One", content: "Hello" }, { title: "Two", content: "World" }]
    db.exec("CREATE TRIGGER import_failure BEFORE INSERT ON chapters WHEN NEW.title='Two' BEGIN SELECT RAISE(ABORT, 'fixture'); END")
    const volumeCount = () => db.prepare("SELECT count(*) AS n FROM volumes WHERE novel_id=?").get(novelId).n
    const beforeImport = volumeCount()
    const failure = await api("POST", "/import/apply", { novelId, chapters: imported, locale: "en" })
    assert.equal(failure.status, 500)
    assert.equal(volumeCount(), beforeImport)
    const newBook = { title: "Tide tables" }
    const createFailure = await api("POST", "/import/apply", { newBook, chapters: imported })
    assert.equal(createFailure.status, 500)
    assert.equal(db.prepare("SELECT count(*) AS n FROM novels WHERE title=?").get(newBook.title).n, 0)
    db.exec("DROP TRIGGER import_failure")
    const created = await api("POST", "/import/apply", { newBook, chapters: imported })
    assert.equal(created.status, 201)
    assert.equal(created.data.chapters.length, 2)
    assert.notEqual(created.data.novelId, novelId)
    await api("DELETE", "/novels/" + created.data.novelId)
    assert.equal((await post("/import/apply", { chapters: imported, locale: "en" })).volume.title, "Imported chapters")
  } finally {
    db.close()
  }
  await api("DELETE", "/novels/" + novelId)
  console.log("[dsh-yanfield] writing smoke ok (conflicts, visibility, checklist, scoped retry, draft checks and versions, budgets, continuity, resume, ten drafts, recovery and import)")
}
