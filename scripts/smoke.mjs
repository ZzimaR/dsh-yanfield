import "./tool-schema-smoke.mjs"
import "./receipt-smoke.mjs"
import "./material-facts-smoke.mjs"
import "./deai-boundary-smoke.mjs"
import { checkMaterialTasks } from "./material-task-smoke.mjs"
import { hostRequest } from "./host-request.mjs"
import { checkWriterCompare } from "./writer-compare-smoke.mjs"
import { checkManuscript } from "./manuscript-smoke.mjs"
import { checkWorkspace } from "./workspace-smoke.mjs"
import { EventEmitter } from "node:events"
import { mkdtemp, readFile, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { Readable } from "node:stream"
import assert from "node:assert/strict"
import { DatabaseSync } from "node:sqlite"
import { checkWriting } from "./writing-smoke.mjs"
import { checkBackups } from "./backup-smoke.mjs"
import { checkReviewRegressions } from "./review-smoke.mjs"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-dsh-"))
const dbPath = path.join(dir, "custom.db")
process.env.YANFIELD_DB_PATH = dbPath
process.env.DSH_HOME = dir
process.env.DEEPSEEK_API_KEY = "fake-host-key-for-isolation-test"

const host = await import(pathToFileURL(path.join(root, "dist", "host.js")).href)
const plugin = host.default ?? host
if (plugin.name !== "dsh-yanfield" || typeof plugin.apply !== "function") {
  throw new Error("宿主入口没有导出 apply")
}

let modelWindow = 32000
let localRoute = false
let toolSequence = 0
const scriptedReplies = []
const outputLimits = []
const requestedRoutes = []
const requestCaps = []
const legacyConnection = { requestRejection: () => null }
let connection = legacyConnection
const ctx = {
  get(name) {
    if (name === "connection") return connection
    if (name === "credentials") return { resolve: async () => ({ value: "smoke-fixture" }) }
    return undefined
  },
  deepseekAccount: { getState: async () => ({ status: "signed-out" }) },
  llm: {
    listProviders: () => [{ id: "deepseek-account" }, { id: "deepseek-official" }, ...(localRoute ? [{ id: "lmstudio" }] : [])],
    listModels: async (route) => route === "lmstudio"
      ? [{ id: "local-qwen", label: "Local Qwen", contextWindow: 32512 }]
      : [{ id: "deepseek-flash", label: "烟测模型", contextWindow: modelWindow }],
    async *stream({ provider, model, maxTokens, messages, tools, signal }) {
      requestedRoutes.push({ provider, model })
      requestCaps.push(maxTokens)
      const scripted = scriptedReplies.shift()
      if (scripted !== undefined) {
        const value = typeof scripted === "function" ? await scripted(messages, tools, signal) : scripted
        if (value && typeof value === "object") {
          for (const text of value.thoughts ?? []) yield { type: "reasoning-delta", text }
          if (value.reply) yield { type: "text-delta", text: value.reply }
          for (const text of value.deltas ?? []) yield { type: "text-delta", text }
          for (const [index, call] of (value.calls ?? (value.name ? [value] : [])).entries()) {
            const argumentsText = call.input ?? JSON.stringify(call.args)
            const id = `native-${++toolSequence}`
            yield {
              type: "tool-call-delta", index, id,
              ...(!call.finalBlock ? { name: call.name } : {}),
              argumentsDelta: argumentsText.slice(0, 15),
            }
            yield {
              type: "tool-call-delta", index,
              ...(call.repeatMetadata ? { id, name: call.name } : {}),
              argumentsDelta: argumentsText.slice(15),
            }
            if (call.finalBlock) {
              yield { type: "block-end", index, block: { type: "tool-call", id, name: call.name, arguments: argumentsText } }
            }
          }
          if (value.usage) yield { type: "usage", usage: value.usage }
        } else if (value) yield { type: "text-delta", text: value }
        if (!value?.omitFinish) yield { type: "finish", reason: { kind: value?.finish ?? "stop", failure: value?.failure } }
        return
      }
      outputLimits.push(maxTokens)
      if (outputLimits.length === 1) {
        yield { type: "usage", usage: { inputTokens: 2000, outputTokens: 1400 } }
        yield { type: "finish", reason: { kind: "max-tokens" } }
        return
      }
      yield { type: "text-delta", text: "完成" }
      yield { type: "usage", usage: { inputTokens: 2100, outputTokens: 100 } }
      yield { type: "finish", reason: { kind: "stop" } }
    },
  },
}
let handler
plugin.apply({
  ...ctx,
  effect: setup => setup(),
  webServer: {
    register(route) {
      assert.equal(route.auth, "required")
      handler = route.handler
      return () => {}
    },
  },
})

const call = (...args) => hostRequest(handler, ...args)

try {
  const created = await call("POST", "/yanfield/api/novels", JSON.stringify({ title: "插件烟测", genre: "仙侠" }))
  if (created.status !== 200 && created.status !== 201) {
    throw new Error(`创建作品失败 ${created.status} ${created.body}`)
  }
  const shelf = "/yanfield/api/novels"
  const lifetime = new AbortController()
  const peer = { id: "fixture", signal: lifetime.signal }
  connection = { admit: () => { throw new Error("unexpected second admission") } }
  assert.equal((await call("GET", shelf, undefined, {}, peer)).status, 200)
  lifetime.abort()
  assert.equal((await call("GET", shelf, undefined, {}, peer)).status, 401)
  assert.equal((await call("GET", shelf, undefined, { "x-peer-id": peer.id })).status, 403)
  connection = {
    admit: req => req.headers.cookie === "session=fixture" && req.method === "GET" && req.url === shelf
      ? { peer: { id: "fixture", signal: new AbortController().signal } }
      : { rejection: 401 },
  }
  const listed = await call("GET", shelf, undefined, { cookie: "session=fixture" })
  const payload = JSON.parse(listed.body)
  if (listed.status !== 200 || !Array.isArray(payload.items) || payload.items.length < 1) {
    throw new Error(`书架没有读回来 ${listed.status} ${listed.body}`)
  }
  assert.equal((await call("GET", shelf)).status, 401)
  for (const status of [401, 403, 503]) {
    connection = { ...legacyConnection, admit: () => ({ rejection: status }) }
    const denied = await call("GET", shelf)
    assert.equal(denied.status, status)
    assert.deepEqual(JSON.parse(denied.body), { error: "未授权" })
  }
  for (const invalid of [undefined, {}, { admit: () => ({}) }, { admit: () => ({ peer: {} }) }, { admit: () => { throw new Error("offline") } }]) {
    connection = invalid
    assert.equal((await call("GET", shelf)).status, 403)
  }
  connection = { requestRejection: () => 401 }
  assert.equal((await call("GET", shelf)).status, 401)
  connection = legacyConnection
  const novel = payload.items.find((item) => item.title === "插件烟测")
  assert.ok(novel, "书架应包含新建作品")

  async function api(method, route, body) {
    const result = await call(method, `/yanfield/api${route}`, body === undefined ? undefined : JSON.stringify(body))
    return { ...result, data: JSON.parse(result.body) }
  }

  const { data: system } = await api("GET", "/system")
  const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"))
  assert.equal(system.dbPath, dbPath)
  assert.equal(system.version, manifest.version)
  assert.equal((await api("GET", "/novels/%ZZ")).status, 400)
  const providers = await api("GET", "/providers")
  const credentialDb = new DatabaseSync(dbPath, { readOnly: true })
  try {
    assert.equal(credentialDb.prepare("SELECT count(*) AS n FROM providers WHERE api_key=?")
      .get(process.env.DEEPSEEK_API_KEY).n, 0, "DSH credentials must not be copied into plugin storage")
  } finally {
    credentialDb.close()
  }
  const harness = providers.data.items.find((item) => item.kind === "harness")
  assert.equal(harness.baseUrl, "harness:deepseek-official", "首次初始化应选择有凭据的路由")
  assert.equal(harness.models[0].contextWindow, 32000)
  modelWindow = 64000
  const synced = (await api("GET", "/providers")).data.items.find((item) => item.id === harness.id)
  assert.equal(synced.models[0].contextWindow, 64000)
  const account = providers.data.items.find(item => item.baseUrl === "harness:deepseek-account")
  assert.equal(account.available, false)
  localRoute = true
  const catalogs = await Promise.all([api("GET", "/providers"), api("GET", "/providers")])
  const local = catalogs[0].data.items.find(item => item.baseUrl === "harness:lmstudio")
  assert.equal(local.models[0].contextWindow, 32512)
  assert(local.available)
  for (const catalog of catalogs) {
    assert.deepEqual(catalog.data.items.filter(item => item.baseUrl === "harness:lmstudio").map(item => item.id), [local.id])
  }

  assert.equal((await api("PATCH", "/settings", { defaultContext: { contextBudget: 12000 } })).status, 200)
  assert.equal((await api("PATCH", "/settings", { defaultContext: { contextBudget: 2000001 } })).status, 400)
  const restarted = await import(`${pathToFileURL(path.join(root, "dist", "host.js")).href}?restart`)
  restarted.apply(ctx)
  handler = restarted.createHttpHandler(ctx)
  assert.equal((await api("GET", "/settings")).data.defaultContext.contextBudget, 12000)
  assert.equal((await api("GET", "/providers/harness")).data.current, "harness:deepseek-official")

  async function runAgent(maxTokens, expectedError) {
    const result = await call("POST", "/yanfield/api/ai/agent", JSON.stringify({
      novelId: novel.id, message: "烟测任务", context: { maxTokens },
    }))
    assert.equal(result.status, 200)
    const events = result.body.split(/\r?\n/).filter(line => line.startsWith("data: "))
      .map(line => JSON.parse(line.slice(6)))
    if (expectedError) {
      const run = events.findLast(event => event.type === "agent")?.run
      assert.equal(run?.status, "error")
      assert.equal(run?.error, expectedError)
    }
    return events.findLast(event => event.type === "done")?.usage
  }
  const usage = await runAgent(3000)
  assert.deepEqual(outputLimits, [3000, 3000])
  assert.equal(usage.totalTokens, 5600, "截断的调用也应计入用量")
  await runAgent(1000)
  assert.deepEqual(outputLimits, [3000, 3000, 1000])
  const localSelection = { providerId: local.id, model: "local-qwen" }
  assert.equal((await api("PATCH", "/settings", { models: { chat: localSelection, prose: localSelection } })).status, 200)
  scriptedReplies.push("Local route")
  await runAgent(1000)
  assert.equal(requestedRoutes.at(-1).provider, "lmstudio")
  assert.equal(requestedRoutes.at(-1).model, "local-qwen")
  localRoute = false
  const requestsBeforeRemoval = requestedRoutes.length
  await runAgent(1000, "宿主没有注册当前路由")
  assert.equal(requestedRoutes.length, requestsBeforeRemoval, "路由移除后不能向失效路由或其他模型发请求")
  const unavailableLocal = (await api("GET", "/providers")).data.items.find(item => item.id === local.id)
  assert.equal(unavailableLocal.available, false)
  localRoute = true
  assert.equal((await api("GET", "/providers")).data.items.find(item => item.id === local.id).available, true)
  scriptedReplies.push("Local route restored")
  await runAgent(1000)
  assert.equal(requestedRoutes.at(-1).provider, "lmstudio")
  assert.equal(requestedRoutes.at(-1).model, "local-qwen")
  const officialSelection = { providerId: harness.id, model: "deepseek-flash" }
  await checkWriterCompare({ api, call, handler, scriptedReplies, requestedRoutes, requestCaps, writers: [officialSelection, localSelection] })
  assert.equal((await api("PATCH", "/settings", { models: { chat: officialSelection, prose: officialSelection } })).status, 200)
  assert.equal((await api("GET", "/providers/harness")).data.current, "harness:deepseek-official")

  const novelId = novel.id
  const tool = (name, args) => ({ name, args })
  const reply = "Done"
  const replaceSelection = (id, text) => JSON.stringify({ replacements: [{ id, text }] })
  async function agentRun(message, replies, context = {}, inspectEvents) {
    scriptedReplies.push(...replies)
    const result = await call("POST", "/yanfield/api/ai/agent", JSON.stringify({ novelId, message, ...context }))
    assert.equal(result.status, 200)
    assert.equal(scriptedReplies.length, 0)
    const events = result.body.split(/\r?\n/).filter((line) => line.startsWith("data: "))
      .map((line) => JSON.parse(line.slice(6)))
    inspectEvents?.(events)
    return events.findLast((event) => event.type === "agent").run
  }
  const lookupOnly = await agentRun("Which chapter is this?", [
    messages => {
      const guidance = JSON.parse(messages.at(-1).content[0].text).replyInstruction
      assert.equal(guidance.fictionOnly, undefined)
      assert.equal(guidance.operationRecap, undefined)
      assert.doesNotMatch(messages[0].content[0].text, /仅限聊天试写/)
      return reply
    },
  ], { taskMode: "research" })
  assert.equal(lookupOnly.summary, reply)
  const publicPrice = await api("GET", "/ai/pricing")
  assert.equal(publicPrice.status, 200)
  assert.deepEqual(publicPrice.data.rates.map(rate =>
    [rate.cachedInputPerMillion, rate.inputPerMillion, rate.outputPerMillion]), [[0.04, 2, 8], [0.02, 1, 4]])
  for (const patch of [
    { agentTokenLimit: -1 }, { agentTokenLimit: 1.5 }, { agentCostLimit: -1 },
    { agentCostLimit: 10001 }, { defaultContext: { maxTokens: 64001 } },
  ]) assert.equal((await api("PATCH", "/settings", patch)).status, 400)
  const metered = await agentRun("Check the manuscript", [
    { reply, usage: { inputTokens: 200, cacheReadTokens: 100, outputTokens: 50, reasoningTokens: 30 } },
  ])
  assert.equal(metered.usage.promptTokens, 300)
  assert.equal(metered.usage.completionTokens, 50)
  assert.equal(metered.usage.cachedInputTokens, 100)
  assert.equal(metered.usage.reportedCost.source, "deepseek-pricing")
  assert.equal(metered.usage.reportedCost.complete, true)
  assert([0.000402, 0.000804].includes(metered.usage.reportedCost.amount))
  assert.equal(metered.usage.estimatedCostCny, metered.usage.reportedCost.amount)
  const zeroCache = await agentRun("Reply", [
    { reply, usage: { promptTokens: 300, cachedInputTokens: 0, completionTokens: 50, cost: 0.001, currency: "CNY" } },
  ])
  assert.equal(zeroCache.usage.promptTokens, 300)
  assert.equal(zeroCache.usage.cachedInputTokens, 0)
  assert.deepEqual(zeroCache.usage.reportedCost, { amount: 0.001, currency: "CNY", complete: true })
  const tokenBudget = await api("PATCH", "/settings", { agentTokenLimit: 14000 })
  assert.equal(tokenBudget.status, 200)
  const atLimit = await agentRun("Read the book", [
    { ...tool("search", {}), usage: { inputTokens: 13500, cacheReadTokens: 0, outputTokens: 499 } },
  ], { context: { maxTokens: 9000 } })
  assert.equal(atLimit.errorCode, "TASK_BUDGET")
  assert.equal(atLimit.spending.calls, 1)
  assert(requestCaps.at(-1) > 0 && requestCaps.at(-1) < 9000)
  assert.equal((await api("PATCH", "/settings", { agentTokenLimit: 0, agentCostLimit: 0.025 })).status, 200)
  const costBudget = await agentRun("Read the book", [
    { ...tool("search", {}), usage: { inputTokens: 1300, cacheReadTokens: 0, outputTokens: 50, cost: 0.024999, currency: "CNY" } },
  ], { context: { maxTokens: 9000 } })
  assert.equal(costBudget.errorCode, "TASK_BUDGET")
  assert.equal(costBudget.spending.calls, 1)
  assert.equal(costBudget.usage.reportedCost.amount, 0.024999)
  assert(requestCaps.at(-1) > 0 && requestCaps.at(-1) < 9000)
  assert.equal((await api("PATCH", "/settings", { agentCostLimit: 0 })).status, 200)

  const withoutCache = await agentRun("Reply", [{ reply, usage: { promptTokens: 300, completionTokens: 50 } }])
  assert.equal(withoutCache.usage.reportedCost, undefined)
  assert.equal(withoutCache.usage.estimatedTokens, false)

  const initialVolume = (await api("POST", "/volumes", { novelId, title: "Volume A" })).data
  const finalVolume = (await api("POST", "/volumes", { novelId, title: "Volume B" })).data
  const chapterAt = async (volume, title) => (await api("POST", "/chapters", { novelId, title, volumeId: volume.id })).data
  await chapterAt(initialVolume, "Opening")
  const setupChapter = await chapterAt(initialVolume, "Clue")
  const payoffChapter = await chapterAt(finalVolume, "Payoff")
  const clue = (title, plantedChapterId, payoffChapterId) => tool("write", {
    items: [{ kind: "foreshadow", fields: { title, plantedChapterId, payoffChapterId } }],
  })
  const crossVolume = await agentRun("Prepare the clue", [clue("Cross-volume clue", setupChapter.id, payoffChapter.id), reply])
  assert.equal(crossVolume.changes.length, 1)
  const reversed = await agentRun("Prepare the clue", [clue("Reverse clue", payoffChapter.id, setupChapter.id), reply])
  assert.equal(reversed.changes.length, 0)
  assert((await api("DELETE", "/volumes/" + initialVolume.id)).status < 300)
  assert((await api("DELETE", "/volumes/" + finalVolume.id)).status < 300)
  for (const item of (await api("GET", "/chapters?novelId=" + novelId)).data.items) {
    if (["Opening", "Clue", "Payoff"].includes(item.title)) await api("DELETE", "/chapters/" + item.id)
  }
  console.log("[dsh-yanfield] cache-aware per-call usage and cross-volume clue order OK")
  const undo = run => api("POST", `/ai/agent/${run.id}/apply`, { novelId, op: "undo" })
  const apply = (run, changes) => api("POST", `/ai/agent/${run.id}/apply`, { novelId, selections: changes.map(({ id }) => ({ id })) })
  const createPlace = async (name, parentId) =>
    (await api("POST", "/locations", { novelId, name, kind: "town", parentId })).data
  const oldParent = await createPlace("旧港")
  const newParent = await createPlace("新港")
  const linkedPlace = await createPlace("渡口", oldParent.id)
  const linkedRun = await agentRun("Move the ferry stop to the new harbor", [
    tool("read", { kind: "location", id: linkedPlace.id }),
    tool("write", { items: [{ kind: "location", id: linkedPlace.id, fields: { parentId: newParent.id } }] }),
    reply,
  ])
  const expectedLinks = { [`location:${oldParent.id}`]: "旧港", [`location:${newParent.id}`]: "新港" }
  assert.deepEqual(linkedRun.linkTitles, expectedLinks)
  assert.equal(linkedRun.changes[0].after.parentId, newParent.id)
  const runRoute = `/ai/agent/${linkedRun.id}?novelId=${novelId}`
  const clearLinkSnapshot = () => {
    const db = new DatabaseSync(dbPath)
    try {
      db.prepare("UPDATE agent_runs SET data = json_remove(data, '$.linkTitles') WHERE id = ?").run(linkedRun.id)
    } finally {
      db.close()
    }
  }
  clearLinkSnapshot()
  assert.deepEqual((await api("GET", runRoute)).data.linkTitles, expectedLinks)
  const appliedLink = await apply(linkedRun, linkedRun.changes)
  assert.equal(appliedLink.status, 200)
  assert.deepEqual(appliedLink.data.linkTitles, expectedLinks)
  assert.equal((await api("GET", `/locations/${linkedPlace.id}`)).data.parentId, newParent.id)
  assert.equal((await api("DELETE", `/locations/${oldParent.id}`)).status, 200)
  assert.deepEqual((await api("GET", runRoute)).data.linkTitles, expectedLinks)
  clearLinkSnapshot()
  assert.deepEqual((await api("GET", runRoute)).data.linkTitles, { [`location:${newParent.id}`]: "新港" })
  const withoutThoughts = await agentRun("Reply without reasoning", [{ deltas: ["First chunk.", "\n\nSecond chunk."] }], {}, events => {
    assert.deepEqual(events.filter(event => event.type === "agent-thinking").map(event => event.phase), ["start", "end"])
    const first = events.findIndex(event => event.type === "delta")
    const summary = events.findIndex(event => event.type === "agent" && event.run.answering)
    assert(first > 0 && summary > first, "Reply chunks must precede the completed answer")
    assert.deepEqual(events.slice(first, summary).filter(event => event.type === "delta").map(event => event.text), [
      "First chunk.", "\n\nSecond chunk.",
    ])
  })
  assert.equal(withoutThoughts.status, "complete")
  assert.equal(withoutThoughts.thoughts, undefined)
  assert.equal(withoutThoughts.summary, "First chunk.\n\nSecond chunk.")
  const interruptedThought = await agentRun("Stop in the middle of reasoning", [
    { thoughts: ["Partial thought"], finish: "aborted" },
  ], {}, events => {
    assert.deepEqual(events.filter(event => event.type === "agent-thinking").map(event => event.phase), ["start", "delta"])
  })
  assert.equal(interruptedThought.status, "aborted")
  assert.equal(interruptedThought.errorCode, "MODEL_ABORTED")
  assert.deepEqual(interruptedThought.thoughts.map(thought => thought.text), ["Partial thought"])
  assert.deepEqual(interruptedThought.changes, [])

  const retriedThought = await agentRun("Retry after a truncated model response", [
    { thoughts: ["First attempt"], deltas: ["Interrupted reply"], finish: "max-tokens" },
    { thoughts: ["Second attempt"], reply },
  ], {}, events => {
    const interrupted = events.findIndex(event => event.type === "delta" && event.text === "Interrupted reply")
    const next = events.findIndex((event, index) => index > interrupted && event.type === "agent-thinking")
    assert(interrupted >= 0 && next > interrupted)
    assert.equal(events[next].phase, "start")
  })
  assert.equal(retriedThought.status, "complete")
  assert.deepEqual(retriedThought.thoughts.map(thought => thought.text), ["First attempt", "Second attempt"])
  assert.equal(retriedThought.summary, reply)
  const batch = await agentRun("Create a character and a location card.", [
    { ...tool("write", { items: [
      { kind: "character", fields: { name: "Batch character", role: "ferrymaster" } },
      { kind: "location", fields: { name: "Batch pier", kind: "building" } },
    ] }), repeatMetadata: true },
    (messages) => {
      const result = messages.findLast(message => message.role === "tool")
      const original = messages.findLast(message => message.role === "assistant").content.find(part => part.type === "tool-call")
      assert.equal(original.name, "write", "重复的工具名元数据不能拼进工具名")
      assert.equal(result.toolCallId, original.id)
      const receipt = JSON.parse(result.content[0].text)
      assert.deepEqual(receipt.items.map(item => [item.title, item.ok]), [["Batch character", false], ["Batch pier", true]])
      assert.equal(receipt.items[0].error.fields[0].path, "fields.role")
      return { ...tool("write", { items: [
        { kind: "character", fields: { name: "Batch character", role: "supporting", identity: "ferrymaster" } },
      ] }), finalBlock: true }
    }, reply,
  ], {})
  assert.equal(batch.incomplete, undefined)
  assert.equal(batch.steps[0].status, "partial")
  assert.deepEqual(batch.changes.map(change => change.title), ["Batch pier", "Batch character"])
  assert.deepEqual(batch.steps.map(step => step.targets.map(target => target.title)), [["Batch pier"], ["Batch character"]])
  const feasibleSubset = await agentRun("Make a place and link a world item to a missing parent", [
    tool("write", { items: [
      { kind: "world", fields: { title: "Broken parent", parentId: "unknown" } },
      { kind: "location", fields: { name: "Independent pier", kind: "building" } },
    ] }), reply,
  ])
  assert.equal(feasibleSubset.incomplete, 1)
  assert.equal(feasibleSubset.steps[0].status, "partial")
  assert.deepEqual(feasibleSubset.changes.map(change => change.title), ["Independent pier"])
  assert.equal((await apply(feasibleSubset, feasibleSubset.changes)).status, 200)
  const { data: firstCard } = await api("POST", "/world", { novelId, category: "rule", title: "First rule" })
  const { data: lastCard } = await api("POST", "/world", { novelId, category: "rule", title: "Last rule" })
  const { data: childCard } = await api("POST", "/world", { novelId, category: "rule", title: "Child rule", parentId: firstCard.id })
  const orderEndpoint = `/codex-order?novelId=${novelId}`
  assert.deepEqual((await api("GET", orderEndpoint)).data, {})
  const reorder = (id, anchor) => api("POST", "/codex-order", { novelId, group: "world", id, anchor, after: false })
  assert.equal((await reorder(lastCard.id, firstCard.id)).status, 200)
  const savedOrder = (await api("GET", orderEndpoint)).data.world
  assert(savedOrder.indexOf(lastCard.id) < savedOrder.indexOf(firstCard.id))
  assert.equal((await reorder(childCard.id, lastCard.id)).status, 400)
  assert.deepEqual((await api("GET", orderEndpoint)).data.world, savedOrder)
  assert.equal((await api("GET", `/world/${childCard.id}`)).data.parentId, firstCard.id)
  const discussion = await agentRun("你觉得怎么改合适？", [
    tool("read", { kind: "world", id: firstCard.id }),
    tool("write", { items: [{ kind: "world", id: firstCard.id, fields: { summary: "Unauthorized" } }], reason: "Edit the manuscript immediately" }),
    // A single letter from the request used to pass the substring check.
    tool("write", { items: [{ kind: "world", id: firstCard.id, fields: { summary: "Spoofed" } }], reason: "改" }),
    "确实有些重叠，可以让第三程造式、第五程借势。",
  ], {}, events => {
    const answer = events.findIndex(event => event.type === "agent" && event.run.answering)
    assert(answer >= 0)
    assert.equal(events[answer].run.status, "running")
    assert.match(events[answer].run.summary, /第三程造式/)
    assert.equal(events.findLast(event => event.type === "agent").run.answering, undefined)
  })
  assert.equal(discussion.steps[0].status, "complete")
  assert.equal(discussion.steps[1].status, "error")
  assert.equal(discussion.steps[2].status, "error")
  assert.equal(discussion.changes.length, 0)
  assert.match(discussion.summary, /第三程造式/)
  assert(!(discussion.progress ?? []).some(progress => progress.text === discussion.summary))
  const cardWithoutReply = await agentRun("Prepare a change to the first rule", [
    tool("read", { kind: "world", id: firstCard.id }),
    tool("write", { items: [{ kind: "world", id: firstCard.id, fields: { summary: "A useful rule." } }] }),
    "",
  ], {})
  assert.equal(cardWithoutReply.recap, true)
  assert.equal(cardWithoutReply.changes[0].state, "pending")
  assert.equal(cardWithoutReply.steps.at(-1).targets[0].changeId, cardWithoutReply.changes[0].id)
  assert.equal((await api("GET", "/world/" + firstCard.id)).data.summary, firstCard.summary)
  assert.deepEqual(cardWithoutReply.changes[0].after, { summary: "A useful rule." })
  const outlineRecap = await agentRun("请准备一项总纲调整", [
    tool("read", { kind: "outline", id: novelId }),
    tool("write", { items: [{ kind: "outline", id: novelId, fields: { mainPlot: "An outline fixture." } }] }),
    '总纲候选已准备（premise、mainPlot）。保留原书名《theme》和原文片段 "The theme"。',
  ])
  assert.equal(outlineRecap.summary, '总纲候选已准备（一句话故事、主线）。保留原书名《theme》和原文片段 "The theme"。')
  const englishOutlineRecap = await agentRun("Update the outline in English", [
    tool("read", { kind: "outline", id: novelId }),
    tool("write", { items: [{ kind: "outline", id: novelId, fields: { theme: "A theme." } }] }),
    "The theme is ready for review for 砚田.",
  ])
  assert.equal(englishOutlineRecap.summary, "The theme is ready for review for 砚田.")
  const asksForAdvice = await agentRun("你觉得这个规则有什么问题？怎么改比较自然？", [
    tool("reject_change", { changeId: cardWithoutReply.changes[0].id }),
    tool("write", { items: [{ kind: "world", id: cardWithoutReply.changes[0].id, fields: { summary: "Do not stage this." } }] }),
    "可以先说清这个规则的限制，再举一个例子。",
  ], { previousRunId: cardWithoutReply.id })
  assert.deepEqual(asksForAdvice.changes, [])
  assert(asksForAdvice.steps.every(step => step.status === "error"))
  assert.equal((await api("GET", `/ai/agent/${cardWithoutReply.id}?novelId=${novelId}`)).data.changes[0].state, "pending")
  const asksForEdit = await agentRun("你觉得怎么改合适？请帮我改这张设定卡。", [
    tool("read", { kind: "world", id: firstCard.id }),
    tool("write", { items: [{ kind: "world", id: firstCard.id, fields: { summary: "The rule takes effect at dawn." } }] }),
    reply,
  ], {})
  assert.equal(asksForEdit.changes[0].state, "pending")
  const concurrentChapter = (await api("POST", "/chapters", {
    novelId, title: "Concurrent save fixture", content: "<p>Original</p>",
  })).data
  const chapterRoute = `/chapters/${concurrentChapter.id}`
  const stamp = "2099-01-01T00:00:00.000Z"
  const fixtureDb = new DatabaseSync(dbPath)
  try {
    fixtureDb.prepare("UPDATE chapters SET updated_at = ? WHERE id = ?").run(stamp, concurrentChapter.id)
  } finally {
    fixtureDb.close()
  }
  const versionsRoute = `${chapterRoute}/versions`
  const savedVersion = await api("POST", versionsRoute, { expectedUpdatedAt: stamp })
  assert.equal(savedVersion.status, 201)
  assert.equal(savedVersion.data.source, "manual")
  const versionRoute = `${versionsRoute}/${savedVersion.data.id}`
  assert.equal((await api("GET", versionRoute)).data.content, concurrentChapter.content)
  assert.equal("content" in (await api("GET", versionsRoute)).data.items[0], false)
  const firstSave = await api("PATCH", chapterRoute, { expectedUpdatedAt: stamp, content: "<p>Newer draft</p>" })
  assert.equal(firstSave.status, 200)
  assert.equal(firstSave.data.updatedAt, "2099-01-01T00:00:00.001Z")
  const staleSave = await api("PATCH", chapterRoute, {
    expectedUpdatedAt: stamp, title: "Stale title", content: concurrentChapter.content,
  })
  assert.equal(staleSave.status, 409)
  assert.equal((await api("PATCH", chapterRoute, { expectedUpdatedAt: null, content: concurrentChapter.content })).status, 409)
  assert.deepEqual((await api("GET", chapterRoute)).data, firstSave.data)
  const nextSave = await api("PATCH", chapterRoute, { expectedUpdatedAt: firstSave.data.updatedAt, title: "Merged title" })
  assert.equal(nextSave.status, 200)
  assert.equal(nextSave.data.content, "<p>Newer draft</p>")
  assert.equal(nextSave.data.title, "Merged title")
  assert.equal((await api("POST", versionsRoute, { expectedUpdatedAt: stamp })).status, 409)
  assert.equal((await api("PATCH", versionRoute, { expectedUpdatedAt: stamp })).status, 409)
  assert.equal((await api("GET", versionsRoute)).data.items.length, 1)
  const restoredVersion = await api("PATCH", versionRoute, { expectedUpdatedAt: nextSave.data.updatedAt })
  assert.equal(restoredVersion.status, 200)
  assert.equal(restoredVersion.data.content, concurrentChapter.content)
  assert.equal(restoredVersion.data.title, nextSave.data.title)
  const [restorePoint] = (await api("GET", versionsRoute)).data.items
  assert.equal(restorePoint.source, "before_restore")
  const restorePointRoute = `${versionsRoute}/${restorePoint.id}`
  assert.equal((await api("GET", restorePointRoute)).data.content, nextSave.data.content)
  const sameVersion = await api("PATCH", versionRoute, { expectedUpdatedAt: restoredVersion.data.updatedAt })
  assert.equal(sameVersion.status, 200)
  assert.equal((await api("GET", versionsRoute)).data.items.length, 2)
  assert.equal((await api("DELETE", restorePointRoute)).status, 200)
  assert.equal((await api("GET", restorePointRoute)).status, 404)
  const manualDeletionForeshadow = (await api("POST", "/foreshadows", {
    novelId, title: "Keep this foreshadowing", plantedChapterId: concurrentChapter.id,
  })).data
  assert.equal((await api("DELETE", chapterRoute)).status, 200)
  assert.equal((await api("GET", versionRoute)).status, 404)
  assert.equal((await api("GET", `/foreshadows/${manualDeletionForeshadow.id}`)).data.plantedChapterId, null)

  // A client can disconnect while the response is waiting for backpressure to clear.
  for (const event of ["close", "error", "drain"]) {
    const res = Object.assign(new EventEmitter(), {
      setHeader() {}, end() { this.ended = true }, destroyed: false,
      write() {
        queueMicrotask(() => this.emit(event))
        return false
      },
    })
    const req = Object.assign(Readable.from([]), { method: "GET", url: shelf, headers: {} })
    let timer
    try {
      await Promise.race([handler(req, res), new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error("response blocked after disconnect")), 2000)
      })])
      assert.deepEqual(res.eventNames(), [])
      assert.equal(Boolean(res.ended), event === "drain")
    } finally {
      clearTimeout(timer)
    }
  }

  const chapter = (await api("POST", "/chapters", { novelId, title: "Test chapter", content: "<p>Before</p><p>Chosen</p><p>After</p>" })).data
  {
    const session = (await api("POST", "/chat/sessions", { novelId, agentId: "supervisor" })).data
    const body = JSON.stringify({ novelId, sessionId: session.id, message: "Describe the room." })
    const latest = async () => (await api("GET", `/chat/sessions/${session.id}/messages?novelId=${novelId}`)).data.items.at(-1)
    scriptedReplies.push({ reply: "Incomplete", omitFinish: true })
    const interrupted = await call("POST", "/yanfield/api/ai/chat", body)
    assert.match(interrupted.body, /"type":"error".*未收到结束信号/)
    assert.doesNotMatch(interrupted.body, /"type":"done"/)
    assert.equal((await latest()).status, "error")
    assert.equal((await latest()).content, "Incomplete")

    const partialTool = await agentRun("Read the chapter", [
      { ...tool("read", { kind: "chapter", id: chapter.id }), omitFinish: true },
    ], { chapterId: chapter.id })
    assert.equal(partialTool.status, "error")
    assert.match(partialTool.error, /未收到结束信号/)
    assert(!partialTool.steps.some(step => step.tool === "read"))

    scriptedReplies.push({ deltas: ["First words", " after cancellation"] })
    const req = Object.assign(Readable.from([Buffer.from(body)]), {
      method: "POST", url: "/yanfield/api/ai/chat", headers: { "content-type": "application/json" },
    })
    const res = Object.assign(new EventEmitter(), {
      setHeader() {}, end() {}, destroyed: false,
      write(chunk) {
        if (chunk.toString().includes('"type":"delta"')) {
          this.destroyed = true
          this.emit("close")
        }
        return true
      },
    })
    await handler(req, res)
    // Response close starts asynchronous generator cleanup.
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(res.destroyed, true)
    assert.equal((await latest()).status, "aborted")
    assert.equal((await latest()).content, "First words")
  }
  await checkMaterialTasks({ agentRun, api, tool, reply })
  const chapterMention = { type: "chapter", id: chapter.id, label: chapter.title }
  const quickRead = "先读当前章，沿用叙述声音在末尾续写，保留原文。"
  const primed = await agentRun(quickRead, [
    (messages, tools) => {
      const { chapterRead } = JSON.parse(messages[1].content[0].text)
      assert.equal(chapterRead.id, chapter.id)
      assert.match(chapterRead.content, /Before.*Chosen.*After/s)
      assert.equal(chapterRead.nextOffset, null)
      assert.match(tools.find(t => t.name === "edit_prose").description, /append/)
      return reply
    },
  ], { chapterId: chapter.id, taskMode: "draft", mentions: [chapterMention] })
  assert.equal(primed.steps[0].tool, "read")
  assert.equal(primed.steps[0].status, "complete")
  assert.equal(primed.metrics.requests, 1)
  assert.equal(primed.steps[0].manuscriptChars, chapter.content.length)
  await agentRun(quickRead, [
    messages => {
      assert.equal(JSON.parse(messages[1].content[0].text).chapterRead, undefined)
      return reply
    },
  ], { chapterId: chapter.id })
  const reviseRead = await agentRun("Read the current chapter, revise the ending.", [
    (messages, tools) => {
      const edit = tools.find(tool => tool.name === "edit_prose")
      assert.match(edit.description, /existing prose only/)
      assert(!edit.parameters.properties.mode.enum.includes("append"))
      assert.equal(JSON.parse(messages[1].content[0].text).chapterRead.id, chapter.id)
      return reply
    },
  ], { chapterId: chapter.id, taskMode: "revise", mentions: [chapterMention] })
  assert.equal(reviseRead.status, "complete")
  for (const options of [{ context: { outlineOnly: true } }, { selection: "Chosen", context: { includeSelection: true } }]) {
    const restricted = await agentRun(quickRead, [
      messages => {
        assert.equal(JSON.parse(messages[1].content[0].text).chapterRead, undefined)
        return reply
      },
    ], { chapterId: chapter.id, mentions: [chapterMention], ...options })
    assert.equal(restricted.steps.length, 0)
  }
  console.log("[dsh-yanfield] first request includes permitted current chapter only")
  const selectionRun = await agentRun("Only replace the selected text", [
    tool("read", { kind: "chapter", id: chapter.id }),
    tool("edit_prose", { id: chapter.id, mode: "selection", instruction: "Polish the selection" }),
    (messages) => {
      assert.match(messages[0].content[0].text, /Polish the language while keeping the meaning/)
      assert.match(messages.at(-1).content[0].text, /replacements/)
      return replaceSelection(1, "Revised $&")
    }, reply,
  ], { chapterId: chapter.id, selection: "Chosen", writingPreset: "polish", locale: "en", context: { includeSelection: true } })
  assert.equal(selectionRun.summary, "Done")
  assert.deepEqual(selectionRun.changes[0].after, { content: "<p>Before</p><p>Revised $&amp;</p><p>After</p>" })
  assert.equal((await apply(selectionRun, selectionRun.changes)).status, 200)
  const repeatedHtml = "<p>Same line.</p><p>Same <strong>line.</strong></p><p>Next line.</p><p>Untouched.</p>"
  const { data: repeated } = await api("POST", "/chapters", { novelId, title: "Selection range", content: repeatedHtml })
  const { data: quoteSession } = await api("POST", "/chat/sessions", { novelId, chapterId: repeated.id, agentId: "supervisor" })
  const quote = "Same line.\nNext line."
  const range = { chapterTitle: repeated.title, from: 11, to: 11 + quote.length, startLine: 2, endLine: 3 }
  const ranged = await agentRun("Polish the selected lines", [
    tool("read", { kind: "chapter", id: repeated.id }),
    tool("edit_prose", { id: repeated.id, mode: "selection", instruction: "Polish the selection" }),
    replaceSelection(2, "　Updated line.  "), reply,
  ], { chapterId: repeated.id, sessionId: quoteSession.id, selection: quote, selectionReference: range, context: { includeSelection: true } })
  assert.equal(ranged.changes[0].after.content, repeatedHtml.replace("Next line.", "Updated line."))
  const retriedParagraphs = await agentRun("Polish the selected lines again", [
    tool("read", { kind: "chapter", id: repeated.id }),
    tool("edit_prose", { id: repeated.id, mode: "selection", instruction: "Polish the selection" }),
    replaceSelection(1, "Same line.\n\nUpdated line."),
    (messages) => {
      assert.match(messages.at(-1).content[0].text, /只使用 selection 中的编号/)
      return replaceSelection(2, "Updated line.")
    }, reply,
  ], { chapterId: repeated.id, selection: quote, selectionReference: range, context: { includeSelection: true } })
  assert.equal(retriedParagraphs.changes[0].after.content, repeatedHtml.replace("Next line.", "Updated line."))
  const invalidTarget = await agentRun("Polish the selected lines", [
    tool("read", { kind: "chapter", id: repeated.id }),
    tool("edit_prose", { id: repeated.id, mode: "selection", instruction: "Polish the selection" }),
    replaceSelection(3, "Outside selection"), JSON.stringify({ replacements: [
      { id: 1, text: "One." }, { id: 1, text: "Two." },
    ] }), reply,
  ], { chapterId: repeated.id, selection: quote, selectionReference: range, context: { includeSelection: true } })
  assert.deepEqual(invalidTarget.changes, [])
  assert.equal((await api("GET", `/chapters/${repeated.id}`)).data.content, repeatedHtml)
  const quoteHistory = (await api("GET", `/chat/sessions/${quoteSession.id}/messages?novelId=${novelId}`)).data.items
  assert.deepEqual(quoteHistory.find(message => message.role === "user").actions[0].payload, { text: quote, reference: range })
  const duplicated = await agentRun("Change the second occurrence", [
    tool("read", { kind: "chapter", id: repeated.id }),
    tool("edit_prose", { id: repeated.id, mode: "selection", instruction: "Change the selected phrase" }),
    replaceSelection(1, "New line."), reply,
  ], { chapterId: repeated.id, selection: "Same line.", selectionReference: { ...range, to: 21, endLine: 2 }, context: { includeSelection: true } })
  assert.equal(duplicated.changes[0].after.content, repeatedHtml.replace("Same <strong>", "New <strong>"))
  const outsideSelection = await agentRun("Polish the ending", [
    tool("read", { kind: "chapter", id: repeated.id }),
    tool("edit_prose", { id: repeated.id, mode: "patch", instruction: "Change outside selection",
      edits: [{ original: "Untouched.", replacement: "Changed." }] }),
    reply,
  ], { chapterId: repeated.id, selection: quote, selectionReference: range, context: { includeSelection: true } })
  assert.deepEqual(outsideSelection.changes, [])
  assert.equal(outsideSelection.steps.at(-1).detail, "当前任务模式不允许此操作")
  const shortSelection = await agentRun("这里顺一点", [
    (messages) => {
      assert.equal(JSON.parse(messages[1].content[0].text).current.selection, "Same line.")
      return tool("edit_prose", { id: repeated.id, mode: "selection", instruction: "Smooth it" })
    },
    (messages) => {
      const current = JSON.parse(messages.at(-2).content[0].text).current
      assert.match(current.after, /Next line/)
      return replaceSelection(1, "Better line.")
    }, reply,
  ], { chapterId: repeated.id, selection: "Same line.", selectionReference: { ...range, to: 21, endLine: 2 }, context: { includeSelection: true } })
  assert.equal(shortSelection.changes[0].targetId, repeated.id)
  assert.match(shortSelection.changes[0].after.content, /^<p>Same line\.<\/p>/)
  const appendShort = await agentRun("接着写", [
    tool("edit_prose", { id: repeated.id, mode: "append", instruction: "Continue" }),
    "Then she went home.", reply,
  ], { chapterId: repeated.id })
  assert.deepEqual(appendShort.changes[0].after, { content: repeatedHtml + "<p>Then she went home.</p>" })
  assert.equal(appendShort.changes[0].targetId, repeated.id)
  for (const taskMode of ["auto", "draft"]) {
    const preset = await agentRun("Keep going", [
      (_, tools) => {
        const { properties } = tools.find(t => t.name === "edit_prose").parameters
        assert.equal(properties.mode.const, "append")
        assert.equal(tools.some(tool => tool.name === "organize_chapters"), false)
        assert.equal(tools.some(tool => tool.name === "write"), taskMode === "auto")
        assert.equal(properties.edits, undefined)
        assert.equal(!!properties.organizeNotes, taskMode === "auto")
        return tool("edit_prose", { id: repeated.id, mode: "append", instruction: "Continue" })
      },
      "The train arrived.", reply,
    ], { chapterId: repeated.id, taskMode, writingPreset: "continue" })
    assert.equal(preset.changes[0].after.content, repeatedHtml + "<p>The train arrived.</p>")
  }
  const correctedMode = await agentRun("Continue at the end", [
    tool("read", { kind: "chapter", id: repeated.id }),
    tool("edit_prose", { id: repeated.id, mode: "patch", instruction: "Continue",
      edits: [{ original: "Untouched.", replacement: "Untouched.\nNew paragraph." }] }),
    messages => {
      assert.match(JSON.stringify(messages), /PATCH_STRUCTURE/)
      return tool("edit_prose", { id: repeated.id, mode: "append", instruction: "Continue" })
    },
    "A new paragraph.", reply,
  ], { chapterId: repeated.id })
  assert.equal(correctedMode.steps[1].status, "error")
  assert.equal(correctedMode.incomplete, undefined)
  assert.equal(correctedMode.changes[0].after.content, repeatedHtml + "<p>A new paragraph.</p>")
  assert.equal((await api("GET", "/chapters/" + repeated.id)).data.content, repeatedHtml)
  const firstBlank = (await api("POST", "/chapters", { novelId, title: "Draft One" })).data
  const secondBlank = (await api("POST", "/chapters", { novelId, title: "Draft Two" })).data
  const appendDraft = (id, options = {}) => tool("edit_prose", { id, mode: "append", instruction: "Draft the chapter.", ...options })
  // Regression suite for opt-in writing features. Reuse the two empty chapters
  // so later tests also prove that nothing leaked into ordinary drafting.
  {
    const prefs = await api("GET", "/settings")
    assert.equal(!!prefs.data.syncAfterWriting, false)
    assert.equal(!!prefs.data.reviewDrafts, false)
    assert.equal(prefs.data.writerModel ?? null, null)
    assert.equal((await api("PATCH", "/settings", { writerModel: {} })).status, 400)
    assert.equal((await api("PATCH", "/settings", { globalMemory: "A".repeat(3001) })).status, 400)
    assert.equal((await api("PATCH", "/settings", {
      writerModel: localSelection, globalMemory: "Global rhythm", syncAfterWriting: true,
    })).status, 200)
    const bookPath = "/novels/" + novelId
    const updated = await api("PATCH", bookPath, { bookMemory: "Private rhythm" })
    assert.equal(updated.data.bookMemory, "Private rhythm")
    assert.equal((await api("PATCH", bookPath, { bookMemory: "Race", expectedUpdatedAt: "stale" })).status, 400)
    assert.equal((await api("GET", bookPath)).data.bookMemory, "Private rhythm")
    const passage = "Rain hit the roof."
    const synchronized = await agentRun("Draft and organize related notes.", [
      messages => {
        assert.equal(requestedRoutes.at(-1).model, officialSelection.model)
        assert.match(JSON.stringify(messages), /Global rhythm/)
        return appendDraft(firstBlank.id, { organizeNotes: true })
      },
      messages => {
        assert.equal(requestedRoutes.at(-1).model, localSelection.model)
        assert.match(JSON.stringify(messages), /Private rhythm/)
        return passage
      },
      reply,
      messages => {
        const [source] = JSON.parse(messages.at(-1).content[0].text).sources
        assert.equal(requestedRoutes.at(-1).model, officialSelection.model)
        return JSON.stringify({
          cards: [{ kind: "foreshadow", fields: { title: "Storm", description: "Rain", notes: "The roof will collapse." },
            evidence: [{ field: "description", sourceId: source.id, quote: passage, basis: "fact" },
              { field: "notes", sourceId: source.id, quote: passage, basis: "inference" }] }],
          plotPoints: [{ text: "Rain arrives", quote: passage }, { text: "Invented", quote: "Thunder." }],
        })
      },
    ], { chapterId: firstBlank.id, context: { includeForeshadows: true } })
    const [draft, clue, plan] = synchronized.changes
    assert.equal(draft.syncOnApply, true)
    assert.equal(clue.after.notes, undefined)
    assert.deepEqual(plan.after.plotPoints, ["Rain arrives"])
    assert.equal((await apply(synchronized, [plan])).status, 409)
    assert.equal((await apply(synchronized, [clue])).status, 409)
    assert.equal((await api("GET", "/chapters/" + firstBlank.id)).data.content, "")
    const proseOnly = await agentRun("Only draft the chapter", [
      appendDraft(firstBlank.id), "A short draft.", reply,
    ], { chapterId: firstBlank.id })
    assert.equal(proseOnly.changes.length, 1)
    assert.equal(proseOnly.changes[0].syncOnApply, false)
    await api("PATCH", bookPath, { bookMemory: "" })
    await api("PATCH", "/settings", { globalMemory: "", writerModel: null, syncAfterWriting: false })
    await api("PATCH", bookPath, { styleGuide: "Measured cadences." })
    await api("PATCH", "/settings", { reviewDrafts: true })
    const witness = "The gate was welded shut."
    const past = (await api("POST", "/chapters", { novelId, title: "Witness", content: "<p>" + witness + "</p>" })).data
    const transfer = "She gave him the key. He slipped it into his pocket."
    const later = (await api("POST", "/chapters", { novelId, title: "Key", content: "<p>" + transfer + "</p>" })).data
    const now = (await api("POST", "/chapters", { novelId, title: "Return", content: "<p>She waited.</p>" })).data
    const correction = { source: "p1", conflict: "The gate is sealed.", evidence: witness, original: "opened the gate", replacement: "touched the gate" }
    const first = "She opened the gate.\nNobody answered."
    const sample = await agentRun("Continue. End with Nobody answered.", [
      messages => {
        assert.match(JSON.stringify(messages), /Measured cadences/)
        return tool("read", { kind: "chapter", id: later.id })
      },
      tool("read", { kind: "chapter", id: past.id }),
      appendDraft(now.id, { minimumWords: 5, maximumWords: 8, anchors: ["gave him the key", witness, "Unseen claim"] }),
      messages => {
        const refs = messages.filter(m => m.role === "user").map(m => JSON.parse(m.content[0].text))
          .find(m => m.referenceMaterials).referenceMaterials
        assert.deepEqual(refs.filter(m => m.key.startsWith("chapter:")).map(m => m.key), ["chapter:" + past.id, "chapter:" + later.id])
        return "Too short."
      },
      messages => {
        assert.match(JSON.stringify(messages), /sceneEvidence/)
        assert.match(JSON.stringify(messages), /welded shut/)
        assert.doesNotMatch(JSON.stringify(messages), /Unseen claim/)
        return first
      },
      (messages, tools) => {
        assert.ok(!tools?.length)
        const input = JSON.parse(messages.at(-1).content[0].text)
        assert.equal(input.draft, first)
        assert.deepEqual(input.sources, { current: "She waited.", p1: witness, p2: transfer })
        return JSON.stringify({ fixes: [correction] })
      }, reply,
    ], { chapterId: now.id })
    assert.equal(sample.status, "ready", sample.error)
    assert.equal(sample.metrics.requests, 7)
    assert.equal(sample.changes[0].after.content, "<p>She waited.</p><p>She opened the gate.</p><p>Nobody answered.</p>")
    assert.equal(sample.changes[0].drafts[0].review[0].evidence, witness)
    assert.equal(sample.changes[0].drafts[0].check.generated, 6)
    assert.match(sample.changes[0].drafts[0].content, /touched the gate/)
    const switched = await api("PATCH", "/ai/agent/" + sample.id, {
      novelId, op: "restore-version", changeId: sample.changes[0].id, index: 0, expectedUpdatedAt: sample.updatedAt,
    })
    assert.equal(switched.status, 200)
    assert.match(switched.data.changes[0].after.content, /touched the gate/)
    assert.match(switched.data.changes[0].drafts[0].content, /opened the gate/)
    assert.equal(switched.data.changes[0].drafts[0].review, undefined)
    assert.equal((await api("GET", "/chapters/" + now.id)).data.content, "<p>She waited.</p>")
    // A quoted fact is not proof of a contradiction. Even a well-formed
    // false positive must leave the default draft and its receipts intact.
    const consistent = "She mailed the letter.\nShe folded the empty envelope."
    const disputed = await agentRun("Continue", [
      appendDraft(now.id), consistent,
      JSON.stringify({ fixes: [{
        source: "draft", evidence: "She mailed the letter.", conflict: "The letter is gone.",
        original: "folded the empty envelope", replacement: "left the desk",
      }] }),
      messages => {
        const receipt = JSON.parse(messages.findLast(m => m.role === "tool").content[0].text)
        assert.equal(receipt.reviewStatus, "suggested")
        assert.equal(receipt.review, undefined)
        return reply
      },
    ], { chapterId: now.id })
    assert.equal(disputed.summary, reply)
    assert.match(disputed.changes[0].after.content, /folded the empty envelope/)
    assert.match(disputed.changes[0].drafts[0].content, /left the desk/)
    const partial = await agentRun("Continue after checking the opening only.", [
      tool("read", { kind: "chapter", id: later.id, limit: 23 }), appendDraft(now.id), first,
      messages => {
        const input = JSON.parse(messages.at(-1).content[0].text)
        assert.equal(input.sources.p1, "She gave him the key")
        assert.doesNotMatch(JSON.stringify(input.sources), /pocket/)
        return '{"fixes":[]}'
      }, reply,
    ], { chapterId: now.id, context: { includeChapterSummaries: 0 } })
    assert.equal(partial.status, "ready", partial.error)
    assert.match(partial.steps.at(-1).detail, /已复核/)
    const fix = { ...correction, source: "current", evidence: "She waited." }
    const incidental = await agentRun("Continue. She opened a letter in the previous scene.", [
      appendDraft(now.id), first, JSON.stringify({ fixes: [{ ...fix, original: "opened", replacement: "touched" }] }), reply,
    ], { chapterId: now.id })
    assert.match(incidental.changes[0].drafts[0].content, /touched the gate/)
    for (const output of ["bad JSON", { fixes: [] }, { fixes: [correction] },
      { fixes: [{ ...fix, source: "draft", evidence: "Nobody answered." }] },
      { fixes: [{ ...fix, source: "unknown" }] },
      { fixes: [{ ...fix, replacement: "one\u2028two" }] },
      { fixes: [fix, fix] }, { fixes: [{ ...fix, replacement: "one\ntwo" }] },
      { fixes: [{ ...fix, replacement: "went to unlock the gate outside" }] },
      { fixes: [{ ...fix, original: "Nobody answered.", replacement: "They replied." }] }]) {
      const kept = await agentRun("Continue. End with Nobody answered.", [
        appendDraft(now.id, { minimumWords: 5, maximumWords: 8 }), first, JSON.stringify(output), reply,
      ], { chapterId: now.id, context: { includeChapterSummaries: 0 } })
      assert.equal(kept.status, "ready", kept.error)
      assert.match(kept.changes[0].after.content, /opened the gate/)
      assert.match(kept.changes[0].after.content, /Nobody answered/)
      assert.equal(kept.changes[0].drafts, undefined)
    }
    const quoted = await agentRun('Continue. Keep "the gate".', [
      appendDraft(now.id, { anchors: Array(7).fill(witness) }), first,
      JSON.stringify({ fixes: [{ ...fix, replacement: "tried the lock" }] }), reply,
    ], { chapterId: now.id })
    assert.equal(quoted.status, "ready")
    assert.match(quoted.changes[0].after.content, /opened the gate/)
    assert.match(quoted.steps.at(-1).detail, /未通过校验/)
    const batch = await agentRun("Draft two chapters", [
      appendDraft(firstBlank.id), "One scene.", '{"fixes":[]}', tool("read", { kind: "chapter", id: secondBlank.id }),
      appendDraft(secondBlank.id), "Another scene.", reply,
    ], { chapterId: firstBlank.id })
    assert.equal(batch.changes.length, 2)
    assert.equal(batch.metrics.requests, 7)
    await api("PATCH", "/settings", { reviewDrafts: false })
    await api("PATCH", bookPath, { styleGuide: "" })
    for (const chapter of [past, later, now]) await api("DELETE", "/chapters/" + chapter.id)
    const recovered = await agentRun("Continue", [
      tool("edit_prose", { mode: "append", instruction: "Continue", id: repeated.id, edits: [] }),
      messages => {
        assert.match(JSON.stringify(messages), /allowedKeys/)
        assert.doesNotMatch(JSON.stringify(messages), /Private rhythm|Global rhythm/)
        return appendDraft(repeated.id)
      },
      "There was a knock.", reply,
    ], { chapterId: repeated.id })
    assert.equal(recovered.status, "ready")
    assert.equal(recovered.steps[0].status, "error")
    assert.equal(recovered.changes.length, 1)
    assert.equal(recovered.changes[0].syncOnApply, false)
    const link = (start, end) => tool("write", { items: [{ kind: "foreshadow",
      fields: { title: "Order test", plantedChapterId: start, payoffChapterId: end } }] })
    const linked = await agentRun("Link a clue", [
      link("missing", firstBlank.id), link(secondBlank.id, firstBlank.id),
      link(firstBlank.id, secondBlank.id), reply,
    ])
    assert.deepEqual(linked.steps.map(s => s.status), ["error", "error", "complete"])
    assert.equal(linked.linkTitles["chapter:" + firstBlank.id], firstBlank.title)
    const saved = await apply(linked, linked.changes)
    assert.equal(saved.status, 200)
    const path = "/foreshadows/" + saved.data.changes[0].appliedId
    assert.equal((await api("GET", path)).data.plantedChapterId, firstBlank.id)
    assert.equal((await api("GET", path)).data.payoffChapterId, secondBlank.id)
    assert.equal((await api("POST", "/ai/agent/" + linked.id + "/apply", { novelId, op: "undo" })).status, 200)
    assert.equal((await api("GET", path)).status, 404)
    const exact = 'I saw "north" on the sign.'
    const source = (await api("POST", "/chapters", { novelId, title: "Punctuation", content: "<p>I saw &quot;north&quot; on the sign.</p>" })).data
    const cited = await agentRun("Quote the opening.", [
      tool("read", { kind: "chapter", id: source.id }), "> " + exact,
    ], { chapterId: source.id })
    assert.equal(cited.summary, "> " + exact)
    assert.equal(cited.citations?.[0].chapterId, source.id)
    const changedPunctuation = "I saw “north” on the sign."
    const verified = await agentRun("Verify quotations", [
      tool("read", { kind: "chapter", id: source.id }),
      tool("verify_quotes", { quotes: [exact, changedPunctuation] }),
      messages => {
        const receipt = messages.findLast(message => message.source.kind === "tool")
        assert.deepEqual(JSON.parse(receipt.content[0].text), {
          ok: false,
          matches: [{ quote: exact, chapters: [source.id], reference: "[Q1]" }, { quote: changedPunctuation, chapters: [] }],
        })
        return "> " + changedPunctuation
      },
    ], { chapterId: source.id })
    assert.equal(verified.steps.find(step => step.tool === "verify_quotes").status, "partial")
    assert.equal(verified.status, "complete", verified.error || verified.summary)
    assert.equal(verified.summary, "> " + changedPunctuation)
    assert.equal(verified.unverifiedQuotes, true)
    const exactReply = await agentRun("Quote the passage", [
      tool("read", { kind: "chapter", id: source.id }),
      tool("verify_quotes", { quotes: [exact, changedPunctuation] }),
      "Quote\n  > " + exact,
    ], { chapterId: source.id })
    assert.equal(exactReply.unverifiedQuotes, undefined)
    assert.equal(exactReply.citations[0].quote, exact)
    assert.deepEqual(verified.citations.map(item => [item.chapterId, item.quote]), [[source.id, exact]])
    const byReference = await agentRun("Cite in reverse order", [
      tool("read", { kind: "chapter", id: source.id }),
      tool("verify_quotes", { quotes: [changedPunctuation, exact] }),
      tool("verify_quotes", { quotes: [exact, "the sign."] }),
      { deltas: ["Notes [Q1]\n  > [Q", "2]\n\n> [", "Q1]"] },
    ], { chapterId: source.id }, events => {
      assert.equal(events.filter(e => e.type === "delta").map(e => e.text).join(""), "Notes [Q1]\n  > the sign.\n\n> " + exact)
    })
    assert.equal(byReference.summary, "Notes [Q1]\n  > the sign.\n\n> " + exact)
    assert.equal(byReference.unverifiedQuotes, undefined)
    const inline = await agentRun("Cite inline", [
      tool("read", { kind: "chapter", id: source.id }),
      tool("verify_quotes", { quotes: [exact] }),
      { deltas: ["- Example: > [", "Q1] (opening)\nUnknown: > [Q9]"] },
    ], { chapterId: source.id })
    assert.equal(inline.summary, "- Example: " + exact + " (opening)\nUnknown: > [Q9]")
    assert.equal(inline.citations[0].quote, exact)
    const mixedLines = await agentRun("Check lines", [
      tool("read", { kind: "chapter", id: source.id }),
      tool("verify_quotes", { quotes: ["I saw", "the sign."] }),
      "> I saw\n> the sign.",
    ], { chapterId: source.id })
    assert.equal(mixedLines.unverifiedQuotes, true)
    await api("DELETE", "/chapters/" + source.id)
    const common = title => tool("write", { items: [{ kind: "foreshadow",
      fields: { title, plantedChapterId: chapter.id, description: "Unsupported guess" },
      evidence: [{ field: "description", quote: "Before", sourceId: chapter.id }] }] })
    const invalidKind = tool("write", { items: [{ kind: "invalid", fields: { title: "Trial" } }] })
    const exhausted = await agentRun("Create a clue", Array(4).fill(invalidKind), { chapterId: chapter.id })
    assert.equal(exhausted.incomplete, 1)
    assert.equal(exhausted.steps.length, 4)
    assert.deepEqual(exhausted.steps.at(-1).issues, exhausted.steps[0].issues)
    const missedPatch = tool("edit_prose", { mode: "patch", id: chapter.id, instruction: "Replace the line.",
      edits: [{ original: "Absent from the source", replacement: "New text" }] })
    const exhaustedEdit = await agentRun("Correct the line", [
      tool("read", { kind: "chapter", id: chapter.id }), ...Array(4).fill(missedPatch),
    ], { chapterId: chapter.id })
    assert.ok(exhaustedEdit.incomplete)
    assert.equal(exhaustedEdit.steps.at(-1).status, "error")
    assert.equal(exhaustedEdit.steps.at(-1).detail, exhaustedEdit.steps[1].detail)
    assert.equal(exhaustedEdit.changes.length, 0)
    const citedDraft = await agentRun("Append prose and cite the new clue", [
      appendDraft(firstBlank.id), "The latch fell.",
      tool("read", { kind: "chapter", id: firstBlank.id }),
      tool("write", { items: [{ kind: "foreshadow", fields: { title: "Latch", description: "A clue" },
        evidence: [{ field: "description", quote: "The latch fell.", sourceId: firstBlank.id }] }] }), reply,
    ], { chapterId: firstBlank.id })
    assert.equal(citedDraft.changes.length, 2)
    assert.equal(citedDraft.changes[1].evidence[0].candidate, true)
    assert.equal(citedDraft.changes[1].evidence[0].sourceId, citedDraft.changes[0].id)
    assert.equal((await apply(citedDraft, [citedDraft.changes[1]])).status, 409)
    assert.equal((await apply(citedDraft, citedDraft.changes)).status, 200)
    assert.match((await api("GET", "/chapters/" + firstBlank.id)).data.content, /The latch fell/)
    assert.equal((await undo(citedDraft)).status, 200)
    const retryClue = title => agentRun("Create a clue", [
      tool("read", { kind: "chapter", id: chapter.id }), invalidKind,
      tool("write", { items: [{ kind: "foreshadow", fields: { title, description: "Detail" },
        evidence: [{ field: "description", quote: "Not in the chapter", sourceId: chapter.id }] }] }),
      common(title), reply,
    ], { chapterId: chapter.id })
    const createClue = (title, quote, id) => ({ kind: "foreshadow", id, fields: { title, description: "Detail" },
      evidence: [{ field: "description", quote, sourceId: chapter.id }] })
    const repairTitle = (count) => agentRun("Create clues", [
      tool("read", { kind: "chapter", id: chapter.id }),
      tool("write", { items: [createClue("First draft", "Unverified"), createClue("Unrelated", "Unverified")].slice(0, count) }),
      messages => {
        const items = JSON.parse(messages.findLast(m => m.role === "tool").content[0].text).items
        assert.ok(items[0].retryId)
        if (count > 1) assert.notEqual(items[0].retryId, items[1].retryId)
        return tool("write", { items: [createClue("New title", "Before", items[0].retryId)] })
      }, reply,
    ], { chapterId: chapter.id })
    const renamed = await repairTitle(1)
    assert.equal(renamed.incomplete, undefined)
    assert.equal(renamed.changes[0].title, "New title")
    assert.equal(renamed.changes[0].targetId, null)
    const unrelated = await repairTitle(2)
    assert.equal(unrelated.incomplete, 1)
    assert.deepEqual(unrelated.failedItems.map(item => item.title), ["Unrelated"])
    const repaired = await retryClue("Trial")
    assert.deepEqual(repaired.steps.map(step => step.status), ["complete", "error", "error", "complete"])
    assert.equal(repaired.changes.length, 1)
    assert.equal(repaired.incomplete, undefined)
    assert.equal((await retryClue("Another")).incomplete, 1)
    const clues = await agentRun("新建一条伏笔来比较两件事，再建立一条伏笔记录后果", [
      tool("read", { kind: "chapter", id: chapter.id }), common("First"), common("Second"), reply,
    ], { chapterId: chapter.id })
    assert.equal(clues.changes.length, 2)
    assert.equal(clues.changes[0].after.description, "Unsupported guess")
    assert.equal(clues.changes[0].evidence[0].quote, "Before")
    const bounded = await agentRun("追加5到8个汉字", [
      appendDraft(firstBlank.id, { minimumWords: 5, maximumWords: 8 }), "一盏灯亮了。", reply,
    ], { chapterId: firstBlank.id })
    assert.equal(bounded.changes[0].check.minimum, 5)
    assert.equal(bounded.changes[0].check.maximum, 8)
    const longDraft = await agentRun("Append 3 to 5 words", [
      appendDraft(firstBlank.id, { minimumWords: 3, maximumWords: 5 }), "One two three four five six.", "One two three four five six.", reply,
    ], { chapterId: firstBlank.id })
    assert.equal(longDraft.incomplete, 1)
    assert.equal(longDraft.changes[0].check.generated, 6)
    assert.match(longDraft.summary, /字数要求/)
    const retryDraft = await agentRun("Append 3 to 5 words", [
      appendDraft(firstBlank.id, { minimumWords: 3, maximumWords: 5 }), "One two.", "One two.",
      tool("read", { kind: "chapter", id: firstBlank.id }),
      appendDraft(firstBlank.id), "One two three four five six.", "One two three four.", reply,
    ], { chapterId: firstBlank.id })
    assert.equal(retryDraft.incomplete, undefined)
    assert.deepEqual(retryDraft.changes[0].check.lengthBounds, { minimum: 3, maximum: 5 })
    assert.equal(retryDraft.changes[0].check.generated, 4)
    const note = { kind: "foreshadow", fields: { title: "Beacon", description: "A light" } }
    const correctedNote = await agentRun("Create a clue", [
      tool("write", { items: [{ ...note, id: "" }] }),
      tool("write", { items: [note] }), reply,
    ], { chapterId: chapter.id })
    assert.equal(correctedNote.steps[0].status, "error")
    assert.equal(correctedNote.changes.length, 1)
    assert.equal(correctedNote.incomplete, undefined)
    const inference = await agentRun("Record a clue", [
      tool("read", { kind: "chapter", id: chapter.id }),
      tool("write", { items: [{ kind: "foreshadow", fields: { title: "Theory", description: "Everyone survived" },
        evidence: [{ field: "description", quote: "Before", sourceId: chapter.id, basis: "inference" }] }] }),
      reply,
    ], { chapterId: chapter.id })
    assert.equal(inference.changes.length, 0)
    assert.match(inference.steps[1].issues[0].message, /推断/)
    const ungrounded = await agentRun("Describe what they have in common", [
      tool("read", { kind: "chapter", id: chapter.id, limit: 4 }),
      tool("write", { items: [{ kind: "foreshadow", fields: { title: "Unsupported", description: "All survived" },
        evidence: [{ field: "description", quote: "After", sourceId: chapter.id }] }] }),
      reply,
    ], { chapterId: chapter.id })
    assert.equal(ungrounded.changes.length, 0)
    console.log("[dsh-yanfield] writing preferences, model routing, evidence, links and archive eligibility OK")
  }
  const drafted = await agentRun("Draft both empty chapters.", [
    appendDraft(firstBlank.id),
    "Draft One\nFirst scene.\n\nStill the first scene.",
    tool("read", { kind: "chapter", id: secondBlank.id }),
    appendDraft(secondBlank.id),
    "Second scene.",
    tool("edit_prose", { id: firstBlank.id, mode: "patch", instruction: "Revise again.", edits: [
      { original: "Missing line.", replacement: "Unrequested change." },
    ] }),
    messages => {
      assert.equal(JSON.parse(messages.findLast(message => message.role === "tool").content[0].text).alreadyPrepared, true)
      return tool("edit_prose", { id: secondBlank.id, mode: "patch", instruction: "Revise again.", edits: [
        { original: "Missing line.", replacement: "Unrequested change." },
      ] })
    },
  ], { chapterId: firstBlank.id })
  assert.equal(drafted.incomplete, undefined)
  assert.equal(drafted.recap, true)
  assert.equal(drafted.changes.length, 2)
  await api("PATCH", `/chapters/${firstBlank.id}`, { orderIndex: 0 })
  await api("PATCH", `/chapters/${secondBlank.id}`, { content: "<p>Author edit.</p>" })
  assert.equal((await apply(drafted, [drafted.changes[0]])).status, 200)
  assert.equal((await apply(drafted, [drafted.changes[1]])).status, 409)
  assert.equal((await api("GET", `/chapters/${firstBlank.id}`)).data.content, "<p>First scene.</p><p>Still the first scene.</p>")
  assert.equal((await api("GET", `/chapters/${secondBlank.id}`)).data.content, "<p>Author edit.</p>")
  // The author may deliberately repeat a complete paragraph (e.g. a refrain).
  // Preserve the exact request and flag duplication for the author to decide.
  const refrain = "Still the first scene."
  for (const placement of ["before", "after"]) {
    const lines = placement === "after" ? [refrain, "Next."] : ["Next.", refrain]
    const chorus = await agentRun("Repeat the refrain.", [
      tool("read", { kind: "chapter", id: firstBlank.id }),
      tool("edit_prose", { id: firstBlank.id, mode: "patch", instruction: "Add these lines.", edits: [
        { original: refrain, replacement: lines.join("\n"), placement },
      ] }), reply,
    ], { chapterId: firstBlank.id })
    assert.equal(chorus.status, "ready")
    assert.equal(chorus.changes[0].check.duplicate, refrain)
    const extra = lines.map(line => "<p>" + line + "</p>").join("")
    const anchor = "<p>" + refrain + "</p>"
    assert.equal(chorus.changes[0].after.content, "<p>First scene.</p>" + (placement === "after" ? anchor + extra : extra + anchor))
  }
  const paragraph = await agentRun("Add a separate paragraph after the first scene.", [
    tool("read", { kind: "chapter", id: firstBlank.id, offset: 7 }),
    tool("edit_prose", { id: firstBlank.id, mode: "patch", instruction: "Insert a paragraph.", edits: [
      { original: "First scene.", replacement: "Arrival.</p><p>Departure." },
    ] }),
    messages => {
      assert.match(JSON.parse(messages.findLast(message => message.role === "tool").content[0].text).error.message, /纯文本/)
      return tool("edit_prose", { id: firstBlank.id, mode: "patch", instruction: "Insert a paragraph.", edits: [
        { original: "First scene.", replacement: "Arrival.\nDeparture.", placement: "after" },
      ] })
    },
    reply,
  ], { chapterId: firstBlank.id })
  assert.match(paragraph.steps[0].detail, /前面还有未读内容/)
  assert.equal(paragraph.incomplete, undefined)
  assert.equal((await apply(paragraph, paragraph.changes)).status, 200)
  assert.equal((await api("GET", `/chapters/${firstBlank.id}`)).data.content,
    "<p>First scene.</p><p>Arrival.</p><p>Departure.</p><p>Still the first scene.</p>")
  await agentRun("Read only the opening of Draft One, then continue Draft Two.", [
    tool("read", { kind: "chapter", id: firstBlank.id, limit: 15 }),
    appendDraft(secondBlank.id),
    messages => {
      const materials = messages.filter(message => message.role === "user").map(message => JSON.parse(message.content[0].text))
        .find(message => message.referenceMaterials).referenceMaterials
      const source = materials.find(material => material.key === `chapter:${firstBlank.id}`).value
      assert.deepEqual(source.excerpts, [{ from: 0, to: 15, content: "<p>First scene." }])
      assert.equal(source.content, undefined)
      return "They left."
    },
    reply,
  ], { chapterId: secondBlank.id })
  await api("DELETE", `/chapters/${firstBlank.id}`)
  await api("DELETE", `/chapters/${secondBlank.id}`)
  const measuredAppend = await agentRun("Continue with at least six words", [
    tool("edit_prose", { id: repeated.id, mode: "append", instruction: "Continue", minimumWords: 6 }),
    "Short draft.",
    (messages) => {
      const feedback = JSON.parse(messages.at(-1).content[0].text)
      assert.deepEqual([feedback.actualWords, feedback.minimumWords], [2, 6])
      assert.equal(messages.at(-2).content[0].text, "Short draft.")
      return "She reached home before the storm."
    }, reply,
  ], { chapterId: repeated.id })
  assert.equal(measuredAppend.incomplete, undefined)
  assert.equal(measuredAppend.changes.length, 1)
  assert.equal(measuredAppend.changes[0].after.content, repeatedHtml + "<p>She reached home before the storm.</p>")
  const concise = await agentRun("Continue in about ten words", [
    tool("edit_prose", { id: repeated.id, mode: "append", instruction: "Continue", words: 10, minimumWords: 8 }),
    "She reached home before the storm and sat beside the fire until it was dark.",
    messages => {
      const feedback = JSON.parse(messages.at(-1).content[0].text)
      assert.equal(feedback.maximumWords, 11)
      assert.match(messages.at(-2).content[0].text, /sat beside the fire/)
      assert.doesNotMatch(JSON.stringify(messages), /referenceMaterials/)
      assert.match(feedback.instruction, /67%/)
      return "She made it home before the first drop of rain."
    }, reply,
  ], { chapterId: repeated.id })
  assert.equal(concise.changes[0].check.generated, 10)
  const approximate = await agentRun("About twenty words", [
    tool("edit_prose", { id: repeated.id, mode: "append", instruction: "Continue", words: 20 }),
    "The wind rose.", "The wind rose and rattled the shutters.", reply,
  ], { chapterId: repeated.id })
  assert.equal(approximate.incomplete, undefined)
  assert.equal(approximate.changes[0].check.generated, 7)
  const shortDraft = await agentRun("Continue with at least fifty words", [
    tool("edit_prose", { id: repeated.id, mode: "append", instruction: "Continue", minimumWords: 50 }),
    "Short draft.", "Still short.", reply,
  ], { chapterId: repeated.id })
  assert.equal(shortDraft.incomplete, 1)
  assert.equal(shortDraft.changes[0].after.content, repeatedHtml + "<p>Short draft.</p>")
  await checkManuscript({ api, agentRun, tool })
  await checkWorkspace({ api, agentRun, tool, reply })

  await agentRun("List the tools", [
    (_messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), [
        "search", "calculate_time", "verify_quotes", "read", "write", "edit_prose", "split_chapter", "move_chapter", "rename_chapter", "delete_chapter", "merge_chapters", "move_chapter_blocks", "organize_chapters", "delete",
      ])
      for (const tool of tools) {
        assert.equal(tool.parameters.type, "object", `${tool.name} must declare object parameters for OpenAI-compatible servers`)
        assert(tool.parameters.properties, `${tool.name} must declare top-level properties`)
        assert.equal(Object.hasOwn(tool.parameters.properties, "reason"), false, tool.name)
      }
      const proseParameters = tools.find(tool => tool.name === "edit_prose").parameters
      assert.deepEqual(proseParameters.properties.mode.enum, ["patch", "selection", "append", "rewrite"])
      assert.deepEqual([...proseParameters.required].sort(), ["instruction", "mode"])
      assert.equal(proseParameters.oneOf.length, 4)
      assert.equal(tools.find(tool => tool.name === "search").parameters.properties.limit.maximum, 60)
      return reply
    },
  ])
  const cardImport = "【人物】\n周晚：渡口记账人。\n\n【地点】\n江尾渡：退潮时送信。\n\n这些是我整理的设定，按各自的类别帮我新建，不要漏项。"
  const importedCards = await agentRun(cardImport, [
    (messages, tools) => {
      const current = JSON.parse(messages[1].content[0].text)
      assert.equal(current.current.request, cardImport)
      assert.equal(current.history[0].content, "不要动设定，只改第一章正文。")
      assert.equal(current.previousCandidates.length, 1)
      assert.equal(tools.find(t => t.name === "edit_prose").parameters.properties.mode.const, "selection")
      assert(!tools.some(t => t.name === "organize_chapters"))
      return tool("edit_prose", { id: repeated.id, mode: "rewrite", reason: current.history[0].content, instruction: "Continue the old task" })
    },
    tool("write", { items: [{ kind: "world", id: firstCard.id, fields: { summary: "Unauthorized update" } }] }),
    tool("write", { items: [{ kind: "blueprint", id: repeated.id, fields: { goal: "Unauthorized outline" } }] }),
    tool("write", { items: [{ kind: "character", fields: { name: "周晚", identity: "渡口记账人" } }] }),
    tool("write", { items: [{ kind: "location", fields: { name: "江尾渡", kind: "other", summary: "退潮时送信" } }] }),
    reply,
  ], {
    chapterId: repeated.id, previousRunId: appendShort.id, selection: "Same line.",
    history: [{ role: "user", content: "不要动设定，只改第一章正文。" }],
  })
  assert.deepEqual(importedCards.changes.map(change => [change.kind, change.targetId]),
    [["character", null], ["location", null]])
  assert(importedCards.steps.slice(0, 3).every(step => step.status === "error"))
  assert.equal((await api("GET", `/chapters/${repeated.id}`)).data.content, repeatedHtml)
  assert.equal((await api("GET", `/ai/agent/${appendShort.id}?novelId=${novelId}`)).data.changes[0].state, "pending")

  const malformed = await agentRun("Create a card for Recovery", [
    { name: "write", input: '{ "items": [' },
    messages => {
      const result = messages.findLast(message => message.role === "tool")
      assert.equal(result.isError, true)
      assert.equal(JSON.parse(result.content[0].text).error.code, "INVALID_JSON")
      return tool("write", { items: [{ kind: "character", fields: { name: "Recovery" } }] })
    }, reply,
  ])
  assert.equal(malformed.incomplete, undefined)
  assert.equal(malformed.changes[0].title, "Recovery")
  const questionAboutDraft = await agentRun("这里不是镇吗？", [
    tool("edit_prose", { id: appendShort.changes[0].id, mode: "patch", instruction: "Edit the draft" }),
    "如果设定是镇，这两处称呼要统一。",
  ], { chapterId: repeated.id, previousRunId: appendShort.id })
  assert.deepEqual(questionAboutDraft.changes, [])
  assert.equal((await api("GET", `/ai/agent/${appendShort.id}?novelId=${novelId}`)).data.changes[0].state, "pending")
  const correction = await agentRun("把上轮正文候选里的地名改成镇。", [
    tool("edit_prose", { id: chapter.id, mode: "rewrite", instruction: "Correct it" }),
    tool("read", { kind: "chapter", id: appendShort.changes[0].id }),
    tool("edit_prose", { id: appendShort.changes[0].id, mode: "patch", instruction: "Correct it", edits: [
      { original: "Untouched.", replacement: "The town was quiet." },
    ] }), reply,
  ], { chapterId: repeated.id, previousRunId: appendShort.id })
  assert.deepEqual(correction.changes[0].after, { content: repeatedHtml.replace("Untouched.", "The town was quiet.") + "<p>Then she went home.</p>" })
  assert.equal(correction.steps[0].status, "error")

  const localChapter = (await api("POST", "/chapters", {
    novelId, title: "Local edit", content: "<p>She lives in the village.</p><p><strong>Leave this alone.</strong></p>",
  })).data
  const localRun = await agentRun("Change this sentence to say she lives in town.", [
    tool("read", { kind: "chapter", id: localChapter.id }),
    tool("edit_prose", { id: localChapter.id, instruction: "Rewrite the chapter" }),
    tool("edit_prose", {
      id: localChapter.id, mode: "patch", instruction: "Correct the place",
      edits: [{ original: "in the village", replacement: "in town" }],
    }),
    reply,
  ], { chapterId: localChapter.id })
  assert(localRun.steps.some(step => step.tool === "edit_prose" && step.status === "error"))
  assert.deepEqual(localRun.changes.map(change => change.after), [
    { content: "<p>She lives in town.</p><p><strong>Leave this alone.</strong></p>" },
  ])
  const patchTool = (original, replacement) => tool("edit_prose", {
    id: localChapter.id, mode: "patch", instruction: "Correct one passage", edits: [{ original, replacement }],
  })
  const readLocalChapter = tool("read", { kind: "chapter", id: localChapter.id })
  const cappedPatch = await agentRun("Correct the place before reviewing the rest", [
    readLocalChapter,
    patchTool("in the village", "in town"),
    ...Array.from({ length: 3 }, () => readLocalChapter),
  ], { chapterId: localChapter.id })
  assert.equal(cappedPatch.summary, "重复读取未取得进展，已停止本轮任务。")
  assert.equal(cappedPatch.incomplete, 1)
  assert.equal(cappedPatch.status, "ready")
  assert.deepEqual(cappedPatch.changes.map(change => [change.state, change.after]), [["pending", localRun.changes[0].after]])
  assert.equal((await api("GET", `/chapters/${localChapter.id}`)).data.content, localChapter.content)
  const recoveredPatch = await agentRun("Correct the place", [
    tool("read", {kind:"chapter", id:localChapter.id}),
    patchTool("Unmatched", "town"),
    patchTool("in the village", "in town"),
    patchTool("Unmatched", "town"),
    reply,
  ], {chapterId:localChapter.id})
  assert.equal(recoveredPatch.incomplete, 1)
  assert.deepEqual(recoveredPatch.steps.filter(step => step.tool === "edit_prose").map(step => step.status), ["error","complete","error"])
  const stoppedPatch = await agentRun("Correct the place", [
    tool("read", {kind:"chapter", id:localChapter.id}),
    patchTool("in the village", "in town"),
    patchTool("Unmatched", "town"),
    patchTool("Unmatched", "town"), reply,
  ], {chapterId:localChapter.id})
  assert.equal(stoppedPatch.incomplete, 1)
  assert.equal(stoppedPatch.changes[0].state, "pending")
  const { data: session } = await api("POST", "/chat/sessions", { novelId, chapterId: chapter.id, agentId: "supervisor" })
  const sessionPrompt = "Polish the selected text"
  const historyRoute = `/chat/sessions/${session.id}/messages?novelId=${novelId}`
  const selectionReplies = [
    tool("read", { kind: "chapter", id: chapter.id }),
    tool("edit_prose", { id: chapter.id, mode: "selection", instruction: "Polish" }),
  ]
  const firstAttempt = await agentRun(sessionPrompt, [...selectionReplies, replaceSelection(1, "Improved"), reply], {
    sessionId: session.id, chapterId: chapter.id, selection: "Revised $&", context: { includeSelection: true },
  })
  const history = (await api("GET", historyRoute)).data.items
  const savedAction = history.find(message => message.role === "assistant").actions[0]
  assert.equal(savedAction.payload.requestContext.selection, "Revised $&")
  assert.equal(savedAction.payload.requestContext.chapterId, chapter.id)
  const attemptedAgain = await agentRun(sessionPrompt, [...selectionReplies, replaceSelection(1, "Polished"), reply], {
    sessionId: session.id, chapterId: localChapter.id, retryRunId: firstAttempt.id,
    context: { includeSelection: false },
  })
  assert.equal(attemptedAgain.chapterId, chapter.id)
  assert.equal(attemptedAgain.messageId, firstAttempt.messageId)
  assert.equal(attemptedAgain.changes[0].targetId, chapter.id)
  assert.deepEqual(attemptedAgain.changes[0].after, { content: "<p>Before</p><p>Polished</p><p>After</p>" })
  assert.equal((await api("GET", historyRoute)).data.items.length, 2)
  assert.equal((await apply(firstAttempt, firstAttempt.changes)).status, 409)
  const revisionChapter = (await api("POST", "/chapters", {
    novelId, title: "Revision base", content: "<p>Doors open.</p><p><strong>Light on.</strong></p>",
  })).data
  const revisionSession = (await api("POST", "/chat/sessions", { novelId, agentId: "supervisor" })).data
  const revisionContext = { sessionId: revisionSession.id, chapterId: revisionChapter.id }
  const revisionHistory = `/chat/sessions/${revisionSession.id}/messages?novelId=${novelId}`
  const proseChange = (id, original, replacement) => tool("edit_prose", {
    mode: "patch", id, instruction: "Revise the passage", edits: [{ original, replacement }],
  })
  const parent = await agentRun("Close the doors.", [
    tool("read", { kind: "chapter", id: revisionChapter.id }),
    proseChange(revisionChapter.id, "Doors open.", "Doors closed."), reply,
  ], revisionContext)
  const parentId = parent.changes[0].id
  const revisePrompt = "Continue revising this proposal: Turn off the light."
  const reviseContext = { ...revisionContext, previousRunId: parent.id, continuesCandidate: true }
  const readParent = tool("read", { kind: "chapter", id: parentId })
  const child = await agentRun(revisePrompt, [readParent, proseChange(parentId, "Light on.", "Lights out."), reply], reviseContext)
  assert.deepEqual(child.requirements, ["Close the doors."])
  assert.equal(child.changes[0].drafts[0].content, parent.changes[0].after.content)
  const retryChild = { ...revisionContext, retryRunId: child.id }
  const stoppedRetry = await agentRun(revisePrompt, [readParent, proseChange(parentId, "Light on.", "Dim light."),
    { thoughts: ["Stop here"], finish: "aborted" }], retryChild)
  assert.equal(stoppedRetry.status, "aborted")
  assert.deepEqual(stoppedRetry.changes, [])
  const failedRetry = await agentRun(revisePrompt, [readParent, proseChange(parentId, "Missing text.", "Dim light."), reply], retryChild)
  assert.equal(failedRetry.incomplete, 1)
  assert.equal((await api("GET", revisionHistory)).data.items.at(-1).actions[0].id, child.id)
  assert.equal((await api("GET", `/ai/agent/${child.id}?novelId=${novelId}`)).data.changes[0].state, "pending")
  const childReplacement = await agentRun(revisePrompt, [
    readParent, proseChange(parentId, "Light on.", "Dim light."),
    messages => `Ready (${JSON.parse(messages.findLast(message => message.role === "tool").content[0].text).changeId}, pending).`,
  ], retryChild)
  assert.equal(childReplacement.changes[0].after.content, "<p>Doors closed.</p><p><strong>Dim light.</strong></p>")
  assert.doesNotMatch(childReplacement.summary, /change_[a-f0-9]+/)
  assert.equal((await apply(child, child.changes)).status, 409)
  assert.equal((await apply(childReplacement, childReplacement.changes)).status, 200)
  const noOp = await agentRun("Keep the doors closed.", [
    tool("read", { kind: "chapter", id: revisionChapter.id }),
    proseChange(revisionChapter.id, "Doors closed.", "Doors closed."), reply,
  ], revisionContext)
  assert.deepEqual(noOp.changes, [])
  assert.equal(noOp.incomplete, undefined)
  assert.equal(noOp.steps.at(-1).status, "complete")

  const outlineOnly = await agentRun("Draft using only the outlines.", [
    tool("read", { kind: "chapter", id: revisionChapter.id, field: "content" }),
    messages => {
      const context = JSON.parse(messages[1].content[0].text)
      assert.deepEqual(context.history, [])
      assert.deepEqual(context.current.mentions, [])
      const receipt = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
      assert.equal(receipt.empty, false)
      assert.equal(receipt.manuscriptOmitted, true)
      assert.equal(receipt.content, undefined)
      return appendDraft(revisionChapter.id)
    },
    messages => {
      assert(!JSON.stringify(messages).includes("Doors closed."))
      assert(!JSON.stringify(messages).includes("Dim light."))
      return "Rain began."
    }, reply,
  ], { ...revisionContext, chapterId: localChapter.id, context: { outlineOnly: true, includeSelection: true },
    selection: "Doors closed.", history: [{ role: "assistant", content: "Dim light." }],
    mentions: [{ type: "chapter", id: revisionChapter.id, label: "Revision base" }] })
  assert.equal(outlineOnly.changes[0].after.content, "<p>Doors closed.</p><p><strong>Dim light.</strong></p><p>Rain began.</p>")
  assert.equal(outlineOnly.steps[0].manuscriptChars, undefined)
  assert.equal(outlineOnly.steps[1].usedManuscriptTail, undefined)
  assert.equal((await apply(outlineOnly, outlineOnly.changes)).status, 200)
  const insertBook = (await api("POST", "/novels", { title: "Insertion fixture" })).data
  const insertVolume = (await api("POST", "/volumes", { novelId: insertBook.id, title: "Volume one" })).data
  const [leftNeighbor, rightNeighbor, lastChapter] = await Promise.all([
    ["第一章 开场", "<p>First scene.</p>"],
    ["第二章 旧稿", "<p>Old opening.</p>"],
    ["第三章 尾声", "<p>Last scene.</p>"],
  ].map(async ([title, content], orderIndex) => (await api("POST", "/chapters", {
    novelId: insertBook.id, volumeId: insertVolume.id, title, content, orderIndex,
  })).data))
  const insertContext = { novelId: insertBook.id, chapterId: leftNeighbor.id }
  const insertPrompt = "在第二章之前再写点，然后修改旧稿开头。"
  const editNeighbor = [tool("read", { kind: "chapter", id: rightNeighbor.id }),
    proseChange(rightNeighbor.id, "Old opening.", "New opening.")]
  const inserted = await agentRun(insertPrompt, [
    ...editNeighbor,
    tool("edit_prose", { mode: "rewrite", title: "第二章 插曲", instruction: "Draft the interlude.", insert: {anchorId: rightNeighbor.id, placement: "before"} }),
    "第二章 插曲\nThe river turned.", reply,
  ], insertContext)
  const insertion = inserted.changes.find(change => change.chapterInsertion)
  assert.deepEqual(insertion.chapterInsertion, { anchorId: rightNeighbor.id, anchorTitle: rightNeighbor.title, volumeId: insertVolume.id, placement: "before" })
  assert.equal(insertion.title, "插曲")
  const applyInsertion = (value, selections) => api("POST", `/ai/agent/${value.id}/apply`,
    { novelId: insertBook.id, selections: selections.map(({ id }) => ({ id })) })
  const order = async () => (await api("GET", `/novels/${insertBook.id}/tree`)).data.volumes[0].chapters.map(c => [c.title, c.content])
  const initialOrder = [leftNeighbor, rightNeighbor, lastChapter].map(c => [c.title, c.content])
  assert.deepEqual(await order(), initialOrder)
  await api("PATCH", `/chapters/${rightNeighbor.id}`, { title: "Renamed anchor" })
  assert.equal((await applyInsertion(inserted, inserted.changes)).status, 409)
  assert.equal((await order())[1][1], rightNeighbor.content)
  await api("PATCH", `/chapters/${rightNeighbor.id}`, { title: rightNeighbor.title })
  assert.equal((await applyInsertion(inserted, inserted.changes)).status, 200)
  assert.deepEqual(await order(), [initialOrder[0], ["插曲", "<p>The river turned.</p>"],
    [rightNeighbor.title, "<p>New opening.</p>"], initialOrder[2]])
  assert.equal((await api("POST", `/ai/agent/${inserted.id}/apply`, { novelId: insertBook.id, op: "undo" })).status, 200)
  assert.deepEqual(await order(), initialOrder)
  const unplaced = await agentRun("插入一章新正文。", [
    tool("edit_prose", { mode: "rewrite", title: "Unplaced", instruction: "Draft a chapter." }), reply,
  ], insertContext)
  assert.equal(unplaced.incomplete, 1)
  assert.equal(unplaced.changes.length, 0)
  const explicit = await agentRun("Insert an interlude.", [
    tool("edit_prose", { mode: "rewrite", title: "Interlude", instruction: "Draft an interlude.",
      insert: { anchorId: leftNeighbor.id, placement: "after" } }),
    "A bell rang.", reply,
  ], insertContext)
  assert.equal((await applyInsertion(explicit, explicit.changes)).status, 200)
  assert.deepEqual((await order()).map(([title]) => title), [leftNeighbor.title, "Interlude", rightNeighbor.title, lastChapter.title])
  const movedVolume = (await api("POST", "/volumes", { novelId: insertBook.id, title: "第八卷 前记" })).data
  const prelude = (await api("POST", "/chapters", {
    novelId: insertBook.id, volumeId: movedVolume.id, title: "前记", content: "<p>Prologue.</p>",
  })).data
  assert.equal((await api("PATCH", `/volumes/${movedVolume.id}`, { orderIndex: 0 })).status, 200)

  const byNumber = await agentRun("按新目录修改第二卷的全书第四章的第一句话。", [
    tool("search", { kind: "chapter", query: "第三章" }),
    (messages) => {
      const { items } = chapterReceipt(messages)
      assert.equal(items.length, 1)
      assert.equal(items[0].title, "Interlude")
      assert.equal(items[0].chapterNumber, 3)
      assert.equal(items[0].volumeNumber, 2)
      return tool("search", { kind: "chapter", query: "第 1 卷 · 第 4 章" })
    },
    (messages) => {
      assert.equal(chapterReceipt(messages).total, 0)
      return tool("search", { kind: "chapter", query: "Volume 2, Chapter 4" })
    },
    (messages) => {
      const result = chapterReceipt(messages)
      assert.equal(result.ambiguousNumber, true)
      assert.deepEqual(result.items.map(item => item.id), [rightNeighbor.id, lastChapter.id])
      return tool("search", { kind: "chapter", query: "Volume 2, global Chapter 4" })
    },
    (messages) => {
      const { items } = chapterReceipt(messages)
      assert.equal(items.length, 1)
      assert.equal(items[0].id, rightNeighbor.id)
      assert.equal(items[0].chapterNumber, 4)
      assert.equal(items[0].volumeNumber, 2)
      return tool("read", { kind: "chapter", id: items[0].id })
    },
    (messages) => {
      const source = chapterReceipt(messages)
      assert.equal(source.id, rightNeighbor.id)
      assert.equal(source.content, rightNeighbor.content)
      return proseChange(source.id, "Old opening.", "Revised by number.")
    },
    reply,
  ], { novelId: insertBook.id, chapterId: prelude.id })
  assert.equal(byNumber.changes[0].targetId, rightNeighbor.id)
  assert.equal((await applyInsertion(byNumber, byNumber.changes)).status, 200)
  assert.equal((await api("GET", `/chapters/${rightNeighbor.id}`)).data.content, "<p>Revised by number.</p>")
  assert.equal((await api("GET", `/chapters/${lastChapter.id}`)).data.content, lastChapter.content)
  for (let orderIndex = 1; orderIndex < 6; orderIndex++) {
    await api("POST", "/chapters", { novelId: insertBook.id, volumeId: movedVolume.id, title: "前卷", orderIndex })
  }
  const localNumber = await agentRun("修改第 2 卷里的第 1 章的开头。", [
    tool("search", { kind: "chapter", query: "第 2 卷里的第 1 章" }),
    (messages) => {
      const { items } = chapterReceipt(messages)
      assert.deepEqual(items.map(({ id, chapterNumber, chapterInVolume }) => [id, chapterNumber, chapterInVolume]),
        [[leftNeighbor.id, 7, 1]])
      return tool("read", { kind: "chapter", id: prelude.id })
    },
    () => tool("search", { kind: "chapter", query: "Chapter 1 in Volume 2" }),
    (messages) => {
      assert.equal(chapterReceipt(messages).items[0].id, leftNeighbor.id)
      return tool("search", { kind: "chapter", query: "０７" })
    },
    (messages) => {
      assert.deepEqual(chapterReceipt(messages).items.map(({ id, chapterNumber }) => [id, chapterNumber]), [[leftNeighbor.id, 7]])
      return tool("read", { kind: "chapter", id: leftNeighbor.id })
    },
    proseChange(leftNeighbor.id, "First scene.", "Correct chapter seven."),
    reply,
  ], { novelId: insertBook.id, chapterId: prelude.id })
  assert.deepEqual(localNumber.changes.map(({ targetId }) => targetId), [leftNeighbor.id])
  assert.equal((await applyInsertion(localNumber, localNumber.changes)).status, 200)
  assert.equal((await api("GET", `/chapters/${leftNeighbor.id}`)).data.content, "<p>Correct chapter seven.</p>")
  assert.equal((await api("GET", `/chapters/${prelude.id}`)).data.content, prelude.content)
  await api("DELETE", `/novels/${insertBook.id}`)
  const replyCard = (await api("POST", "/characters", { novelId, name: "Fen at the ferry" })).data
  const namedSources = await agentRun("Find the chapter and character card.", [
    tool("read", { kind: "chapter", id: revisionChapter.id }),
    tool("read", { kind: "character", id: replyCard.id }),
    `The chapter is \`${revisionChapter.id}\`. See [the character card](${replyCard.id}). (agent_1234567890abcdef1234)`,
  ], revisionContext)
  assert.equal(namedSources.summary.trim(), "The chapter is Revision base. See the character card.")
  assert.deepEqual(namedSources.replySources.map(({ kind, id }) => [kind, id]), [
    ["chapter", revisionChapter.id], ["character", replyCard.id],
  ])
  await api("DELETE", `/characters/${replyCard.id}`)
  const { data: separateSession } = await api("POST", "/chat/sessions", { novelId, agentId: "supervisor" })
  const foreignRun = await call("POST", "/yanfield/api/ai/agent", JSON.stringify({
    novelId, sessionId: separateSession.id, chapterId: chapter.id, previousRunId: firstAttempt.id,
    message: "Continue a candidate from another conversation",
  }))
  assert(foreignRun.body.includes("任务不属于该会话"))
  assert.deepEqual((await api("GET", `/chat/sessions/${separateSession.id}/messages?novelId=${novelId}`)).data.items, [])
  const { data: qaVolume } = await api("POST", "/volumes", { novelId, title: "First volume" })
  const { data: archiveChapter } = await api("POST", "/chapters", { novelId, volumeId: qaVolume.id, title: "Archived chapter", content: "<p>The lamp went out.</p>" })
  const { data: laterChapter } = await api("POST", "/chapters", { novelId, volumeId: qaVolume.id, title: "Later chapter", content: "<p>Before dawn.</p>" })
  const treeResult = await api("GET", `/novels/${novelId}/tree`)
  assert(treeResult.data.volumes.find(volume => volume.id === qaVolume.id).chapters.some(item => item.id === archiveChapter.id))
  const { data: archive } = await api("POST", "/archives", {
    novelId, chapterId: archiveChapter.id, chapterSummary: "The lamp went out.", generatedBy: "manual",
  })
  assert.equal((await api("GET", `/archives?novelId=${novelId}&chapterId=${archiveChapter.id}`)).data.item.id, archive.id)
  const archiveRead = await agentRun("Review the earlier archive", [
    tool("read", { kind: "archive", id: archiveChapter.id }), reply,
  ], { chapterId: laterChapter.id, context: { includeArchives: true } })
  assert.equal(archiveRead.steps[0].status, "complete")
  const futureRead = await agentRun("Review archives", [
    tool("read", { kind: "archive", id: archiveChapter.id }), reply,
  ], { chapterId: archiveChapter.id, context: { includeArchives: true } })
  assert.equal(futureRead.steps[0].status, "error")
  const readArchive = (id) => tool("read", { kind: "archive", id })
  const archiveLookup = await agentRun("Check archive availability", [
    readArchive(qaVolume.id),
    (messages) => {
      const receipt = chapterReceipt(messages)
      assert.equal(receipt.retryable, false)
      assert.match(receipt.error.message, /从章节目录选择/)
      return readArchive(qaVolume.id)
    },
    (messages) => {
      assert.equal(chapterReceipt(messages).reused, true)
      return tool("search", { kind: "chapter", query: laterChapter.title })
    },
    (messages) => {
      assert.equal(chapterReceipt(messages).items[0].archiveStatus, "missing")
      return readArchive(laterChapter.id)
    },
    (messages) => {
      const receipt = chapterReceipt(messages)
      assert.equal(receipt.chapterId, laterChapter.id)
      assert.equal(receipt.missing, true)
      return reply
    },
  ], { chapterId: localChapter.id, context: { includeArchives: true } })
  assert.equal(archiveLookup.status, "complete")
  assert.deepEqual(archiveLookup.steps.map(step => step.status), ["error", "error", "complete", "complete"])
  assert.equal(archiveLookup.steps[3].detail, "该章尚无故事档案")

  const worldText = '海风吹过，"等潮退再走"。'.repeat(330)
  const { data: longWorld } = await api("POST", "/world", { novelId, title: "Tide ledger", category: "rule", summary: "", content: worldText })
  await api("POST", "/world", { novelId, title: "Harbor bell", category: "rule", summary: "A cue in the Salt Crossing sequence." })
  let worldPage
  await agentRun("Verify the tide ledger", [
    tool("search", { kind: "world", query: "Salt Crossing" }),
    (messages) => {
      assert.equal(chapterReceipt(messages).total, 0)
      return tool("search", { kind: "world", query: "Salt Crossing", match: "title-or-summary" })
    },
    (messages) => {
      const receipt = chapterReceipt(messages)
      assert.equal(receipt.match, "title-or-summary")
      assert.equal(receipt.items[0].title, "Harbor bell")
      assert.equal(receipt.items[0].matchedBy, "summary")
      return tool("search", { query: longWorld.title })
    },
    (messages) => {
      const receipt = chapterReceipt(messages)
      assert.equal(receipt.items[0].kind, "world")
      assert.equal(receipt.items[0].id, longWorld.id)
      return tool("search", { kind: "world", query: longWorld.title })
    },
    (messages) => {
      const item = chapterReceipt(messages).items[0]
      assert.equal(item.summaryPreview, "")
      assert.equal(item.content, undefined)
      return tool("read", { kind: "world", id: longWorld.id })
    },
    (messages) => {
      worldPage = chapterReceipt(messages)
      assert.equal(worldPage.field, "content")
      assert.equal(worldPage.source, "saved")
      assert.equal(worldPage.contentEnd, worldPage.content.length)
      assert(worldPage.nextOffset > 0)
      return tool("read", { kind: "world", id: longWorld.id, offset: worldPage.nextOffset })
    },
    (messages) => {
      const lastPage = chapterReceipt(messages)
      assert.equal(lastPage.nextOffset, null)
      assert.equal(worldPage.content + lastPage.content, worldText)
      return reply
    },
  ], { context: { includeWorld: true, contextBudget: 16000 } })
  await api("PATCH", `/chapters/${localChapter.id}`, { content: "<p>Author edit after review opened.</p>" })
  assert.equal((await apply(localRun, localRun.changes)).status, 409)
  assert.equal((await api("GET", `/chapters/${localChapter.id}`)).data.content, "<p>Author edit after review opened.</p>")
  await api("PATCH", `/chapters/${localChapter.id}`, { content: localChapter.content })

  const manuscript = `<p>${'She said "wait". '.repeat(290)}The bridge closed.</p>`
  const longChapter = (await api("POST", "/chapters", { novelId, title: "Long chapter", content: manuscript })).data
  await agentRun("Read the long chapter in full", [
    tool("read", { kind: "chapter", id: longChapter.id }),
    (messages) => {
      const page = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
      assert.equal(page.content, manuscript)
      assert.equal(page.nextOffset, null)
      return reply
    },
  ], { context: { contextBudget: 32000 } })
  const largeSample = "<p>" + "The river rose. ".repeat(4000) + "End of chapter.</p>"
  const sample = (await api("POST", "/chapters", { novelId, title: "Pagination", content: largeSample })).data
  let through = 0
  const paged = await agentRun("Review pacing in this chapter. Quote the text without editing it.", [
    messages => {
      const { chapterRead } = JSON.parse(messages[1].content[0].text)
      assert(chapterRead.truncated)
      assert.equal(chapterRead.content, largeSample.slice(0, chapterRead.nextOffset))
      through = chapterRead.nextOffset
      return tool("read", { kind: "chapter", id: sample.id, offset: through })
    },
    messages => {
      const page = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
      assert.equal(page.contentOffset, through)
      assert(!JSON.parse(messages.at(-1).content[0].text).taskBudget.readInFull.includes(sample.id))
      return reply
    },
  ], { chapterId: sample.id, context: { contextBudget: 32000 },
    mentions: [{ type: "chapter", id: sample.id, label: sample.title }] })
  assert.equal(paged.metrics.toolCalls, 2)
  assert.equal((await api("DELETE", "/chapters/" + sample.id)).status, 200)
  const readChapter = (offset) => tool("read", { kind: "chapter", id: longChapter.id, offset, limit: 2800 })
  function chapterReceipt(messages) {
    const receipt = messages.findLast(message => message.role === "tool").content[0].text
    assert(receipt.length <= 4000)
    const parsed = JSON.parse(receipt)
    if (!parsed.sameResultAs) return parsed
    const originals = messages.filter(m => m.role === "tool" && m.toolCallId === parsed.sameResultAs)
    assert.equal(originals.length, 1)
    const full = JSON.parse(originals[0].content[0].text)
    assert.equal(full.sameResultAs, undefined)
    return full
  }
  let firstPage
  const blueprintRun = await agentRun("根据正文改章纲", [
    { ...tool("read", { kind: "blueprint", id: longChapter.id }), thoughts: ["Read the ", "saved blueprint."], reply: "I will check the saved blueprint." },
    { ...readChapter(0), thoughts: ["Read the manuscript next."] },
    (messages) => {
      firstPage = chapterReceipt(messages)
      assert(firstPage.nextOffset > 0)
      assert.equal(firstPage.contentTotal, manuscript.length)
      return tool("write", { items: [{ kind: "blueprint", id: longChapter.id, sourceChapterId: longChapter.id, fields: { goal: "Premature" } }] })
    },
    (messages) => {
      assert.match(messages.findLast(message => message.role === "tool").content[0].text, /读完当前章正文/)
      return readChapter(firstPage.nextOffset)
    },
    (messages) => {
      const secondPage = chapterReceipt(messages)
      assert.equal(secondPage.contentOffset, firstPage.nextOffset)
      assert.equal(secondPage.nextOffset, null)
      assert.equal(firstPage.content + secondPage.content, manuscript)
      return tool("write", { items: [{ kind: "blueprint", id: longChapter.id, sourceChapterId: longChapter.id, fields: { goal: "The bridge closes.", suspense: "high", twist: "low" } }] })
    },
    reply,
  ], { chapterId: longChapter.id, context: { includeChapterBlueprint: true } }, events => {
    const thoughts = events.filter(event => event.type === "agent-thinking")
    assert.deepEqual(thoughts.slice(0, 7).map(event => [event.phase, event.thought.stepIndex, event.thought.text]), [
      ["start", 0, ""], ["delta", 0, "Read the "], ["delta", 0, "saved blueprint."], ["end", 0, "Read the saved blueprint."],
      ["start", 1, ""], ["delta", 1, "Read the manuscript next."], ["end", 1, "Read the manuscript next."],
    ])
  })
  assert.equal(blueprintRun.changes.length, 1)
  assert.equal(blueprintRun.changes[0].kind, "blueprint")
  assert.equal(blueprintRun.changes[0].targetId, longChapter.id)
  assert.deepEqual(blueprintRun.changes[0].after, { goal: "The bridge closes.", suspense: "high", twist: "low" })
  assert.equal(blueprintRun.progress[0].text, "I will check the saved blueprint.")
  assert.deepEqual((await api("GET", `/ai/agent/${blueprintRun.id}?novelId=${novelId}`)).data.thoughts.map(thought => thought.text), [
    "Read the saved blueprint.", "Read the manuscript next.",
  ])
  const chapterBlueprints = async () => (await api("GET", `/blueprints?novelId=${novelId}`)).data
  assert((await chapterBlueprints()).pendingChapterIds.includes(longChapter.id))
  assert.equal((await api("GET", `/chapters/${longChapter.id}/blueprint`)).data.goal, "")
  assert.equal((await apply(blueprintRun, blueprintRun.changes)).status, 200)
  const savedBlueprints = await chapterBlueprints()
  assert(!savedBlueprints.pendingChapterIds.includes(longChapter.id))
  const savedBlueprint = savedBlueprints.items.find(item => item.chapterId === longChapter.id)
  assert.deepEqual([savedBlueprint.suspense, savedBlueprint.twist], ["high", "low"])
  assert.equal((await api("GET", `/chapters/${longChapter.id}/blueprint`)).data.goal, "The bridge closes.")
  assert.equal((await api("GET", `/chapters/${longChapter.id}`)).data.content, manuscript)
  const revisedBlueprint = await agentRun("Refine the existing chapter blueprint", [
    tool("read", { kind: "blueprint", id: longChapter.id }),
    tool("write", { items: [{ kind: "blueprint", id: longChapter.id, fields: { goal: "Leave before the bridge closes.", suspense: "low", twist: "high" } }] }),
    reply,
  ], { chapterId: longChapter.id, context: { includeChapterBlueprint: true } })
  assert.equal(revisedBlueprint.changes[0].before.goal, "The bridge closes.")
  assert.equal((await api("GET", `/chapters/${longChapter.id}/blueprint`)).data.goal, "The bridge closes.")
  assert.equal((await apply(revisedBlueprint, revisedBlueprint.changes)).status, 200)
  assert.equal((await api("GET", `/chapters/${longChapter.id}/blueprint`)).data.goal, "Leave before the bridge closes.")
  assert.equal((await api("POST", `/ai/agent/${revisedBlueprint.id}/apply`, { novelId, op: "undo" })).status, 200)
  const restoredBlueprint = (await chapterBlueprints()).items.find(item => item.chapterId === longChapter.id)
  assert.deepEqual([restoredBlueprint.goal, restoredBlueprint.suspense, restoredBlueprint.twist], ["The bridge closes.", "high", "low"])
  const outlineDraft = await agentRun("Set a new goal", [
    tool("read", { kind: "blueprint", id: longChapter.id }),
    tool("write", { items: [{ kind: "blueprint", id: longChapter.id, fields: { goal: "Wait by the bridge." } }] }),
    reply,
  ], { chapterId: longChapter.id })
  assert((await chapterBlueprints()).pendingChapterIds.includes(longChapter.id))
  const alternateOutline = await agentRun("Propose a higher twist level", [
    tool("read", { kind: "blueprint", id: longChapter.id }),
    tool("write", { items: [{ kind: "blueprint", id: longChapter.id, fields: { twist: "high" } }] }),
    reply,
  ], { chapterId: longChapter.id })
  assert.equal((await chapterBlueprints()).pendingChapterIds.filter(id => id === longChapter.id).length, 1)
  assert.equal((await api("PATCH", `/ai/agent/${alternateOutline.id}`, {
    novelId, op: "reject", changeId: alternateOutline.changes[0].id,
  })).status, 200)
  assert((await chapterBlueprints()).pendingChapterIds.includes(longChapter.id))
  const invalidFollowUp = await agentRun("Revise the candidate", [
    tool("write", { items: [{ kind: "blueprint", id: outlineDraft.changes[0].id, fields: { unknownField: "invalid" } }] }),
    reply,
  ], { chapterId: longChapter.id, previousRunId: outlineDraft.id })
  assert.deepEqual(invalidFollowUp.changes, [])
  assert.equal((await api("GET", `/ai/agent/${outlineDraft.id}?novelId=${novelId}`)).data.changes[0].state, "pending")
  const retiredWhileGenerating = await agentRun("Continue revising the goal", [
    tool("read", { kind: "blueprint", id: outlineDraft.changes[0].id }),
    async () => {
      const rejected = await api("PATCH", `/ai/agent/${outlineDraft.id}`, {
        novelId, op: "reject", changeId: outlineDraft.changes[0].id,
      })
      assert.equal(rejected.status, 200)
      return tool("write", { items: [{ kind: "blueprint", id: outlineDraft.changes[0].id, fields: { goal: "Wait until dawn." } }] })
    }, reply,
  ], { chapterId: longChapter.id, previousRunId: outlineDraft.id })
  assert.deepEqual(retiredWhileGenerating.changes, [])
  assert.match(retiredWhileGenerating.steps[1].issues[0].message, /原候选已有更新/)
  assert.equal((await api("GET", `/ai/agent/${outlineDraft.id}?novelId=${novelId}`)).data.changes[0].state, "rejected")
  assert(!(await chapterBlueprints()).pendingChapterIds.includes(longChapter.id))
  assert.equal((await chapterBlueprints()).items.find(item => item.chapterId === longChapter.id).goal, "The bridge closes.")

  const character = (await api("POST", "/characters", { novelId, name: "Gu", identity: "teacher" })).data
  const snapshotRun = await agentRun("Only edit the speaking style", [
    tool("read", { kind: "character", id: character.id }),
    tool("write", { items: [{ kind: "character", id: character.id, fields: { speechStyle: "Plain" } }] }), reply,
  ], { snapshot: { kind: "character", id: character.id, fields: { identity: "unsaved draft" } } })
  assert.deepEqual(snapshotRun.changes[0].after, { speechStyle: "Plain" })
  assert.equal((await apply(snapshotRun, snapshotRun.changes)).status, 200)
  assert.equal((await api("GET", `/characters/${character.id}`)).data.identity, "teacher")

  async function draft(title) {
    const quote = "Gu wears a black coat."
    return agentRun("Draft a chapter and update the character card from it", [
      tool("edit_prose", { title, mode: "rewrite", instruction: "Continue", outputLanguage: "English", volumeId: qaVolume.id, insert: { placement: "end" }, organizeNotes: true }),
      (messages) => {
        assert.equal(JSON.parse(messages.at(-1).content[0].text).outputLanguage, "English")
        return `${quote}\nA child asked a question.`
      },
      (messages) => {
        const [{ id: sourceId }] = JSON.parse(messages.at(-1).content[0].text).sources
        return JSON.stringify({ cards: [{
          kind: "character", fields: { name: "Gu", appearance: "Black coat", personality: "Patient", age: "Forty" },
          evidence: [
            { field: "appearance", sourceId, quote },
            { field: "personality", sourceId, quote },
            { field: "age", sourceId, quote: "A child asked a question." },
          ],
        }] })
      }, reply,
    ], { context: { includeCharacters: true } })
  }
  const discarded = await draft("Discarded chapter")
  const [discardedChapter, discardedNote] = discarded.changes
  assert.deepEqual(discardedNote.after, { appearance: "Black coat" })
  assert.equal((await apply(discarded, [discardedNote])).status, 409)
  assert.equal((await api("PATCH", `/ai/agent/${discarded.id}`, { novelId, op: "reject", changeId: discardedChapter.id })).status, 200)
  assert.equal((await apply(discarded, [discardedNote])).status, 409)
  const partial = await draft("Partially accepted chapter")
  const [partialChapter, partialNote] = partial.changes
  const { build } = await import("esbuild")
  const diffBundle = await build({ entryPoints: [path.join(root, "src/yanfield/lib/diff/blocks.ts")], bundle: true, platform: "node", format: "esm", write: false })
  const { diffBlocks, applyBlockDiff } = await import(`data:text/javascript;base64,${Buffer.from(diffBundle.outputFiles[0].text).toString("base64")}`)
  const onlyQuestion = diffBlocks("", partialChapter.after.content).items.find((item) => item.afterText === "A child asked a question.").id
  const partialApply = await api("POST", `/ai/agent/${partial.id}/apply`, {
    novelId, selections: [{ id: partialChapter.id, blocks: [onlyQuestion] }, { id: partialNote.id }],
  })
  assert.equal(partialApply.status, 409)
  assert.equal((await api("GET", `/ai/agent/${partial.id}?novelId=${novelId}`)).data.changes[0].state, "pending")
  const existingSource = await agentRun("Revise a chapter and create a location card from the prose", [
    tool("read", { kind: "chapter", id: localChapter.id }),
    tool("edit_prose", { id: localChapter.id, mode: "rewrite", instruction: "Expand the chapter", organizeNotes: true }),
    "She lives in the village.\n" + "Another passage. ".repeat(20),
    (messages) => {
      const [{ id: sourceId }] = JSON.parse(messages.at(-1).content[0].text).sources
      return JSON.stringify({ cards: [{
        kind: "location", fields: { name: "The village", summary: "Where she lives" },
        evidence: [{ field: "summary", sourceId, quote: "She lives in the village." }],
      }] })
    }, reply,
  ], { chapterId: localChapter.id, context: { includeWorld: true } })
  const [pendingProse, independentNote] = existingSource.changes
  assert.equal(pendingProse.state, "pending")
  assert.equal((await apply(existingSource, [independentNote])).status, 200)
  assert.equal((await api("GET", `/chapters/${localChapter.id}`)).data.content, localChapter.content)
  const oldDraft = await draft("Accepted chapter")
  const accepted = await agentRun("Change this sentence in the draft and carry over the character update", [
    tool("read", { kind: "chapter", id: oldDraft.changes[0].id }),
    tool("edit_prose", { id: oldDraft.changes[0].id, mode: "patch", instruction: "Refine it", reviseDependentNotes: true,
      edits: [{ original: "A child asked a question.", replacement: "A child raised a hand." }] }),
    reply,
  ], { previousRunId: oldDraft.id })
  assert.equal(accepted.changes[1].evidence[0].sourceId, accepted.changes[0].id)
  assert.equal((await apply(accepted, [...accepted.changes].reverse())).status, 200)
  assert.equal((await apply(accepted, [...accepted.changes].reverse())).status, 200)
  assert.equal((await api("GET", `/characters/${character.id}`)).data.appearance, "Black coat")
  assert.equal((await api("POST", `/ai/agent/${accepted.id}/apply`, { novelId, op: "undo" })).status, 200)
  assert.equal((await api("GET", `/characters/${character.id}`)).data.appearance, "")
  const { data: disposable } = await api("POST", "/characters", { novelId, name: "Extra" })
  const deletion = await agentRun("Delete the Extra character card", [
    tool("read", { kind: "character", id: disposable.id }),
    tool("delete", { kind: "character", id: disposable.id }),
    reply,
  ], {})
  assert.equal((await api("GET", `/characters/${disposable.id}`)).status, 200)
  assert.equal((await apply(deletion, deletion.changes)).status, 200)
  assert.equal((await api("GET", `/characters/${disposable.id}`)).status, 404)
  assert.equal((await api("POST", `/ai/agent/${deletion.id}/apply`, { novelId, op: "undo" })).status, 200)
  assert.equal((await api("GET", `/characters/${disposable.id}`)).data.name, "Extra")

  const splitVolume = (await api("POST", "/volumes", { novelId, title: "Chapter operations fixture" })).data
  const fixtureChapter = async (title, content) =>
    (await api("POST", "/chapters", { novelId, volumeId: splitVolume.id, title, content })).data
  const readSaved = id => tool("read", { kind: "chapter", id })
  const getChapter = async id => (await api("GET", `/chapters/${id}`)).data
  const orderedChapters = async () => (await api("GET", `/novels/${novelId}/tree`)).data.volumes
    .find(volume => volume.id === splitVolume.id).chapters.map(chapter => chapter.id)
  const head = "<p>The valley stayed quiet.</p>"
  const tail = "<p><strong>The bell</strong> rang at dawn.</p><blockquote><p>A new road.</p></blockquote>"
  const whole = head + "\n" + tail + "<p></p>"
  const splitSource = await fixtureChapter("Original split source", whole)
  const following = await fixtureChapter("Following chapter", "<p>Another day.</p>")
  await agentRun("拆章：这个技能能做什么？只解释。", [
    (_messages, tools) => {
      assert.ok(tools.some(tool => tool.name === "edit_prose"))
      assert.ok(tools.some(tool => tool.name === "split_chapter"))
      return reply
    },
  ])
  const routed = await agentRun("拆章：从钟响那段开始另起一章", [
    (messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), ["search", "read", "split_chapter"])
      assert.match(messages[0].content[0].text, /split_chapter/)
      return readSaved(splitSource.id)
    },
    tool("edit_prose", {
      id: splitSource.id, mode: "patch", instruction: "Wrong tool",
      edits: [{ original: "The valley stayed quiet.", replacement: "Wrong change." }],
    }),
    (messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), ["search", "read", "split_chapter"])
      assert.equal(JSON.parse(messages.findLast(message => message.role === "tool").content[0].text).error.code, "TOOL_NOT_ALLOWED")
      return tool("split_chapter", { id: splitSource.id, anchor: "The bell rang", destination: { kind: "new", title: "Scoped split" } })
    },
    reply,
  ], { chapterOperation: "split_chapter" })
  assert.equal(routed.steps.find(step => step.tool === "edit_prose").status, "error")
  assert.equal(routed.incomplete, undefined)
  assert.equal(routed.changes.length, 1)
  assert.equal(routed.changes[0].chapterSplit.title, "Scoped split")
  assert.equal((await getChapter(splitSource.id)).content, whole)

  const splitRun = await agentRun("Split the original chapter at the bell", [
    readSaved(splitSource.id),
    tool("split_chapter", { id: splitSource.id, anchor: "The bell rang", destination: { kind: "new", title: "The bell" } }),
    reply,
  ])
  assert.equal(splitRun.changes.length, 1)
  assert.deepEqual(await orderedChapters(), [splitSource.id, following.id])
  const splitSelection = { id: splitRun.changes[0].id }
  const splitEndpoint = `/ai/agent/${splitRun.id}/apply`
  const applySplit = selections => api("POST", splitEndpoint, { novelId, selections })
  assert.equal((await applySplit([{ ...splitSelection, fields: ["content"] }])).status, 400)
  assert.equal((await applySplit([splitSelection, { id: "missing-change" }])).status, 400)
  assert.equal((await getChapter(splitSource.id)).content, whole)
  assert.deepEqual(await orderedChapters(), [splitSource.id, following.id])
  const committedSplit = await applySplit([splitSelection])
  assert.equal(committedSplit.status, 200)
  const secondHalfId = committedSplit.data.changes[0].chapterSplit.saved.id
  assert.deepEqual(await orderedChapters(), [splitSource.id, secondHalfId, following.id])
  assert.equal((await getChapter(splitSource.id)).content + (await getChapter(secondHalfId)).content, whole)
  assert.equal((await applySplit([splitSelection])).status, 200)
  assert.equal((await undo(splitRun)).status, 200)
  assert.deepEqual(await orderedChapters(), [splitSource.id, following.id])
  assert.equal((await getChapter(splitSource.id)).content, whole)

  const existingTail = await fixtureChapter("Existing second half", "<p>Carryover.</p>" + tail)
  const requestRepair = () => agentRun("Finish the split using the existing second half", [
    readSaved(splitSource.id), readSaved(existingTail.id),
    tool("split_chapter", { id: splitSource.id, anchor: "The bell rang", destination: { kind: "existing", id: existingTail.id } }),
    reply,
  ])
  const staleRepair = await requestRepair()
  assert.equal((await api("POST", `/chapters/${existingTail.id}/move`, { orderIndex: 0 })).status, 200)
  assert.equal((await apply(staleRepair, staleRepair.changes)).status, 409)
  assert.equal((await getChapter(splitSource.id)).content, whole)
  const repair = await requestRepair()
  assert.equal((await apply(repair, repair.changes)).status, 200)
  assert.deepEqual(await orderedChapters(), [splitSource.id, existingTail.id, following.id])
  assert.equal((await getChapter(splitSource.id)).content, head)
  assert.equal((await getChapter(existingTail.id)).content, existingTail.content)
  assert.equal((await undo(repair)).status, 200)
  assert.equal((await getChapter(splitSource.id)).content, whole)
  assert.deepEqual(await orderedChapters(), [existingTail.id, splitSource.id, following.id])

  const move = await agentRun("Move and rename the existing second half", [
    readSaved(existingTail.id), readSaved(following.id),
    tool("move_chapter", { id: existingTail.id, anchorId: following.id, placement: "after", title: "Moving chapter" }),
    reply,
  ])
  assert.equal((await apply(move, move.changes)).status, 200)
  assert.deepEqual(await orderedChapters(), [splitSource.id, following.id, existingTail.id])
  assert.equal((await getChapter(existingTail.id)).title, "Moving chapter")
  assert.equal((await undo(move)).status, 200)
  assert.deepEqual(await orderedChapters(), [existingTail.id, splitSource.id, following.id])
  const otherVolume = (await api("POST", "/volumes", { novelId, title: "Move destination fixture" })).data
  const crossAnchor = (await api("POST", "/chapters", { novelId, volumeId: otherVolume.id, title: "Cross-volume anchor" })).data
  const crossMove = await agentRun("Move chapter: Move the second half to the other volume", [
    (_messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), ["search", "read", "move_chapter"])
      return readSaved(existingTail.id)
    }, readSaved(crossAnchor.id),
    tool("move_chapter", { id: existingTail.id, anchorId: crossAnchor.id, placement: "after" }), reply,
  ], { chapterOperation: "move_chapter" })
  assert.equal((await apply(crossMove, crossMove.changes)).status, 200)
  assert.deepEqual(await orderedChapters(), [splitSource.id, following.id])
  assert.equal((await getChapter(existingTail.id)).volumeId, otherVolume.id)
  assert.equal((await getChapter(existingTail.id)).orderIndex, 1)
  assert.equal((await undo(crossMove)).status, 200)
  assert.deepEqual(await orderedChapters(), [existingTail.id, splitSource.id, following.id])
  const rename = await agentRun("重命名章节：改名为 Second half renamed", [
    (_messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), ["search", "read", "rename_chapter"])
      return readSaved(existingTail.id)
    }, tool("rename_chapter", { id: existingTail.id, title: "Second half renamed" }), reply,
  ], { chapterOperation: "rename_chapter" })
  assert.equal((await apply(rename, rename.changes)).status, 200)
  assert.equal((await getChapter(existingTail.id)).title, "Second half renamed")
  assert.deepEqual(await orderedChapters(), [existingTail.id, splitSource.id, following.id])
  assert.equal((await undo(rename)).status, 200)
  const reviseSecondHalf = tool("edit_prose", { id: existingTail.id, mode: "patch", instruction: "Change the first sentence",
    edits: [{ original: "Carryover.", replacement: "A revised opening." }] })
  const renameSecondHalf = tool("rename_chapter", { id: existingTail.id, title: "New title and prose" })
  for (const operations of [[reviseSecondHalf, renameSecondHalf], [renameSecondHalf, reviseSecondHalf]]) {
    const rewriteAndRename = await agentRun("Revise and rename the second half", [readSaved(existingTail.id), ...operations, reply])
    assert.equal(rewriteAndRename.incomplete, undefined)
    assert.equal(rewriteAndRename.changes.length, 2)
    assert.equal((await apply(rewriteAndRename, rewriteAndRename.changes)).status, 200)
    assert.equal((await getChapter(existingTail.id)).title, "New title and prose")
    assert.match((await getChapter(existingTail.id)).content, /A revised opening\./)
    assert.equal((await undo(rewriteAndRename)).status, 200)
    assert.equal((await getChapter(existingTail.id)).content, existingTail.content)
    assert.equal((await getChapter(existingTail.id)).title, existingTail.title)
  }
  const separateVolume = (await api("POST", "/volumes", { novelId, title: "Rename undo destination" })).data
  const chapterBeforeMove = (await api("POST", "/chapters", { novelId, volumeId: otherVolume.id, title: "Shared chapter title" })).data
  const destinationChapter = (await api("POST", "/chapters", { novelId, volumeId: separateVolume.id, title: chapterBeforeMove.title })).data
  const renameBeforeMove = await agentRun("Rename this chapter before moving it", [
    readSaved(chapterBeforeMove.id), tool("rename_chapter", { id: chapterBeforeMove.id, title: "Temporary chapter title" }), reply,
  ])
  assert.equal((await apply(renameBeforeMove, renameBeforeMove.changes)).status, 200)
  assert.equal((await api("POST", `/chapters/${chapterBeforeMove.id}/move`, { volumeId: separateVolume.id })).status, 200)
  assert.equal((await undo(renameBeforeMove)).status, 409)
  assert.equal((await getChapter(chapterBeforeMove.id)).title, "Temporary chapter title")
  assert.equal((await api("PATCH", `/chapters/${destinationChapter.id}`, { title: "Free the original title" })).status, 200)
  assert.equal((await undo(renameBeforeMove)).status, 200)
  assert.equal((await getChapter(chapterBeforeMove.id)).volumeId, separateVolume.id)
  assert.equal((await getChapter(chapterBeforeMove.id)).title, chapterBeforeMove.title)
  const removeChapter = id => agentRun("Delete chapter: Delete this saved chapter", [
    (_messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), ["search", "read", "delete_chapter"])
      return readSaved(id)
    }, tool("delete_chapter", { id }), reply,
  ], { chapterOperation: "delete_chapter" })
  const deleteRun = await removeChapter(existingTail.id)
  assert.equal((await apply(deleteRun, deleteRun.changes)).status, 200)
  assert.equal((await api("GET", `/chapters/${existingTail.id}`)).status, 404)
  assert.equal((await undo(deleteRun)).status, 200)
  assert.equal((await getChapter(existingTail.id)).content, existingTail.content)
  assert.deepEqual(await orderedChapters(), [existingTail.id, splitSource.id, following.id])
  const outdatedDelete = await removeChapter(existingTail.id)
  const linkedBlueprint = (await api("PATCH", `/chapters/${existingTail.id}/blueprint`, { goal: "A linked blueprint" })).data
  const linkedVersion = (await api("POST", `/chapters/${existingTail.id}/versions`, {
    expectedUpdatedAt: (await getChapter(existingTail.id)).updatedAt,
  })).data
  const linkedArchive = (await api("POST", "/archives", {
    novelId, chapterId: existingTail.id, chapterSummary: "Keep this archive",
  })).data
  const linkedSession = (await api("POST", "/chat/sessions", {
    novelId, chapterId: existingTail.id, title: "Keep this conversation",
  })).data
  const linkedForeshadow = (await api("POST", "/foreshadows", {
    novelId, title: "Keep both links", plantedChapterId: existingTail.id, payoffChapterId: splitSource.id,
  })).data
  const previewAfterLinkedChapter = (mentions = []) => api("POST", "/ai/context", {
    novelId, chapterId: crossAnchor.id, context: { includeArchives: true, contextBudget: 0 }, mentions,
  })
  assert.match((await previewAfterLinkedChapter()).data.text, /Keep this archive/)
  assert.equal((await apply(outdatedDelete, outdatedDelete.changes)).status, 409)
  const batchDelete = await agentRun("Delete these three saved chapters", [
    readSaved(existingTail.id), tool("delete_chapter", { id: existingTail.id }),
    readSaved(splitSource.id), tool("delete_chapter", { id: splitSource.id }),
    readSaved(following.id), tool("delete_chapter", { id: following.id }),
    reply,
  ], { chapterOperation: "delete_chapter" })
  const [linked, firstDelete, secondDelete] = batchDelete.changes
  assert.equal(batchDelete.changes.length, 3)
  assert.equal(batchDelete.incomplete, undefined)
  assert.deepEqual(linked.chapterDirectory.impact, {
    blueprint: { id: linkedBlueprint.id, updatedAt: linkedBlueprint.updatedAt },
    versions: [linkedVersion.id], archives: [linkedArchive.id], sessions: [linkedSession.id],
    planted: [linkedForeshadow.id], payoff: [],
  })
  assert.equal((await apply(batchDelete, [secondDelete])).status, 200)
  assert.equal((await apply(batchDelete, [firstDelete, linked])).status, 200)
  assert.deepEqual(await orderedChapters(), [])
  const getLinkedSession = async () => (await api("GET", `/chat/sessions?novelId=${novelId}`)).data.items.find(item => item.id === linkedSession.id)
  const getLinkedArchive = async () => (await api("GET", `/archives?novelId=${novelId}`)).data.items.find(item => item.id === linkedArchive.id)
  const linkedForeshadowRoute = `/foreshadows/${linkedForeshadow.id}`
  assert.equal((await getLinkedArchive()).chapterId, null)
  assert.equal((await getLinkedArchive()).chapterSummary, "Keep this archive")
  const explicitArchive = [{ type: "archive", id: linkedArchive.id, label: linkedArchive.chapterTitle }]
  assert.doesNotMatch((await previewAfterLinkedChapter()).data.text, /Keep this archive/)
  assert.match((await previewAfterLinkedChapter(explicitArchive)).data.text, /未关联章节.*Keep this archive/)
  const readDetachedArchive = await agentRun("Read the referenced archive", [
    tool("read", { kind: "archive", id: linkedArchive.id }),
    messages => {
      const receipt = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
      assert.equal(receipt.chapterId, null)
      assert.equal(receipt.chapterSummary, "Keep this archive")
      return reply
    },
  ], { chapterId: crossAnchor.id, mentions: explicitArchive, context: { includeArchives: false } })
  assert.equal(readDetachedArchive.steps[0].status, "complete")
  assert.equal(readDetachedArchive.steps[0].targets, undefined)
  assert.equal((await getLinkedSession()).chapterId, null)
  assert.equal((await api("GET", linkedForeshadowRoute)).data.plantedChapterId, null)
  assert.equal((await api("GET", linkedForeshadowRoute)).data.payoffChapterId, null)
  assert.equal((await api("PATCH", linkedForeshadowRoute, { plantedChapterId: crossAnchor.id, notes: "Edited after deletion" })).status, 200)
  assert.equal((await undo(batchDelete)).status, 409)
  assert.deepEqual(await orderedChapters(), [])
  assert.equal((await api("GET", linkedForeshadowRoute)).data.plantedChapterId, crossAnchor.id)
  assert.equal((await api("PATCH", linkedForeshadowRoute, { plantedChapterId: null })).status, 200)
  assert.equal((await undo(batchDelete)).status, 200)
  assert.deepEqual(await orderedChapters(), [existingTail.id, splitSource.id, following.id])
  assert.deepEqual((await api("GET", `/chapters/${existingTail.id}/blueprint`)).data, linkedBlueprint)
  assert.equal((await api("GET", `/chapters/${existingTail.id}/versions/${linkedVersion.id}`)).data.content, existingTail.content)
  assert.equal((await getLinkedArchive()).chapterId, existingTail.id)
  assert.equal((await getLinkedArchive()).status, "stale")
  assert.doesNotMatch((await previewAfterLinkedChapter()).data.text, /Keep this archive/)
  assert.match((await previewAfterLinkedChapter(explicitArchive)).data.text, /Keep this archive/)
  assert.equal((await getLinkedSession()).chapterId, existingTail.id)
  const restoredForeshadow = (await api("GET", linkedForeshadowRoute)).data
  assert.equal(restoredForeshadow.plantedChapterId, existingTail.id)
  assert.equal(restoredForeshadow.payoffChapterId, splitSource.id)
  assert.equal(restoredForeshadow.notes, "Edited after deletion")
  const partialDelete = await agentRun("Delete these two saved chapters", [
    readSaved(splitSource.id), tool("delete_chapter", { id: splitSource.id }),
    readSaved(following.id), tool("delete_chapter", { id: following.id }), reply,
  ])
  const [firstPartialDelete, remainingDelete] = partialDelete.changes
  assert.equal((await apply(partialDelete, [firstPartialDelete])).status, 200)
  assert.equal((await undo(partialDelete)).status, 200)
  assert.equal((await apply(partialDelete, [remainingDelete])).status, 200)
  assert.deepEqual(await orderedChapters(), [existingTail.id, splitSource.id])
  assert.equal((await undo(partialDelete)).status, 200)
  assert.deepEqual(await orderedChapters(), [existingTail.id, splitSource.id, following.id])
  const backupSplit = await requestRepair()
  const removedForBackup = (await api("POST", "/chapters", {
    novelId, volumeId: otherVolume.id, title: "Deleted chapter in backup", content: "<p>Restore me.</p>",
  })).data
  const versionForBackup = await api("POST", `/chapters/${removedForBackup.id}/versions`, {
    expectedUpdatedAt: removedForBackup.updatedAt,
  })
  assert.equal(versionForBackup.status, 201)
  assert.equal((await api("PATCH", `/chapters/${removedForBackup.id}/blueprint`, { goal: "Restore this blueprint" })).status, 200)
  assert.equal((await api("POST", "/chat/sessions", {
    novelId, chapterId: removedForBackup.id, title: "Restore this conversation link",
  })).status, 201)
  const backupDeletion = await removeChapter(removedForBackup.id)
  assert.equal((await apply(backupDeletion, backupDeletion.changes)).status, 200)

  const pairVolume = (await api("POST", "/volumes", { novelId, title: "Paired operations fixture" })).data
  const pairChapter = async (title, content) =>
    (await api("POST", "/chapters", { novelId, volumeId: pairVolume.id, title, content })).data
  const firstPair = await pairChapter("First pair chapter", head + tail)
  const secondPair = await pairChapter("Second pair chapter", "<p>Wind at the window.</p><p>Then a knock.</p>")
  const thirdPair = await pairChapter("Third pair chapter", "<p>Final chapter.</p>")
  const pairOrder = async () => (await api("GET", `/novels/${novelId}/tree`)).data.volumes
    .find(volume => volume.id === pairVolume.id).chapters.map(chapter => chapter.id)
  const mergePair = (secondId = secondPair.id) => agentRun("Merge chapters: Join the first two chapters", [
    (_messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), ["search", "read", "merge_chapters"])
      return readSaved(firstPair.id)
    }, readSaved(secondId),
    tool("merge_chapters", { id: firstPair.id, secondId, title: "Combined pair" }), reply,
  ], { chapterOperation: "merge_chapters" })
  const nonAdjacentMerge = await mergePair(thirdPair.id)
  assert.equal(nonAdjacentMerge.changes.length, 0)
  assert.equal(nonAdjacentMerge.incomplete, 1)
  const merge = await mergePair()
  assert.equal(merge.changes.length, 1)
  assert.deepEqual(await pairOrder(), [firstPair.id, secondPair.id, thirdPair.id])
  assert.equal((await apply(merge, merge.changes)).status, 200)
  assert.deepEqual(await pairOrder(), [firstPair.id, thirdPair.id])
  assert.equal((await getChapter(firstPair.id)).content, firstPair.content + secondPair.content)
  assert.equal((await getChapter(firstPair.id)).title, "Combined pair")
  assert.equal((await undo(merge)).status, 200)
  assert.deepEqual(await pairOrder(), [firstPair.id, secondPair.id, thirdPair.id])
  assert.equal((await getChapter(firstPair.id)).content, firstPair.content)
  assert.equal((await getChapter(secondPair.id)).content, secondPair.content)

  const earlyMerge = await mergePair()
  await api("PATCH", `/chapters/${secondPair.id}/blueprint`, { goal: "Linked data must survive." })
  assert.equal((await apply(earlyMerge, earlyMerge.changes)).status, 409)
  assert.deepEqual((await mergePair()).changes[0].chapterPair.blockers, ["章纲"])
  assert.deepEqual(await pairOrder(), [firstPair.id, secondPair.id, thirdPair.id])

  const movePair = () => agentRun("跨章移动段落：把第一章最后两段放到敲门前", [
    (_messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), ["search", "read", "move_chapter_blocks"])
      return readSaved(firstPair.id)
    }, readSaved(secondPair.id),
    tool("move_chapter_blocks", { id: firstPair.id, secondId: secondPair.id, range: { edge: "end", count: 2 },
      insert: { anchor: "Then a knock.", placement: "before" } }), reply,
  ], { chapterOperation: "move_chapter_blocks" })
  const transfer = await movePair()
  assert.equal((await api("POST", `/ai/agent/${transfer.id}/apply`, {
    novelId, selections: [{ id: transfer.changes[0].id }, { id: "missing-change" }],
  })).status, 400)
  assert.equal((await getChapter(firstPair.id)).content, firstPair.content)
  assert.equal((await getChapter(secondPair.id)).content, secondPair.content)
  assert.equal((await apply(transfer, transfer.changes)).status, 200)
  assert.equal((await getChapter(firstPair.id)).content, head)
  assert.equal((await getChapter(secondPair.id)).content, "<p>Wind at the window.</p>" + tail + "<p>Then a knock.</p>")
  assert.deepEqual(await pairOrder(), [firstPair.id, secondPair.id, thirdPair.id])
  assert.equal((await undo(transfer)).status, 200)
  assert.equal((await getChapter(firstPair.id)).content, firstPair.content)
  assert.equal((await getChapter(secondPair.id)).content, secondPair.content)
  const staleTransfer = await movePair()
  await api("PATCH", `/chapters/${secondPair.id}`, { content: secondPair.content + "<p>Author addition.</p>" })
  assert.equal((await apply(staleTransfer, staleTransfer.changes)).status, 409)
  assert.equal((await getChapter(firstPair.id)).content, firstPair.content)
  const consumedPair = await pairChapter("Second chapter of backup merge", "<p>Restore this chapter after import.</p>")
  const pairBackupMerge = await agentRun("Merge chapters: Join the backup pair", [
    readSaved(thirdPair.id), readSaved(consumedPair.id),
    tool("merge_chapters", { id: thirdPair.id, secondId: consumedPair.id, title: "Backup merge" }), reply,
  ])
  assert.equal((await apply(pairBackupMerge, pairBackupMerge.changes)).status, 200)

  const batchVolume = (await api("POST", "/volumes", { novelId, title: "Batch repair fixture" })).data
  const land = "<p>They crossed the hills.</p>"
  const landTail = "<p><em>Riverside.</em></p><p>Marsh berries.</p>"
  const secondTail = "<p>The bridge opened.</p><p>A new road waited.</p>"
  const batchFixtures = [
    ["Chapter 1 · Leaving", land + "\n" + landTail + "<p></p>"],
    ["Chapter 2 · River", "<p>From the road.</p>" + landTail],
    ["Chapter 2 · Bridge", head + secondTail],
    ["Chapter 3 · Departure", "<p>The group left.</p>"],
    ["Chapter 3 · Crossing", "<p>It had been a quiet day.</p>" + secondTail],
  ]
  const batchChapters = []
  for (const [title, content] of batchFixtures) {
    batchChapters.push((await api("POST", "/chapters", { novelId, volumeId: batchVolume.id, title, content })).data)
  }
  const [landSource, landCopy, bridgeSource, departure, bridgeCopy] = batchChapters
  const batchArgs = {
    changes: [
      { id: landSource.id, duplicateTailIn: landCopy.id },
      { id: bridgeSource.id, duplicateTailIn: bridgeCopy.id, title: "Chapter 3 · Bridge" },
      { id: bridgeCopy.id, title: "Chapter 4 · Crossing" },
      { id: departure.id, title: "Chapter 5 · Departure", summary: "The group departs." },
    ],
    moves: [{ id: bridgeCopy.id, anchorId: departure.id, placement: "before" }],
  }
  const batchText = "批量整理章节：完成两处拆章并整理顺序和章名"
  const runBatch = (args, retryInvalidArgs = false) => agentRun(batchText, [
    (_messages, tools) => {
      assert.deepEqual(tools.map(tool => tool.name), ["search", "read", "organize_chapters"])
      return readSaved(landSource.id)
    },
    ...batchChapters.slice(1).map(chapter => readSaved(chapter.id)),
    ...(retryInvalidArgs ? [
      tool("organize_chapters", { ...args, reason: "Earlier discussion" }),
      messages => {
        const receipt = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
        assert.equal(receipt.error.code, "INVALID_ARGUMENTS")
        return tool("organize_chapters", args)
      },
    ] : [tool("organize_chapters", args)]),
    reply,
  ], { chapterOperation: "organize_chapters" })
  const batchState = async () => (await api("GET", `/novels/${novelId}/tree`)).data.volumes
    .find(volume => volume.id === batchVolume.id).chapters.map(({ id, title, content, summary }) => ({ id, title, content, summary }))
  const beforeBatch = await batchState()
  const notDuplicated = await runBatch({ changes: [{ id: landSource.id, duplicateTailIn: departure.id }], moves: [] })
  assert.equal(notDuplicated.changes.length, 0)
  const organized = await runBatch(batchArgs, true)
  assert.equal(organized.incomplete, undefined)
  assert.equal(organized.changes.length, 1)
  assert.deepEqual(organized.changes[0].chapterBatch.entries.filter(entry => entry.removedBlocks).map(entry => entry.removedBlocks), [2, 2])
  assert.deepEqual(await batchState(), beforeBatch)

  assert.equal((await apply(organized, organized.changes)).status, 200)
  const afterBatch = await batchState()
  assert.deepEqual(afterBatch.map(chapter => chapter.id), [landSource.id, landCopy.id, bridgeSource.id, bridgeCopy.id, departure.id])
  assert.deepEqual(afterBatch.map(chapter => chapter.title), [landSource.title, landCopy.title, "Chapter 3 · Bridge", "Chapter 4 · Crossing", "Chapter 5 · Departure"])
  assert.deepEqual(afterBatch.map(chapter => chapter.content), [land, landCopy.content, head, bridgeCopy.content, departure.content])
  assert.equal(afterBatch.at(-1).summary, "The group departs.")
  assert.equal((await undo(organized)).status, 200)
  assert.deepEqual(await batchState(), beforeBatch)
  const staleBatch = await runBatch(batchArgs)
  await api("PATCH", `/chapters/${landCopy.id}`, { content: "<p>Changed by the author.</p>" })
  assert.equal((await apply(staleBatch, staleBatch.changes)).status, 409)
  assert.equal((await getChapter(landSource.id)).content, landSource.content)
  assert.equal((await getChapter(departure.id)).title, departure.title)

  await api("PATCH", `/chapters/${landCopy.id}`, { content: landCopy.content })
  const appendedTransition = "The sun was already high."
  const extended = await agentRun("批量整理章节：两处截尾，补过渡，再填写摘要", [
    tool("organize_chapters", {
      changes: [{ id: landSource.id, duplicateTailIn: landCopy.id }, { id: departure.id, title: "Chapter 5 · Departure" }],
      moves: [{ id: bridgeCopy.id, anchorId: departure.id, placement: "before" }],
    }),
    tool("organize_chapters", { changes: [
      { id: bridgeSource.id, duplicateTailIn: bridgeCopy.id },
      { id: landSource.id, transition: { edge: "end", text: appendedTransition } },
    ] }),
    readSaved(landSource.id),
    messages => {
      const receipts = messages.filter(message => message.role === "tool").map(message => JSON.parse(message.content[0].text))
      assert.equal(receipts[0].changeId, receipts[1].changeId)
      assert.equal(receipts.at(-1).content, land + "<p>" + appendedTransition + "</p>")
      assert.equal(receipts.at(-1).pendingBatch, true)
      return tool("organize_chapters", { changes: [{ id: landSource.id, summary: "They crossed the hills before noon." }] })
    },
    reply,
  ])
  assert.equal(extended.incomplete, undefined)
  assert.equal(extended.changes.length, 1)
  assert.equal((await apply(extended, extended.changes)).status, 200)
  assert.equal((await getChapter(landSource.id)).content, land + "<p>" + appendedTransition + "</p>")
  assert.equal((await getChapter(bridgeSource.id)).content, head)
  assert.equal((await getChapter(landSource.id)).summary, "They crossed the hills before noon.")
  assert.equal((await undo(extended)).status, 200)
  assert.deepEqual(await batchState(), beforeBatch)

  const mixedRecovery = await agentRun("删掉《Leaving》与《River》重复的章尾，把《River》首句的 road 改成 harbor，并填写它的摘要", [
    readSaved(landSource.id),
    readSaved(landCopy.id),
    tool("edit_prose", { id: landSource.id, mode: "patch", instruction: "Delete the duplicated ending",
      edits: [{ original: "Riverside.\nMarsh berries.", replacement: "" }] }),
    messages => {
      const receipt = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
      assert.equal(receipt.error.code, "PATCH_NOT_LOCATED")
      assert.deepEqual(receipt.forDuplicatedTail.changes, [{ id: landSource.id, duplicateTailIn: landCopy.id }])
      return tool("edit_prose", { id: landCopy.id, mode: "patch", instruction: "Correct one word",
        edits: [{ original: "From the road.", replacement: "From the harbor." }] })
    },
    readSaved(landCopy.id),
    messages => {
      const receipt = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
      assert.match(receipt.content, /From the harbor\./)
      return tool("organize_chapters", { changes: [
        { id: landSource.id, duplicateTailIn: landCopy.id },
        { id: landCopy.id, summary: "The party left from the harbor." },
      ] })
    },
    tool("edit_prose", { id: landCopy.id, mode: "patch", instruction: "Adjust the punctuation in the same draft",
      edits: [{ original: "From the harbor.", replacement: "From the harbor!" }] }),
    reply,
  ])
  assert.equal(mixedRecovery.incomplete, undefined)
  assert.deepEqual(mixedRecovery.changes.map(change => change.state), ["rejected", "pending"])
  assert.equal((await apply(mixedRecovery, mixedRecovery.changes.filter(change => change.state === "pending"))).status, 200)
  assert.equal((await getChapter(landSource.id)).content, land)
  assert.equal((await getChapter(landCopy.id)).content, landCopy.content.replace("From the road.", "From the harbor!"))
  assert.equal((await getChapter(landCopy.id)).summary, "The party left from the harbor.")
  assert.equal((await undo(mixedRecovery)).status, 200)
  assert.deepEqual(await batchState(), beforeBatch)

  const outlineTarget = tool("write", { items: [{ kind: "blueprint", id: landSource.id, sourceChapterId: landSource.id,
    fields: { goal: "Show the party crossing the hills before noon." } }] })
  const outlineAfterTrim = await agentRun("截去重复章尾，并根据修改后的原章填写章纲", [
    tool("organize_chapters", { changes: [{ id: landSource.id, duplicateTailIn: landCopy.id }] }),
    outlineTarget,
    messages => {
      const receipt = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
      assert.deepEqual(receipt.items[0].nextRead, { kind: "chapter", id: landSource.id, offset: 0 })
      return tool("read", { kind: "chapter", id: landSource.id, offset: 8 })
    },
    messages => {
      const receipt = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
      assert.equal(receipt.nextOffset, 0)
      return tool("read", { kind: "chapter", id: landSource.id, offset: 0, limit: 12 })
    },
    messages => {
      const receipt = JSON.parse(messages.findLast(message => message.role === "tool").content[0].text)
      assert.equal(receipt.contentTotal, land.length)
      assert.equal(receipt.nextOffset, null)
      return outlineTarget
    },
    reply,
  ])
  assert.equal(outlineAfterTrim.incomplete, undefined)
  assert.deepEqual(outlineAfterTrim.changes.map(change => change.kind), ["chapter", "blueprint"])
  assert.equal((await apply(outlineAfterTrim, outlineAfterTrim.changes)).status, 200)
  assert.equal((await getChapter(landSource.id)).content, land)
  assert.equal((await api("GET", `/chapters/${landSource.id}/blueprint`)).data.goal, "Show the party crossing the hills before noon.")
  assert.equal((await undo(outlineAfterTrim)).status, 200)

  const richText = '<ul><li><p>One</p><ul><li><p>Nested</p></li></ul></li></ul><blockquote><p>Quote</p></blockquote><hr>'
  const original = richText + "<p>She  paused.</p><p>End.</p>"
  const revised = richText + "<p>She paused.</p><p>New ending.</p>"
  const diff = diffBlocks(original, revised)
  assert.equal(diff.items.length, 2)
  assert.equal(applyBlockDiff(original, diff, [diff.items[0].id]), richText + "<p>She paused.</p><p>End.</p>")

  await checkReviewRegressions({ api, call, dbPath, agentRun, tool, reply, scriptedReplies })

  await checkWriting({ api, call, dbPath, agentRun, tool, async restart() {
    const fresh = await import(pathToFileURL(path.join(root, "dist", "host.js")).href + "?writing-restart")
    fresh.apply(ctx)
    handler = fresh.createHttpHandler(ctx)
  } })

  const deletedCard = (await api("POST", "/characters", { novelId, name: "Deleted before backup" })).data
  const cardDeletion = await agentRun("Delete this character", [
    tool("read", { kind: "character", id: deletedCard.id }),
    tool("delete", { kind: "character", id: deletedCard.id }), reply,
  ])
  assert.equal((await apply(cardDeletion, cardDeletion.changes)).status, 200)
  await checkBackups({
    call, api, dbPath, novelId, chapter, qaVolume, archive, session, attemptedAgain, scriptedReplies,
    chapterOperations: { cardDeletion, backupSplit, backupDeletion, pairBackupMerge },
    async restart() {
      const freshHost = await import(`${pathToFileURL(path.join(root, "dist", "host.js")).href}?restart-after-restore`)
      freshHost.apply(ctx)
      handler = freshHost.createHttpHandler(ctx)
    },
  })

  console.log(`[dsh-yanfield] smoke ok (${payload.items.length} novels, volumes, archives, settings restart, model sync, session retry, local edits, blueprint pagination, candidate revisions, stale review, source evidence, partial apply and undo)`)
} finally {
  try {
    await rm(dir, { recursive: true, force: true })
  } catch {
    // Windows 上 SQLite 句柄要等进程退出才放开，临时目录留着无妨。
  }
}
