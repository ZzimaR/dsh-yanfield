/** M3 smoke: FTS5, local RAG, structured graph/timeline, and parallel model compare. */
import http from "node:http"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import assert from "node:assert/strict"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-m3-"))
const words = ["灯塔", "潮汐", "星河", "渡口"]
const vector = (text) => words.map((word) => String(text).split(word).length - 1)
let lastMessages = []

const mock = http.createServer((req, res) => {
  if (req.method === "GET" && req.url === "/debug") {
    res.setHeader("content-type", "application/json")
    res.end(JSON.stringify({ lastMessages }))
    return
  }
  if (req.method === "GET" && req.url === "/v1/models") {
    res.setHeader("content-type", "application/json")
    res.end(JSON.stringify({ data: [{ id: "mock-embed", context_window: 8192 }] }))
    return
  }
  if (req.method === "POST" && req.url === "/v1/embeddings") {
    let raw = ""
    req.on("data", (chunk) => { raw += chunk })
    req.on("end", () => {
      const body = JSON.parse(raw || "{}")
      const input = Array.isArray(body.input) ? body.input : [body.input]
      res.setHeader("content-type", "application/json")
      res.end(JSON.stringify({ data: input.map((text, index) => ({ index, embedding: vector(text) })) }))
    })
    return
  }
  if (req.method === "POST" && req.url === "/v1/chat/completions") {
    let raw = ""
    req.on("data", (chunk) => { raw += chunk })
    req.on("end", () => {
      const body = JSON.parse(raw || "{}")
      lastMessages = body.messages || []
      if (body.stream) {
        res.setHeader("content-type", "text/event-stream")
        res.write('data: {"choices":[{"delta":{"content":"mock reply"},"finish_reason":null}]}\n\n')
        res.write('data: [DONE]\n\n')
        res.end()
        return
      }
      res.setHeader("content-type", "application/json")
      res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "mock reply" }, finish_reason: "stop" }] }))
    })
    return
  }
  res.statusCode = 404
  res.end("not found")
})
await new Promise((resolve) => mock.listen(0, "127.0.0.1", resolve))
const mockPort = mock.address().port

const child = spawn(process.execPath, [path.join(root, "dist", "standalone", "server.mjs")], {
  env: { ...process.env, YANFIELD_DB_PATH: path.join(dir, "m3.db"), YANFIELD_PORT: "0", DEEPSEEK_API_KEY: "" },
  stdio: ["ignore", "pipe", "pipe"],
})
let stdout = ""
let stderr = ""
child.stdout.on("data", (chunk) => { stdout += String(chunk) })
child.stderr.on("data", (chunk) => { stderr += String(chunk) })
const ready = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`M3 server not ready\n${stdout}\n${stderr}`)), 30000)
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
const apiFetch = (target, init = {}) => fetch(target, { ...init, headers: { ...authHeaders, ...(init.headers ?? {}) } })
const post = async (route, body) => {
  const response = await apiFetch(base + route, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  const text = await response.text()
  if (!response.ok) throw new Error(`${route} ${response.status}: ${text}`)
  return text.startsWith("{") || text.startsWith("[") ? JSON.parse(text) : text
}
const patch = async (body) => {
  const response = await apiFetch(base + "/settings", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
  if (!response.ok) throw new Error(await response.text())
  return response.json()
}
const sseEvents = (text) => text.split(/\r?\n\r?\n/).flatMap((block) => block.split(/\r?\n/)).filter((line) => line.startsWith("data:")).map((line) => JSON.parse(line.slice(5).trim()))

let failed = false
try {
  const provider = await post("/providers", { name: "M3 mock", kind: "deepseek", baseUrl: `http://127.0.0.1:${mockPort}/v1`, apiKey: "", models: [{ id: "mock-embed", label: "mock-embed" }], enabled: true })
  const novel = await post("/novels", { title: "M3 测试作品" })
  const c1 = await post("/chapters", { novelId: novel.id, title: "第一章 星河", content: "<p>星河渡口有一条旧路。</p>" })
  const c2 = await post("/chapters", { novelId: novel.id, title: "第二章 灯塔", content: "<p>潮汐灯塔在第二章亮起。</p>" })
  const c3 = await post("/chapters", { novelId: novel.id, title: "第三章 回程", content: "<p>他们沿河返回渡口。</p>" })

  const fts = await (await apiFetch(`${base}/search?q=${encodeURIComponent("潮汐灯塔")}&novelId=${novel.id}`)).json()
  assert.ok(fts.items.some((item) => item.type === "chapter" && item.id === c2.id), "FTS should find chapter content")

  await patch({ rag: { enabled: true, providerId: provider.id, model: "mock-embed", topK: 3 }, models: { chat: { providerId: provider.id, model: "mock-embed" }, prose: { providerId: provider.id, model: "mock-embed" } } })
  const indexed = await post("/ai/rag/index", { novelId: novel.id })
  assert.equal(indexed.indexedChapters, 3)
  assert.ok(indexed.status.vectors >= 3)
  const found = await post("/ai/rag/search", { novelId: novel.id, query: "灯塔" })
  assert.equal(found.items[0]?.chapterId, c2.id)
  const before = await post("/ai/rag/search", { novelId: novel.id, query: "灯塔", chapterId: c1.id })
  assert.ok(!before.items.some((item) => item.chapterId === c2.id), "RAG must not leak future chapters")
  await post("/ai/agent", { novelId: novel.id, chapterId: c3.id, message: "星河渡口有什么线索？", locale: "zh" })
  const debug = await (await fetch(`http://127.0.0.1:${mockPort}/debug`)).json()
  assert.ok(JSON.stringify(debug.lastMessages).includes("semanticContext"), "RAG should be injected into the agent")

  const a = await post("/characters", { novelId: novel.id, name: "甲", relations: [] })
  const b = await post("/characters", { novelId: novel.id, name: "乙", relations: [{ targetId: a.id, relation: "师徒", note: "测试" }] })
  void b
  const parent = await post("/world", { novelId: novel.id, title: "父设定" })
  await post("/world", { novelId: novel.id, title: "子设定", parentId: parent.id })
  await post("/foreshadows", { novelId: novel.id, title: "灯塔之谜", plantedChapterId: c2.id, payoffChapterId: c3.id })
  await post("/archives", { novelId: novel.id, chapterId: c2.id, chapterTitle: c2.title, chapterSummary: "灯塔亮起", timeline: [{ storyTime: "当夜", event: "灯塔亮起" }], generatedBy: "manual" })
  const graph = await (await apiFetch(`${base}/graph?novelId=${novel.id}`)).json()
  assert.ok(graph.nodes.length >= 8)
  assert.ok(graph.edges.some((edge) => edge.kind === "character-relation"))
  assert.ok(graph.edges.some((edge) => edge.kind === "world-parent"))
  assert.ok(graph.edges.some((edge) => edge.kind === "foreshadow-planted"))
  assert.ok(graph.timeline.some((entry) => entry.event === "灯塔亮起"))

  const providers = await (await apiFetch(base + "/providers")).json()
  const demo = providers.items.find((item) => item.kind === "demo")
  const settingsBefore = await (await apiFetch(base + "/settings")).json()
  const compare = await apiFetch(base + "/ai/compare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ novelId: novel.id, message: "Give one tip", locale: "en", targets: [{ slotId: "a", providerId: demo.id, model: "yanfield-demo" }, { slotId: "b", providerId: provider.id, model: "mock-embed" }] }) })
  const events = sseEvents(await compare.text())
  for (const slot of ["a", "b"]) {
    assert.ok(events.some((event) => event.type === "target-delta" && event.slotId === slot), `compare delta ${slot}`)
    assert.ok(events.some((event) => event.type === "target-end" && event.slotId === slot && event.status === "complete"), `compare end ${slot}`)
  }
  assert.ok(events.find((event) => event.type === "compare-done")?.usage.totalTokens > 0)
  const settingsAfter = await (await apiFetch(base + "/settings")).json()
  assert.deepEqual(settingsAfter.models, settingsBefore.models)

  const bad = await post("/providers", { name: "M3 bad", kind: "deepseek", baseUrl: "http://127.0.0.1:9/v1", apiKey: "", models: [{ id: "bad", label: "bad" }], enabled: true })
  const partial = await apiFetch(base + "/ai/compare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ novelId: novel.id, message: "x", targets: [{ slotId: "a", providerId: demo.id, model: "yanfield-demo" }, { slotId: "b", providerId: bad.id, model: "bad" }] }) })
  const partialEvents = sseEvents(await partial.text())
  assert.equal(partialEvents.find((event) => event.type === "compare-done")?.status, "partial")
  assert.ok(partialEvents.some((event) => event.type === "target-end" && event.slotId === "b" && event.status === "error"))

  await patch({ rag: { enabled: true, providerId: bad.id, model: "bad", topK: 3 } })
  const degraded = await apiFetch(base + "/ai/agent", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ novelId: novel.id, message: "灯塔", locale: "zh" }) })
  const degradedEvents = sseEvents(await degraded.text())
  const degradedRun = [...degradedEvents].reverse().find((event) => event.type === "agent")?.run
  assert.equal(degradedRun?.ragStatus, "degraded")
  assert.ok(degradedRun?.ragWarning?.code)
  assert.match(degradedRun?.ragWarning?.message ?? "", /检索/)
  const degradedCompare = await apiFetch(base + "/ai/compare", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ novelId: novel.id, message: "x", targets: [{ slotId: "a", providerId: demo.id, model: "yanfield-demo" }, { slotId: "b", providerId: provider.id, model: "mock-embed" }] }) })
  const degradedCompareEvents = sseEvents(await degradedCompare.text())
  assert.equal(degradedCompareEvents.find((event) => event.type === "compare-start")?.ragStatus, "degraded")
  await patch({ rag: { enabled: true, providerId: provider.id, model: "mock-embed", topK: 3 } })

  console.log("[yanfield] M3 smoke ok (FTS, RAG index/search/injection, graph/timeline, parallel compare + error isolation)")
} catch (error) {
  failed = true
  console.error("[yanfield] M3 smoke FAILED:", error.message)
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
