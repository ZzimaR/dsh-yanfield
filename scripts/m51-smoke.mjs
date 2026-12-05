/** M5.1 smoke: EPUB 3 export structure, scopes, sanitization, metadata, and deterministic bytes. */
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { strFromU8, unzipSync } from "fflate"
import assert from "node:assert/strict"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-m51-"))
const dbPath = path.join(dir, "m51.db")
const child = spawn(process.execPath, [path.join(root, "dist/standalone/server.mjs")], {
  env: { ...process.env, YANFIELD_DB_PATH: dbPath, YANFIELD_PORT: "0", DEEPSEEK_API_KEY: "" },
  stdio: ["ignore", "pipe", "pipe"],
})
let stdout = ""
let stderr = ""
child.stdout.on("data", (chunk) => { stdout += String(chunk) })
child.stderr.on("data", (chunk) => { stderr += String(chunk) })
const ready = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`M5.1 server not ready\n${stdout}\n${stderr}`)), 30000)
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
const request = async (route, options = {}) => {
  const response = await fetch(base + route, { ...options, headers: { ...authHeaders, ...(options.headers ?? {}) } })
  const bytes = Buffer.from(await response.arrayBuffer())
  return { status: response.status, bytes, headers: response.headers, text: bytes.toString("utf8") }
}
const json = async (route, method = "GET", body) => {
  const result = await request(route, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) })
  if (result.status < 200 || result.status >= 300) throw new Error(`${route} ${result.status}: ${result.text}`)
  return JSON.parse(result.text)
}
const post = (route, body) => json(route, "POST", body)
const epub = async (novelId, params = {}) => {
  const query = new URLSearchParams({ format: "epub", scope: "book", language: "en", locale: "en", ...params })
  const result = await request(`/export/${encodeURIComponent(novelId)}?${query}`)
  if (result.status !== 200) throw new Error(`EPUB ${result.status}: ${result.text}`)
  return result
}
const unpack = (bytes) => Object.fromEntries(Object.entries(unzipSync(bytes)).map(([name, data]) => [name, strFromU8(data)]))

let failed = false
try {
  const novel = await post("/novels", { title: "EPUB & <Test> 中文", author: "作者甲", synopsis: "简介 <script>alert('metadata')</script>" })
  const other = await post("/novels", { title: "另一部作品" })
  const volume1 = await post("/volumes", { novelId: novel.id, title: "卷 & 一" })
  const volume2 = await post("/volumes", { novelId: novel.id, title: "第二卷" })
  const chapter1 = await post("/chapters", { novelId: novel.id, volumeId: volume1.id, title: "第一章 <开始>", content: "<p>Hello <strong>world</strong> &amp; 中文。</p><script>alert('x')</script><img src=x onerror=alert(1)><a href=\"javascript:alert(1)\">bad</a><a href=\"https://example.com\">safe</a>" })
  const chapter2 = await post("/chapters", { novelId: novel.id, volumeId: volume1.id, title: "第二章", content: "<p>Second chapter.</p>" })
  const chapter3 = await post("/chapters", { novelId: novel.id, volumeId: volume2.id, title: "第三章", content: "<blockquote>Quoted text.</blockquote><ul><li>One</li><li>Two</li></ul>" })
  const chapter4 = await post("/chapters", { novelId: novel.id, title: "未分卷章节", content: "<p>Loose chapter.</p>" })
  const otherChapter = await post("/chapters", { novelId: other.id, title: "外书章节", content: "<p>Other.</p>" })

  const result = await epub(novel.id)
  assert.equal(result.headers.get("content-type"), "application/epub+zip")
  assert.equal(result.headers.get("cache-control"), "no-store")
  assert.match(result.headers.get("content-disposition"), /filename\*=UTF-8''/)
  assert.equal(result.bytes.subarray(0, 4).toString(), "PK\u0003\u0004")
  assert.equal(result.bytes.readUInt16LE(8), 0, "mimetype must be stored")
  assert.equal(result.bytes.readUInt16LE(26), 8)
  assert.equal(result.bytes.readUInt16LE(28), 0, "mimetype must not have an extra field")
  assert.equal(result.bytes.subarray(30, 38).toString(), "mimetype")

  const files = unpack(result.bytes)
  assert.deepEqual(Object.keys(files), [
    "mimetype", "META-INF/container.xml", "OEBPS/content.opf", "OEBPS/nav.xhtml", "OEBPS/toc.ncx", "OEBPS/style.css",
    "OEBPS/chapter-0001.xhtml", "OEBPS/chapter-0002.xhtml", "OEBPS/chapter-0003.xhtml", "OEBPS/chapter-0004.xhtml",
  ])
  assert.equal(files.mimetype, "application/epub+zip")
  assert.match(files["META-INF/container.xml"], /full-path="OEBPS\/content.opf"/)
  const opf = files["OEBPS/content.opf"]
  assert.match(opf, /version="3.0"/)
  assert.match(opf, /<dc:title>EPUB &amp; &lt;Test&gt; 中文<\/dc:title>/)
  assert.match(opf, /<dc:language>en<\/dc:language>/)
  assert.match(opf, /<dc:description>简介 &lt;script&gt;alert\(&apos;metadata&apos;\)&lt;\/script&gt;<\/dc:description>/)
  assert.doesNotMatch(opf, /<script>/)
  assert.match(opf, /idref="chapter-4"/)
  const nav = files["OEBPS/nav.xhtml"]
  assert.ok(nav.indexOf("第一章 &lt;开始&gt;") < nav.indexOf("第二章") && nav.indexOf("第二章") < nav.indexOf("第三章") && nav.indexOf("第三章") < nav.indexOf("未分卷章节"))
  assert.match(nav, /Unfiled chapters/)
  assert.match(files["OEBPS/toc.ncx"], /playOrder="4"/)
  const chapter = files["OEBPS/chapter-0001.xhtml"]
  assert.match(chapter, /<strong>world<\/strong>/)
  assert.match(chapter, /href="https:\/\/example.com"/)
  assert.doesNotMatch(chapter, /<script|<img|onerror|javascript:/i)
  assert.ok(!result.bytes.toString("utf8").includes(dbPath))

  const again = await epub(novel.id)
  assert.deepEqual(again.bytes, result.bytes, "EPUB bytes must be deterministic for unchanged data")

  const volumeResult = await epub(novel.id, { scope: "volume", id: volume1.id })
  const volumeFiles = unpack(volumeResult.bytes)
  assert.equal(Object.keys(volumeFiles).filter((name) => /chapter-\d+\.xhtml$/.test(name)).length, 2)
  assert.doesNotMatch(volumeFiles["OEBPS/nav.xhtml"], /第三章/)

  const chapterResult = await epub(novel.id, { scope: "chapter", id: chapter3.id })
  const chapterFiles = unpack(chapterResult.bytes)
  assert.equal(Object.keys(chapterFiles).filter((name) => /chapter-\d+\.xhtml$/.test(name)).length, 1)
  assert.match(chapterFiles["OEBPS/chapter-0001.xhtml"], /Quoted text/)

  const rangeResult = await epub(novel.id, { scope: "range", from: chapter2.id, to: chapter3.id })
  const rangeFiles = unpack(rangeResult.bytes)
  assert.equal(Object.keys(rangeFiles).filter((name) => /chapter-\d+\.xhtml$/.test(name)).length, 2)
  const rangeNav = rangeFiles["OEBPS/nav.xhtml"]
  assert.ok(rangeNav.indexOf("第二章") < rangeNav.indexOf("第三章"))
  assert.doesNotMatch(rangeNav, /第一章/)

  assert.equal((await request(`/export/${novel.id}?format=epub&scope=range&from=${chapter3.id}&to=${chapter2.id}`)).status, 400)
  assert.equal((await request(`/export/${novel.id}?format=epub&scope=chapter&id=${otherChapter.id}`)).status, 404)
  assert.equal((await request(`/export/${novel.id}?format=epub&language=not_valid!`)).status, 400)
  assert.equal((await request(`/export/${novel.id}?format=epub&scope=chapter`)).status, 400)
  assert.equal((await request(`/export/${novel.id}?format=zip`)).status, 400)

  const empty = await post("/novels", { title: "空作品" })
  assert.equal((await request(`/export/${empty.id}?format=epub`)).status, 400)

  const markdown = await request(`/export/${novel.id}?format=md&scope=chapter&id=${chapter1.id}`)
  assert.equal(markdown.status, 200)
  assert.match(markdown.headers.get("content-type"), /text\/markdown/)
  assert.match(markdown.text, /Hello/)

  console.log("[yanfield] M5.1 smoke ok (EPUB structure/mimetype/scopes/order/sanitization/metadata/determinism, MD compatibility)")
} catch (error) {
  failed = true
  console.error("[yanfield] M5.1 smoke FAILED:", error.stack ?? error.message)
  if (stderr) console.error(stderr)
} finally {
  child.kill("SIGTERM")
  await new Promise((resolve) => { const timer = setTimeout(() => { child.kill("SIGKILL"); resolve() }, 5000); child.on("exit", () => { clearTimeout(timer); resolve() }) })
  await rm(dir, { recursive: true, force: true }).catch(() => undefined)
}
if (failed) process.exit(1)
