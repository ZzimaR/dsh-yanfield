import assert from "node:assert/strict"
import { mock } from "node:test"

export async function checkWorkspace({ api, agentRun, tool, reply }) {
  {
    const novelId = (await api("POST", "/novels", { title: "PRIVATE book" })).data.id
    const book = "/novels/" + novelId
    const sessionId = (await api("POST", "/chat/sessions", { novelId, agentId: "supervisor" })).data.id
    const original = (await api("GET", "/settings")).data.globalMemory ?? ""
    await api("PATCH", book, { bookMemory: "PRIVATE preference", styleGuide: "PRIVATE style" })
    await api("PATCH", "/settings", { globalMemory: "PRIVATE global" })
    const context = { novelId, sessionId, taskMode: "quick" }
    const decide = (runId, data) => api("POST", "/ai/preferences", { novelId, runId, ...data })
    const save = (runId, text, scope = "book") => decide(runId, { action: "save", scope, text })
    try {
      await agentRun("PRIVATE prior request", ["PRIVATE collaboration"], { novelId, sessionId })
      const question = "/review 1-2"
      const first = await agentRun(question, [(messages, tools) => {
        assert.equal(tools, undefined)
        assert.equal(messages.length, 2)
        assert.equal(messages.at(-1).content[0].text, question)
        assert.doesNotMatch(JSON.stringify(messages), /PRIVATE/)
        return { deltas: ["Chat", " only"], usage: { inputTokens: 50, outputTokens: 2 } }
      }], {
        ...context, chapterId: "PRIVATE", selection: "PRIVATE selection", previousRunId: "PRIVATE",
        history: [{ role: "assistant", content: "PRIVATE history" }],
        mentions: [{ type: "chapter", label: "PRIVATE", id: "PRIVATE" }],
        snapshot: { kind: "world", id: null, fields: { title: "PRIVATE" } },
        revision: { chapterId: "PRIVATE", updatedAt: "PRIVATE" },
        context: { customInstruction: "PRIVATE instruction" },
      }, events => assert.equal(events.filter(item => item.type === "delta").map(item => item.text).join(""), "Chat only"))
      assert.equal(first.status, "complete", first.error)
      assert.equal(first.usage.totalTokens, 52)
      assert.equal(first.metrics.requests, 1)
      assert.equal(first.metrics.toolSchemaTokens, 0)
      assert.equal(first.chapterId, null)
      assert.doesNotMatch(JSON.stringify(first.requestContext), /PRIVATE/)
      const prompt = "以后写对话时，请一直保留人物口头禅。"
      const suggestion = await agentRun(prompt, [messages => {
        assert.deepEqual(messages.slice(1).map(m => m.content[0].text), [question, "Chat only", prompt])
        return reply
      }], context)
      assert.equal(suggestion.preferenceSuggestion, prompt, suggestion.error)
      assert.equal((await api("GET", book)).data.bookMemory, "PRIVATE preference")
      assert.equal((await save(suggestion.id, "a".repeat(3000))).status, 400)
      assert.equal((await save(suggestion.id, "Use distinct voices")).status, 200)
      assert.equal((await save(suggestion.id, "Oops")).status, 409)
      assert.equal((await api("GET", book)).data.bookMemory, "PRIVATE preference\nUse distinct voices")
      const dismissed = await agentRun("I prefer short sentences.", [reply], context)
      assert.equal((await decide(dismissed.id, { action: "dismiss" })).status, 200)
      assert.equal((await save(dismissed.id, "Oops", "global")).status, 409)
      assert.equal((await api("GET", "/settings")).data.globalMemory, "PRIVATE global")
      const transient = await agentRun("I prefer short sentences for this chapter.", [reply], context)
      assert.equal(transient.preferenceSuggestion, undefined)
      const latest = await agentRun("How many?", [messages => {
        assert.equal(messages.length, 8)
        assert.doesNotMatch(JSON.stringify(messages), /PRIVATE|Chat only/)
        return reply
      }], context)
      assert.equal(latest.status, "complete", latest.error)
      const retry = await agentRun(question, [messages => {
        assert.equal(messages.length, 2)
        return "Retried"
      }], { novelId, sessionId, retryRunId: first.id })
      assert.equal(retry.summary, "Retried")
      assert.equal(retry.requestContext.taskMode, "quick")
      const blocked = await agentRun("Edit my book", [tool("read", { kind: "chapter", id: "PRIVATE" })], context)
      assert.equal(blocked.status, "error")
      assert.deepEqual(blocked.changes, [])
      assert.deepEqual(blocked.steps, [])
      const global = await agentRun("I prefer active voice.", [reply], { novelId, sessionId })
      assert.equal((await save(global.id, "Active voice", "global")).status, 200)
      assert.equal((await api("GET", "/settings")).data.globalMemory, "PRIVATE global\nActive voice")
      assert.equal((await api("GET", book)).data.bookMemory, "PRIVATE preference\nUse distinct voices")
      // Removing a reply and the next question must not move the prior private prompt into Quick chat.
      await agentRun("A new subject", [reply], context)
      const route = "/chat/sessions/" + sessionId + "/messages"
      const items = (await api("GET", route + "?novelId=" + novelId)).data.items
      for (const item of items.slice(-3, -1)) {
        assert.equal((await api("DELETE", route + "/" + item.id + "?novelId=" + novelId)).status, 200)
      }
      const isolated = await agentRun("Start again", [messages => {
        assert.equal(messages.length, 2)
        return reply
      }], context)
      assert.equal(isolated.status, "complete", isolated.error)
    } finally {
      await api("PATCH", "/settings", { globalMemory: original })
    }
  }
  {
    const novelId = (await api("POST", "/novels", { title: "Concurrent card saves" })).data.id
    // Force creation and both edits into the same millisecond.
    mock.timers.enable({ apis: ["Date"], now: Date.now() })
    try {
      for (const [route, field] of [["characters", "name"], ["locations", "name"], ["world", "title"], ["foreshadows", "title"]]) {
        const card = (await api("POST", "/" + route, { novelId, [field]: "Initial" })).data
        assert.ok(card.updatedAt, route)
        const path = "/" + route + "/" + card.id
        const save = (value, expectedUpdatedAt) => api("PATCH", path, { [field]: value, expectedUpdatedAt })
        const results = await Promise.all([save("Left", card.updatedAt), save("Right", card.updatedAt)])
        assert.deepEqual(results.map(response => response.status).sort(), [200, 409], route)
        const winner = results.find(response => response.status === 200).data
        assert.equal(Date.parse(winner.updatedAt), Date.parse(card.updatedAt) + 1, route)
        assert.equal((await api("GET", path)).data[field], winner[field], route)
        const next = await save("Next", winner.updatedAt)
        assert.equal(next.status, 200, route)
        assert.equal(Date.parse(next.data.updatedAt), Date.parse(winner.updatedAt) + 1, route)
        assert.equal((await save("Stale", winner.updatedAt)).status, 409, route)
        assert.equal((await api("GET", path)).data[field], "Next", route)
      }
    } finally {
      mock.timers.reset()
    }
  }
  {
    const novelId = (await api("POST", "/novels", { title: "Long catalog" })).data.id
    const ids = []
    for (let i = 0; i < 40; i++) {
      const chapter = (await api("POST", "/chapters", { novelId, title: String(i) + "a".repeat(64) })).data
      ids.push(chapter.id)
    }
    const page = offset => tool("search", { kind: "chapter", limit: 60, offset })
    const seen = []
    while (seen.length < ids.length) {
      const catalog = await agentRun("List the book", [page(seen.length), messages => {
        const result = JSON.parse(messages.findLast(m => m.role === "tool").content[0].text)
        assert.equal(result.total, ids.length)
        assert.ok(result.items.length && result.items.length < ids.length)
        seen.push(...result.items.map(item => item.id))
        assert.equal(result.nextOffset, seen.length === ids.length ? null : seen.length)
        return reply
      }], { novelId })
      assert.equal(catalog.status, "complete")
    }
    assert.deepEqual(seen, ids)
  }
  {
    const testBook = (await api("POST", "/novels", { title: "Time and sources" })).data
    const create = async (title, content) => (await api("POST", "/chapters", { novelId: testBook.id, title, content })).data
    const early = await create("Port", "<p>下午三点差一刻，放下跳板。钥匙藏在船舱。</p>")
    await create("Return", "<p>后来又放下跳板。</p>")
    const context = { novelId: testBook.id, chapterId: early.id, context: { includeArchives: true } }
    const lastTool = messages => JSON.parse(messages.findLast(m => m.role === "tool").content[0].text)
    const search = tool("search", { match: "content", query: "放下跳板" })
    const result = await agentRun("只审稿，不改稿。", [
      search, messages => {
        assert.deepEqual(lastTool(messages).hits.map(hit => hit.id), [early.id])
        return tool("read", { kind: "chapter", id: early.id, limit: 18 })
      }, tool("verify_quotes", { quotes: ["放下跳板", "钥匙藏在船舱"] }),
      messages => {
        assert.deepEqual(lastTool(messages).matches.map(m => m.chapters), [[early.id], []])
        return tool("calculate_time", { minutes: 90, times: ["下午三点差一刻", "三点差一刻"] })
      }, messages => {
        assert.equal(lastTool(messages).times[0].time24, "16:15")
        assert.equal(lastTool(messages).times[1].replacement, "四点十五分")
        return tool("calculate_time", { minutes: -15, times: ["00:05", "bad", "晚上十二点", "十五点半"] })
      }, messages => {
        const { times } = lastTool(messages)
        assert.equal(times[0].dayOffset, -1)
        assert.equal(times[0].replacement, "23:50")
        assert.ok(times[1].error)
        assert.equal(times[2].time24, "23:45")
        assert.equal(times[3].replacement, "十五点十五分")
        return reply
      },
    ], context)
    assert.equal(result.changes.length, 0)
    const card = { kind: "character", fields: { name: "Ada" } }
    const write = tool("write", { items: [card] })
    for (const taskMode of ["research", "review", "plan", "draft", "revise"]) {
      const blocked = await agentRun("Add a character", [write, messages => {
        assert.equal(lastTool(messages).error.code, "TOOL_NOT_ALLOWED")
        return reply
      }], { ...context, taskMode })
      assert.equal(blocked.changes.length, 0)
      assert.equal(blocked.requestContext.taskMode, taskMode)
    }
    const cards = await agentRun("Add a character", [write, reply], { ...context, taskMode: "materials" })
    assert.equal(cards.changes[0].kind, "character")
    for (const [taskMode, input] of [
      ["draft", { mode: "rewrite", id: early.id }],
      ["revise", { mode: "rewrite", title: "New" }],
      ["draft", { mode: "append", id: early.id, organizeNotes: true }],
    ]) {
      const denied = await agentRun("Edit", [tool("edit_prose", { instruction: "Edit", ...input }), reply], { ...context, taskMode })
      assert.equal(denied.steps[0].detail, "当前任务模式不允许此操作")
      assert.equal(denied.changes.length, 0)
    }
    const revised = await agentRun("Revise", [
      tool("read", { kind: "chapter", id: early.id }),
      tool("edit_prose", { mode: "patch", id: early.id, instruction: "Revise", edits: [{ original: "放下跳板", replacement: "慢慢放下跳板" }] }),
      messages => {
        assert.equal(lastTool(messages).netWordChange, 2)
        assert.equal(lastTool(messages).generatedWords, 6)
        return reply
      },
    ], { ...context, taskMode: "revise" })
    assert.equal(revised.status, "ready")
    const historyRun = await agentRun("Which promise?", [messages => {
      const context = JSON.parse(messages[1].content[0].text)
      assert.deepEqual(context.earlierAuthorExcerpts, ["Keep the promise"])
      assert.equal(context.history.length, 10)
      assert.doesNotMatch(JSON.stringify(context), /Old inference/)
      return reply
    }], { ...context, history: [
      { role: "user", content: "Keep the promise" }, { role: "assistant", content: "Old inference" },
      ...Array.from({ length: 10 }, (_, n) => ({ role: n % 2 ? "assistant" : "user", content: String(n) })),
    ] })
    assert.equal(historyRun.metrics.compactedMessages, 2)
    const planned = await agentRun("Plan a scene", [
      messages => {
        assert.equal(JSON.parse(messages[1].content[0].text).current.activeChapter.chapterNumber, 1)
        return tool("read", { kind: "chapter", id: early.id })
      },
      tool("write", { items: [{ kind: "blueprint", id: early.id, sourceChapterId: early.id, fields: { hooks: "Wrong shape" } }] }),
      messages => {
        assert.equal(lastTool(messages).items[0].error.code, "INVALID_ARGUMENTS")
        return tool("write", { items: [{ kind: "blueprint", id: early.id, sourceChapterId: early.id, fields: { hooks: ["A new clue"] } }] })
      }, reply,
    ], { ...context, taskMode: "plan" })
    assert.equal(planned.changes[0].kind, "blueprint")
    const recovered = await agentRun("Find the scene", [search, search, messages => {
      assert.match(JSON.parse(messages.at(-1).content[0].text).repeatedLookup, /重复将停止/)
      return tool("read", { kind: "chapter", id: early.id })
    }, reply], { ...context, context: { includeArchives: false } })
    assert.equal(recovered.status, "complete")
    const denied = await agentRun("Review only", [search, reply], { ...context, context: { outlineOnly: true } })
    assert.equal(denied.steps[0].status, "error")
    const beyondEnd = await agentRun("Check the chapter directory", [
      tool("search", { kind: "chapter", query: "第三回" }),
      messages => {
        const result = lastTool(messages)
        assert.equal(result.total, 0)
        assert.equal(result.chapterCount, 2)
        assert.equal(result.nextOffset, null)
        return reply
      },
    ], { novelId: testBook.id })
    assert.equal(beyondEnd.status, "complete")
    const port = (await api("POST", "/world", { novelId: testBook.id, category: "rule", title: "Port" })).data
    const findPort = offset => tool("search", { query: "Port", offset, limit: 1 })
    const mixed = await agentRun("Find Port", [
      findPort(0), messages => {
        const page = lastTool(messages)
        assert.equal(page.total, 2)
        assert.equal(page.items[0].kind, "chapter")
        return findPort(page.nextOffset)
      }, messages => {
        const page = lastTool(messages)
        assert.equal(page.items[0].kind, "world")
        assert.equal(page.nextOffset, null)
        return reply
      },
    ], { ...context, context: { includeWorld: true } })
    assert.deepEqual(mixed.steps[1].targets, [{ kind: "world", id: port.id, title: "Port" }])
    for (const scope of [{ includeWorld: false }, { outlineOnly: true }]) {
      await agentRun("Find Port", [findPort(0), messages => {
        assert.equal(lastTool(messages).total, 1)
        assert.equal(lastTool(messages).items[0].id, early.id)
        return reply
      }], { ...context, context: scope })
    }
    const repeatedText = await create("Landing", "<p>放下跳板，又放下跳板。</p>")
    const more = await agentRun("Find all references", [
      tool("search", { kind: "chapter", match: "content", query: "放下跳板", limit: 2 }), messages => {
        assert.equal(lastTool(messages).nextOffset, 2)
        return tool("search", { kind: "chapter", match: "content", query: "放下跳板", offset: 2 })
      }, messages => {
        assert.deepEqual(lastTool(messages).hits.map(hit => hit.chapterNumber), [3, 3])
        assert.equal(lastTool(messages).nextOffset, null)
        return reply
      },
    ], { novelId: testBook.id })
    assert.deepEqual(more.steps[1].targets.map(t => t.id), [repeatedText.id])
    const session = async () => (await api("POST", "/chat/sessions", { novelId: testBook.id, agentId: "supervisor" })).data.id
    const sessionId = await session()
    await agentRun("请保留渡船的名字", [reply], { ...context, sessionId })
    const history = tool("search", { match: "author-history", query: "渡船" })
    for (const id of [sessionId, await session()]) {
      await agentRun("Check earlier instructions", [history, messages => {
        assert.equal(lastTool(messages).hits.length, id === sessionId ? 1 : 0)
        return reply
      }], { ...context, sessionId: id })
    }
  }
  {
    const book = (await api("POST", "/novels", { title: "Archive of edits" })).data
    const context = { novelId: book.id }
    const create = async (title, content) => (await api("POST", "/chapters", { ...context, title, content })).data
    const lastTool = messages => JSON.parse(messages.findLast(m => m.role === "tool").content[0].text)
    const content = "<p>云开。</p><p>潮起。</p>"
    const scene = await create("Harbor", content)
    const read = tool("read", { kind: "chapter", id: scene.id })
    const patch = (original, replacement) => tool("edit_prose", {
      id: scene.id, mode: "patch", instruction: "Edit one phrase", edits: [{ original, replacement }],
    })
    const edits = await agentRun("把云开改成天晴，潮起改成潮落", [
      read, patch("云开", "天晴"), read, messages => {
        assert.equal(lastTool(messages).content, "<p>天晴。</p><p>潮起。</p>")
        return patch("潮起", "潮落")
      }, reply,
    ], context)
    assert.equal(edits.changes.length, 1)
    const [change] = edits.changes
    assert.equal(change.before.content, content)
    assert.equal(change.after.content, "<p>天晴。</p><p>潮落。</p>")
    const consecutive = await agentRun("先改天气，接着改潮水", [
      read, patch("云开", "天晴"), patch("潮起", "潮落"), reply,
    ], context)
    assert.equal(consecutive.changes[0].after.content, change.after.content)
    assert.equal(consecutive.changes.length, 1)
    const endpoint = "/ai/agent/" + edits.id + "/apply"
    const saved = async () => (await api("GET", "/chapters/" + scene.id)).data.content
    assert.equal((await api("POST", endpoint, { ...context, selections: [{ id: change.id }] })).status, 200)
    assert.equal(await saved(), change.after.content)
    assert.equal((await api("POST", endpoint, { ...context, op: "undo" })).status, 200)
    assert.equal(await saved(), content)

    const concurrent = await agentRun("换掉云开", [
      read, async () => {
        assert.equal((await api("PATCH", "/chapters/" + scene.id, { content: "<p>作者的新稿。</p>" })).status, 200)
        return patch("云开", "天晴")
      }, reply,
    ], context)
    assert.equal(concurrent.steps.at(-1).status, "error")
    assert.equal(concurrent.changes.length, 0)
    assert.equal(await saved(), "<p>作者的新稿。</p>")

    {
      // Both lines recur. Only the full exchange is a unique anchor.
      const answer = "<p>“<strong>六点</strong>那趟走了。”</p>"
      const question = "<p>老孙抬头：“车不赶了？”</p>"
      const html = answer + question + "<p></p>" + answer + question + "<p>风停。<br>灯&amp;船。</p>"
      const { id } = await create("末班车", html)
      const read = tool("read", { kind: "chapter", id })
      const revise = edits => tool("edit_prose", { id, mode: "patch", instruction: "校对对话", edits })
      const dialog = { original: "“车不赶了？”\n\n“六点那趟走了。”", replacement: "“车还赶吗？”\n“七点半那趟走了。”" }
      const final = { original: "风停。\r\n灯&船", replacement: "起风。\n船&灯" }
      const expected = answer + question.replace("不赶了", "还赶吗") + "<p></p>" + answer.replace("六点", "七点半") +
        question + "<p>起风。<br>船&amp;灯。</p>"
      const run = await agentRun("校对末班车的对话和结尾", [read, revise([dialog, final]), reply], context)
      assert.equal(run.changes[0].after.content, expected)
      const saved = async () => (await api("GET", "/chapters/" + id)).data.content
      const endpoint = "/ai/agent/" + run.id + "/apply"
      assert.equal(await saved(), html)
      assert.equal((await api("POST", endpoint, { ...context, selections: [{ id: run.changes[0].id }] })).status, 200)
      assert.equal(await saved(), expected)
      assert.equal((await api("POST", endpoint, { ...context, op: "undo" })).status, 200)
      assert.equal(await saved(), html)
      const batch = await agentRun("整理末班车", [read, tool("organize_chapters", {
        changes: [{ id, inlineEdits: [dialog, final] }], moves: [],
      }), reply], context)
      assert.equal(batch.changes[0].chapterBatch.entries[0].after.content, expected)

      for (const [invalid, code] of [
        [{ ...dialog, replacement: "车开走了。" }, "PATCH_STRUCTURE"],
        [{ original: "走了。”\n老孙", replacement: "晚了。”\n老孙" }, "PATCH_NOT_LOCATED"],
        [{ original: "六点那趟走了。”\n风停。", replacement: "走了。\n雨停。" }, "PATCH_NOT_LOCATED"],
        [{ original: "灯&船", replacement: "码头" }, "TOOL_FAILED"],
        [{ ...dialog, replacement: "车呢？\n<b>走了。</b>" }, "TOOL_FAILED"],
      ]) {
        const rejected = await agentRun("校对末班车", [read, revise([final, invalid]), messages => {
          assert.equal(lastTool(messages).error.code, code)
          return reply
        }], context)
        assert.equal(rejected.steps.at(-1).status, "error")
        assert.equal(rejected.changes.length, 0)
      }
      assert.equal(await saved(), html)
    }

    const original = await create("Original", "<p>序。</p><p>晨曦。</p><p>散场。</p>")
    const other = await create("Other", "<p>晨曦。</p><p>等了片刻。</p><p>散场。</p>")
    const trimmed = await agentRun("截掉重复章尾", [
      tool("organize_chapters", { changes: [{ id: original.id, duplicateTailIn: other.id }], moves: [] }), reply,
    ], context)
    assert.equal(trimmed.steps[0].status, "error")
    assert.equal(trimmed.changes.length, 0)

    const empty = await create("Noon", "")
    const drafted = await agentRun("起草并修订午间场景", [
      tool("edit_prose", { mode: "append", id: empty.id, instruction: "午间场景" }),
      "正午，潮又起。", tool("read", { kind: "chapter", id: empty.id }),
      tool("edit_prose", { mode: "patch", id: empty.id, instruction: "具体一点", edits: [
        { original: "潮又起", replacement: "浪头越过了石阶" },
      ] }), reply,
    ], { ...context, chapterId: empty.id })
    assert.equal(drafted.changes[0].after.content, "<p>正午，浪头越过了石阶。</p>")

    const html = "<p>港口。</p>".repeat(800) + "<p>灯&amp;船<strong>靠岸</strong>。</p>"
    const long = await create("Night", html)
    const located = await agentRun("核对原句", [
      tool("search", { kind: "chapter", match: "content", query: "船靠岸" }), messages => {
        const [hit] = lastTool(messages).hits
        assert.equal(hit.id, long.id)
        assert.equal(hit.at, html.indexOf("船"))
        return tool("read", { kind: "chapter", id: hit.id, offset: hit.at })
      }, tool("verify_quotes", { quotes: ["船靠岸"] }), messages => {
        assert.deepEqual(lastTool(messages).matches[0].chapters, [long.id])
        return reply
      },
    ], context)
    assert.equal(located.status, "complete")

    const sessionId = (await api("POST", "/chat/sessions", { ...context, agentId: "supervisor" })).data.id
    const chat = { ...context, sessionId }
    await agentRun("约定在旧港见", [reply], chat)
    const prompt = "检查约定"
    const first = await agentRun(prompt, [reply], chat)
    await agentRun("改约定在新港见", [reply], chat)
    const retry = await agentRun(prompt, [
      tool("search", { match: "author-history", query: "约定" }), messages => {
        assert.deepEqual(lastTool(messages).hits.map(hit => hit.snippet), ["约定在旧港见"])
        return reply
      },
    ], { ...chat, retryRunId: first.id })
    assert.equal(retry.status, "complete")
  }
}
