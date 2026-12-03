/** M4.2 smoke: narrative derivation, scene-pack visibility, board updates, and AI context handoff. */
import http from "node:http"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import assert from "node:assert/strict"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-m42-"))
let lastMessages = []
const mock = http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/v1/chat/completions") {
    let raw = ""
    req.on("data", (chunk) => { raw += chunk })
    req.on("end", () => {
      lastMessages = JSON.parse(raw || "{}").messages || []
      res.setHeader("content-type", "text/event-stream")
      res.write('data: {"choices":[{"delta":{"content":"scene-pack reply"},"finish_reason":null}]}\n\n')
      res.write('data: [DONE]\n\n')
      res.end()
    })
    return
  }
  res.statusCode = 404
  res.end("not found")
})
await new Promise((resolve) => mock.listen(0, "127.0.0.1", resolve))
const mockPort = mock.address().port

const child = spawn(process.execPath, [path.join(root, "dist", "standalone", "server.mjs")], {
  env: { ...process.env, YANFIELD_DB_PATH: path.join(dir, "m42.db"), YANFIELD_PORT: "0", DEEPSEEK_API_KEY: "" },
  stdio: ["ignore", "pipe", "pipe"],
})
let stdout = ""
let stderr = ""
child.stdout.on("data", (chunk) => { stdout += String(chunk) })
child.stderr.on("data", (chunk) => { stderr += String(chunk) })
const ready = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`M4.2 server not ready\n${stdout}\n${stderr}`)), 30000)
  const check = () => {
    for (const line of stdout.split(/\r?\n/)) {
      try {
        const parsed = JSON.parse(line)
        if (parsed.event === "yanfield-standalone-ready") { clearTimeout(timer); resolve(parsed); return }
      } catch { /* log line */ }
    }
  }
  child.stdout.on("data", check)
  check()
})
const base = `${ready.url}/yanfield/api`
const authHeaders = { "x-yanfield-token": ready.token }
const call = async (route, { method = "GET", body } = {}) => {
  const response = await fetch(base + route, {
    method,
    headers: { ...authHeaders, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let data = text
  if (text.startsWith("{") || text.startsWith("[")) {
    try { data = JSON.parse(text) } catch { data = text }
  }
  return { status: response.status, data, text }
}
const post = async (route, body) => {
  const result = await call(route, { method: "POST", body })
  if (result.status < 200 || result.status >= 300) throw new Error(`${route} ${result.status}: ${result.text}`)
  return result.data
}
const patch = async (route, body) => {
  const result = await call(route, { method: "PATCH", body })
  if (result.status < 200 || result.status >= 300) throw new Error(`${route} ${result.status}: ${result.text}`)
  return result.data
}
const get = async (route) => {
  const result = await call(route)
  if (result.status !== 200) throw new Error(`${route} ${result.status}: ${result.text}`)
  return result.data
}

let failed = false
try {
  const empty = await post("/novels", { title: "M4.2 empty" })
  const emptyOverview = await get(`/narrative?novelId=${empty.id}`)
  assert.deepEqual(emptyOverview.chapters, [])
  assert.deepEqual(emptyOverview.foreshadows, [])
  assert.deepEqual(emptyOverview.issues, [])

  const novel = await post("/novels", { title: "M4.2 叙事测试" })
  const other = await post("/novels", { title: "另一部作品" })
  const volumeA = await post("/volumes", { novelId: novel.id, title: "第一卷" })
  const volumeB = await post("/volumes", { novelId: novel.id, title: "第二卷" })
  const chapter1 = await post("/chapters", { novelId: novel.id, volumeId: volumeA.id, title: "第一章", content: "<p>阿岚来到旧港。</p>" })
  const chapter2 = await post("/chapters", { novelId: novel.id, volumeId: volumeB.id, title: "第二章", content: "<p>潮水留下新的痕迹。</p>" })
  const chapter3 = await post("/chapters", { novelId: novel.id, title: "未分卷章节", content: "<p>后文。</p>" })
  const otherChapter = await post("/chapters", { novelId: other.id, title: "外书章节" })
  await patch(`/chapters/${chapter1.id}/blueprint`, {
    goal: "让阿岚发现账本缺页", conflict: "潮汐与账本冲突", suspense: "high", twist: "low", targetWords: 1000,
  })
  await patch(`/chapters/${chapter2.id}/blueprint`, {
    goal: "在旧港寻找证词",
    scenes: [
      { id: "scene-1", title: "旧港重逢", summary: "阿岚与陈伯核对账本", purpose: "揭示线索", characters: ["阿岚", "Hidden", "Future", "Missing"], location: "旧港", emotion: "克制" },
      { id: "scene-2", title: "未来港", summary: "尚未揭示的地点", purpose: "预留", characters: [], location: "未来港", emotion: "紧张" },
    ],
    suspense: "medium", twist: "high", targetWords: 1200,
  })
  await post("/archives", {
    novelId: novel.id, chapterId: chapter1.id, chapterSummary: "第一章事实摘要", generatedBy: "manual",
    characterStates: [{ name: "阿岚", state: "持有旧账本", changes: "发现缺页" }],
    conflicts: [{ topic: "时间", detail: "潮汐时间待确认", status: "pending" }],
    timeline: [{ storyTime: "退潮时", event: "账本缺页" }],
  })
  await post("/characters", { novelId: novel.id, name: "阿岚", aliases: ["小岚"], identity: "渡口记账人", currentState: "在旧港", secrets: "角色秘密不应入包", aiVisible: true })
  await post("/characters", { novelId: novel.id, name: "Hidden", identity: "隐藏角色", aiVisible: false })
  await post("/characters", { novelId: novel.id, name: "Future", identity: "未来角色", aiVisible: true, revealAtChapter: 3 })
  await post("/locations", { novelId: novel.id, name: "旧港", aliases: ["码头"], summary: "退潮后的石阶", currentState: "水面下降", aiVisible: true })
  await post("/locations", { novelId: novel.id, name: "未来港", summary: "未来地点", aiVisible: true, revealAtChapter: 3 })
  await post("/world", { novelId: novel.id, title: "潮汐规则", summary: "退潮显信", importance: "high", aiVisible: true })
  await post("/world", { novelId: novel.id, title: "隐藏规则", summary: "不可见", importance: "high", aiVisible: false })
  await post("/world", { novelId: novel.id, title: "未来规则", summary: "尚未揭示", importance: "high", aiVisible: true, revealAtChapter: 3 })

  const active = await post("/foreshadows", { novelId: novel.id, title: "缺页伏笔", description: "账本少了一页", plantedChapterId: chapter1.id, payoffChapterId: chapter2.id, status: "planted", notes: "回收计划不应入包" })
  await post("/foreshadows", { novelId: novel.id, title: "已结伏笔", description: "已结", plantedChapterId: chapter1.id, payoffChapterId: chapter2.id, status: "paid" })
  await post("/foreshadows", { novelId: novel.id, title: "未来伏笔", description: "未来", plantedChapterId: chapter3.id, status: "planted" })
  await post("/foreshadows", { novelId: novel.id, title: "倒置伏笔", description: "回收早于埋设", plantedChapterId: chapter2.id, payoffChapterId: chapter1.id, status: "advanced" })
  await post("/foreshadows", { novelId: novel.id, title: "无回收章节", description: "状态不一致", status: "paid" })
  await post("/foreshadows", { novelId: novel.id, title: "无埋设章节", description: "推进无起点", status: "advanced" })
  const danglingChapter = await post("/chapters", { novelId: novel.id, volumeId: volumeB.id, title: "待删除章节" })
  const dangling = await post("/foreshadows", { novelId: novel.id, title: "悬空伏笔", description: "章节已删除", plantedChapterId: danglingChapter.id, status: "planted" })
  await call(`/chapters/${danglingChapter.id}`, { method: "DELETE" })

  const overview = await get(`/narrative?novelId=${novel.id}`)
  assert.deepEqual(overview.chapters.map((chapter) => chapter.id), [chapter1.id, chapter2.id, chapter3.id])
  assert.deepEqual(overview.chapters.map((chapter) => chapter.orderIndex), [0, 1, 2])
  assert.equal(overview.chapters[0].hasBlueprint, true)
  assert.equal(typeof overview.chapters[0].intensity, "number")
  assert.equal(overview.chapters[2].hasBlueprint, false)
  assert.equal(overview.chapters[2].intensity, null)
  assert.equal(overview.chapters[0].conflictCount, 1)
  const activeRow = overview.foreshadows.find((item) => item.id === active.id)
  assert.equal(activeRow.span, 1)
  assert.equal(activeRow.hasValidEndpoints, true)
  const danglingRow = overview.foreshadows.find((item) => item.id === dangling.id)
  assert.equal(danglingRow.plantedOrder, null)
  assert.equal(danglingRow.hasValidEndpoints, false)
  for (const code of ["missing-planted-chapter", "payoff-before-planted", "paid-without-payoff", "advanced-without-planted"]) {
    assert.ok(overview.issues.some((issue) => issue.code === code), `missing issue ${code}`)
  }

  const moved = await patch(`/foreshadows/${active.id}`, { status: "advanced", expectedUpdatedAt: active.updatedAt })
  assert.equal(moved.status, "advanced")
  const stale = await call(`/foreshadows/${active.id}`, { method: "PATCH", body: { status: "paid", expectedUpdatedAt: active.updatedAt } })
  assert.equal(stale.status, 409)
  const invalidStatus = await call(`/foreshadows/${active.id}`, { method: "PATCH", body: { status: "invalid" } })
  assert.equal(invalidStatus.status, 400)

  const pack = await get(`/narrative/scene-pack?novelId=${novel.id}&chapterId=${chapter2.id}`)
  assert.equal(pack.chapterTitle, chapter2.title)
  assert.equal(pack.scenes.length, 2)
  assert.ok(pack.entries.some((entry) => entry.kind === "character" && entry.title === "阿岚"))
  assert.ok(pack.entries.some((entry) => entry.kind === "location" && entry.title === "旧港"))
  assert.ok(pack.entries.some((entry) => entry.kind === "world" && entry.title === "潮汐规则"))
  assert.ok(pack.entries.some((entry) => entry.kind === "foreshadow" && entry.title === "缺页伏笔"))
  assert.ok(pack.entries.some((entry) => entry.kind === "archive" && entry.title === chapter1.title))
  for (const hidden of ["Hidden", "Future", "未来港", "隐藏规则", "未来规则", "已结伏笔", "未来伏笔"]) {
    assert.ok(!pack.entries.some((entry) => entry.title === hidden), `scene pack leaked ${hidden}`)
  }
  assert.ok(pack.unresolved.includes("Missing"), "missing unresolved name")
  assert.ok(!pack.unresolved.includes("Hidden") && !pack.unresolved.includes("Future") && !pack.unresolved.includes("未来港"), "hidden cards leaked through unresolved names")
  const packed = JSON.stringify(pack)
  assert.ok(!packed.includes("角色秘密不应入包"))
  assert.ok(!packed.includes("回收计划不应入包"))
  assert.equal(Object.hasOwn(pack, "text"), false)
  assert.equal((await call(`/narrative/scene-pack?novelId=${novel.id}&chapterId=${otherChapter.id}`)).status, 400)
  assert.equal((await call(`/narrative/scene-pack?novelId=${novel.id}`)).status, 400)
  assert.equal((await call(`/narrative?novelId=missing`)).status, 404)

  const graph = await get(`/graph?novelId=${novel.id}`)
  assert.ok(graph.timeline.some((entry) => entry.chapterId === chapter1.id && entry.event === "账本缺页"))
  assert.ok(graph.edges.some((edge) => edge.kind === "foreshadow-planted" && edge.sourceId === `foreshadow:${active.id}`))
  assert.ok(graph.issues.some((issue) => issue.code === "missing-target" && issue.sourceId === `foreshadow:${dangling.id}`))

  const provider = await post("/providers", {
    name: "M4.2 mock", kind: "deepseek", baseUrl: `http://127.0.0.1:${mockPort}/v1`, apiKey: "",
    models: [{ id: "mock", label: "mock", capabilities: { tools: false } }], enabled: true,
  })
  await patch("/settings", { models: { chat: { providerId: provider.id, model: "mock" }, prose: { providerId: provider.id, model: "mock" } } })
  const session = await post("/chat/sessions", { novelId: novel.id, chapterId: chapter2.id, title: "场景包会话" })
  const instruction = "根据资料给出一个开场方案"
  const marker = "SCENE_PACK_UNIQUE_MARKER"
  lastMessages = []
  await post("/ai/agent", { novelId: novel.id, chapterId: chapter2.id, sessionId: session.id, message: instruction, locale: "zh", scenePackText: `【场景资料包】\n${marker}\n阿岚在旧港。` })
  assert.ok(lastMessages.some((message) => String(message.content).includes("[SCENE PACK — REFERENCE ONLY]") && String(message.content).includes(marker)))
  assert.ok(lastMessages.some((message) => String(message.content).includes(instruction) && !String(message.content).includes(marker)))
  const runs = await get(`/ai/agent?novelId=${novel.id}`)
  const run = runs.items.find((item) => item.request === instruction)
  assert.equal(run.request, instruction)
  assert.ok(run.requestContext.scenePackText.includes(marker))
  const messages = await get(`/chat/sessions/${session.id}/messages?novelId=${novel.id}`)
  assert.ok(messages.items.some((message) => message.role === "user" && message.content === instruction))
  assert.ok(!messages.items.some((message) => message.role === "user" && String(message.content).includes(marker)))
  lastMessages = []
  await post("/ai/agent", { novelId: novel.id, sessionId: session.id, retryRunId: run.id, message: instruction, locale: "zh" })
  assert.ok(lastMessages.some((message) => String(message.content).includes(marker)), "retry lost scene pack")
  const tooLarge = await call("/ai/agent", { method: "POST", body: { novelId: novel.id, chapterId: chapter2.id, message: instruction, scenePackText: "x".repeat(12001) } })
  assert.equal(tooLarge.status, 400)

  console.log("[yanfield] M4.2 smoke ok (global order, intensity, issues, board PATCH, scene-pack visibility, graph timeline, AI handoff/retry)")
} catch (error) {
  failed = true
  console.error("[yanfield] M4.2 smoke FAILED:", error.message)
  if (stderr) console.error(stderr)
} finally {
  child.kill("SIGTERM")
  await new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill("SIGKILL"); resolve() }, 5000)
    child.on("exit", () => { clearTimeout(timer); resolve() })
  })
  await new Promise((resolve) => mock.close(resolve))
  await rm(dir, { recursive: true, force: true }).catch(() => undefined)
}
if (failed) process.exit(1)
