import assert from "node:assert/strict"

export async function checkMaterialTasks({ agentRun, api, tool, reply }) {
  const novelId = (await api("POST", "/novels", { title: "Material scope", genre: "Mystery" })).data.id
  const volumeId = (await api("POST", "/volumes", { novelId, title: "Volume" })).data.id
  const chapterId = (await api("POST", "/chapters", { novelId, volumeId, title: "Dock", content: "<p>A bell rings.</p>" })).data.id
  const sessionId = (await api("POST", "/chat/sessions", { novelId, chapterId, agentId: "supervisor" })).data.id
  const active = { novelId, chapterId }
  const inspect = (check, response = reply) => (messages, tools) => {
    check(JSON.parse(messages[1].content[0].text), tools.map(tool => tool.name))
    return response
  }
  const task = "请读当前章，创建总纲、卷纲、章纲、人物卡和地点卡，每项只写一两句，不修改正文。"
  const scoped = await agentRun(task, [inspect(({ chapterRead, materialReads }, names) => {
    assert.equal(chapterRead.id, chapterId)
    assert.match(chapterRead.content, /bell rings/)
    assert.deepEqual(materialReads.emptyCardKinds, ["location"])
    assert.deepEqual(materialReads.reads.map(row => row.id), [novelId, volumeId, chapterId])
    assert(names.includes("write") && names.includes("read") && names.includes("search"))
    assert(!names.includes("edit_prose") && !names.includes("rename_chapter"))
  })], { ...active, context: { includeCharacters: false } })
  assert.deepEqual(scoped.steps.map(step => step.tool), ["read", "read"])
  for (const message of [
    "请读当前章，只读第一段，更新人物卡和地点卡，不改正文。",
    "请读当前章，仅前两段，更新人物卡和地点卡，不改正文。",
    "Read the current chapter up to paragraph 2, update character cards and location cards without editing the prose.",
    "请读当前章，整理人物卡和地点卡，不改正文，不要读取已有资料。",
  ]) {
    await agentRun(message, [inspect(({ chapterRead, materialReads }) => {
      assert.equal(chapterRead, undefined)
      assert.equal(materialReads, undefined)
    })], active)
  }
  for (const message of [
    task + "同时把本章标题换成雨夜。",
    task + "再续写一章。",
    "分析这段话「" + task + "」",
    "Update the character cards and location cards, then rename the chapter without editing the prose.",
  ]) {
    await agentRun(message, [inspect(({ chapterRead, materialReads }, names) => {
      assert.equal(chapterRead, undefined)
      assert.equal(materialReads, undefined)
      assert(names.includes("edit_prose") && names.includes("rename_chapter"))
    })], active)
  }
  await agentRun("请读当前章，新建制度卡和地点卡，不改正文。", [
    inspect(({ materialReads }) => assert.deepEqual(materialReads.emptyCardKinds.sort(), ["location", "world"])),
  ], active)
  const multiSource = await agentRun("按刚才核对的两章创建角色卡和总纲，不改正文。", [
    inspect(({ chapterRead, materialReads }) => {
      assert.equal(chapterRead, undefined)
      assert.deepEqual(materialReads.reads.map(row => row.id), [novelId])
    }, tool("write", { items: [{ kind: "outline", fields: { theme: "Duty" }, sourceChapterId: chapterId }] })),
    tool("write", { items: [{ kind: "outline", fields: { theme: "Duty" } }] }), reply,
  ], active)
  assert.equal(multiSource.steps.filter(step => step.status === "error").length, 1)
  assert.equal(multiSource.changes[0].targetId, novelId)
  assert.equal(multiSource.incomplete, undefined)
  const create = "请读当前章，创建人物卡和地点卡，不改正文。"
  const wrongTarget = tool("write", { items: [{ kind: "character", id: chapterId, fields: { name: "Reed" } }] })
  const correct = name => tool("write", { items: [{ kind: "character", fields: { name } }] })
  const other = await agentRun(create, [wrongTarget, correct("Other"), reply], active)
  assert.equal(other.failedItems[0].targetId, chapterId)
  assert.equal(other.incomplete, 1)
  const fixed = await agentRun(create, [wrongTarget, correct("Reed"), reply], active)
  assert.equal(fixed.changes.length, 1)
  assert.equal(fixed.changes[0].targetId, null)
  assert.equal(fixed.incomplete, undefined)
  assert.equal(fixed.failedItems?.length ?? 0, 0)
  const start = await agentRun("Read the current chapter, create a character card and a location card without editing the prose.", [
    inspect(({ chapterRead, materialReads }, names) => {
      assert.equal(chapterRead.id, chapterId)
      assert.deepEqual(materialReads.emptyCardKinds.sort(), ["character", "location"])
      assert(!names.includes("edit_prose"))
    }, tool("write", { items: [
      { kind: "character", fields: { name: "A" } },
      { kind: "location", fields: { name: "B" } },
    ] })), reply,
  ], { ...active, sessionId })
  assert.equal(start.changes.length, 2)
  const follow = "只修改刚才的两项资料，人物卡和地点卡各补一句，不改正文。"
  const prior = { ...active, sessionId, previousRunId: start.id }
  await agentRun(follow, [inspect(({ materialReads }) => assert.equal(materialReads, undefined))], prior)
  const applied = await api("POST", "/ai/agent/" + start.id + "/apply", {
    novelId, selections: start.changes.map(({ id }) => ({ id })),
  })
  assert.equal(applied.status, 200)
  const route = async kind => "/" + kind + "/" + (await api("GET", "/" + kind + "?novelId=" + novelId)).data.items[0].id
  const person = await route("characters")
  const place = await route("locations")
  await api("PATCH", place, { name: "Updated" })
  await api("PATCH", person, { aiVisible: false })
  const checkPrevious = () => agentRun(follow, [inspect(({ chapterRead, materialReads }) => {
    assert.equal(chapterRead, undefined)
    assert.deepEqual(materialReads.reads.map(row => row.name), ["Updated"])
  })], prior)
  await checkPrevious()
  await api("PATCH", person, { aiVisible: true, revealAtChapter: 99 })
  await checkPrevious()
  await agentRun(follow, [inspect(({ materialReads }) => assert.equal(materialReads, undefined))],
    { ...prior, context: { includeWorld: false } })
  assert.equal((await api("DELETE", "/novels/" + novelId)).status, 200)
}
