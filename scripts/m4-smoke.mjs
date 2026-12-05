/** M4.1 smoke: spark inbox CRUD/validation, style assets persistence and prompt injection. */
import http from "node:http"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import assert from "node:assert/strict"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-m4-"))
let lastMessages = []
const mock = http.createServer((req, res) => {
  if (req.method === "POST" && req.url === "/v1/chat/completions") {
    let raw = ""
    req.on("data", (chunk) => { raw += chunk })
    req.on("end", () => {
      lastMessages = JSON.parse(raw || "{}").messages || []
      res.setHeader("content-type", "text/event-stream")
      res.write('data: {"choices":[{"delta":{"content":"style reply"},"finish_reason":null}]}\n\n')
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
  env: { ...process.env, YANFIELD_DB_PATH: path.join(dir, "m4.db"), YANFIELD_PORT: "0", DEEPSEEK_API_KEY: "" },
  stdio: ["ignore", "pipe", "pipe"],
})
let stdout = ""
let stderr = ""
child.stdout.on("data", (chunk) => { stdout += String(chunk) })
child.stderr.on("data", (chunk) => { stderr += String(chunk) })
const ready = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`M4 server not ready\n${stdout}\n${stderr}`)), 30000)
  const check = () => {
    for (const line of stdout.split(/\r?\n/)) {
      try { const parsed = JSON.parse(line); if (parsed.event === "yanfield-standalone-ready") { clearTimeout(timer); resolve(parsed); return } } catch { /* log */ }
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

let failed = false
try {
  const novel = await post("/novels", { title: "M4 测试作品" })
  const chapter = await post("/chapters", { novelId: novel.id, title: "第一章", content: "<p>测试正文。</p>" })
  const globalSpark = await post("/spark", { content: "全局闪念", source: "manual" })
  const bookSpark = await post("/spark", { content: "章节闪念", novelId: novel.id, chapterId: chapter.id, source: "voice" })
  const list = await (await apiFetch(`${base}/spark?novelId=${novel.id}`)).json()
  assert.ok(list.items.some((item) => item.id === globalSpark.id))
  assert.ok(list.items.some((item) => item.id === bookSpark.id))
  const updated = await apiFetch(`${base}/spark/${bookSpark.id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: "converted" }) }).then((r) => r.json())
  assert.equal(updated.status, "converted")
  const invalid = await apiFetch(`${base}/spark`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ content: "非法关联", chapterId: chapter.id }) })
  assert.equal(invalid.status, 400)
  const missing = await apiFetch(`${base}/spark/missing`, { method: "DELETE" })
  assert.equal(missing.status, 404)

  const snippet = { id: "gs-m4", tag: "测试", text: "潮水停在倒数第三级。", createdAt: new Date().toISOString() }
  const settings = await patch({ styleDna: { summary: "短句、克制、善用感官。", forbiddenWords: ["不禁", "不由得"] }, goldenSnippets: [snippet] })
  assert.equal(settings.styleDna.summary, "短句、克制、善用感官。")
  assert.deepEqual(settings.styleDna.forbiddenWords, ["不禁", "不由得"])
  assert.equal(settings.goldenSnippets[0].id, "gs-m4")

  const provider = await post("/providers", { name: "M4 mock", kind: "deepseek", baseUrl: `http://127.0.0.1:${mockPort}/v1`, apiKey: "", models: [{ id: "mock", label: "mock" }], enabled: true })
  await patch({ models: { chat: { providerId: provider.id, model: "mock" }, prose: { providerId: provider.id, model: "mock" } } })
  await post("/ai/agent", { novelId: novel.id, chapterId: chapter.id, message: "写一句开头", locale: "zh" })
  const sent = JSON.stringify(lastMessages)
  assert.ok(sent.includes("作者文风 DNA"), "style DNA missing from agent prompt")
  assert.ok(sent.includes("潮水停在倒数第三级"), "golden snippet missing from agent prompt")
  assert.ok(sent.includes("不禁"), "forbidden words missing from agent prompt")

  await apiFetch(`${base}/spark/${bookSpark.id}`, { method: "DELETE" })
  await apiFetch(`${base}/spark/${globalSpark.id}`, { method: "DELETE" })
  console.log("[yanfield] M4 smoke ok (spark CRUD/validation, style assets persistence, agent prompt injection)")
} catch (error) {
  failed = true
  console.error("[yanfield] M4 smoke FAILED:", error.message)
  if (stderr) console.error(stderr)
} finally {
  child.kill("SIGTERM")
  await new Promise((resolve) => { const timer = setTimeout(() => { child.kill("SIGKILL"); resolve() }, 5000); child.on("exit", () => { clearTimeout(timer); resolve() }) })
  await new Promise((resolve) => mock.close(resolve))
  await rm(dir, { recursive: true, force: true }).catch(() => undefined)
}
if (failed) process.exit(1)
