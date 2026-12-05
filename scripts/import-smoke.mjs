/** 压缩文稿导入 smoke：六格式预览、勾选入库、旧调用兼容与事务回滚。 */
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { gzipSync, strToU8, zipSync } from "fflate"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-import-"))
const dbPath = path.join(dir, "import.db")
const child = spawn(process.execPath, [path.join(root, "dist/standalone/server.mjs")], {
  env: { ...process.env, YANFIELD_DB_PATH: dbPath, YANFIELD_PORT: "0", DEEPSEEK_API_KEY: "" },
  stdio: ["ignore", "pipe", "pipe"],
})
let stdout = ""
let stderr = ""
child.stdout.on("data", (chunk) => { stdout += String(chunk) })
child.stderr.on("data", (chunk) => { stderr += String(chunk) })
const ready = await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`import server not ready\n${stdout}\n${stderr}`)), 30000)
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
const zip = (files) => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, strToU8(text)]))))
const upload = async (name, bytes, extra = {}) => {
  const form = new FormData()
  form.append("file", new Blob([bytes]), name)
  for (const [key, value] of Object.entries(extra)) form.append(key, value)
  const result = await request("/import/preview", { method: "POST", body: form })
  return { status: result.status, data: result.text.startsWith("{") ? JSON.parse(result.text) : result.text }
}
const uploadTxt = async (name, bytes) => {
  const form = new FormData()
  form.append("file", new Blob([bytes]), name)
  const result = await request("/import/txt", { method: "POST", body: form })
  return { status: result.status, data: result.text.startsWith("{") ? JSON.parse(result.text) : result.text }
}
const txt = "第一章 空信\n退潮比账本上记的早了两刻。\n\n第二章 回潮\n周晚把油布账本摊在石阶上。"
const md = "# 第一卷 退潮\n\n## 第一章 空信\n退潮比账本上记的早了两刻。\n\n## 第二章 回潮\n周晚把油布账本摊在石阶上。"
const epub = zip({
  "mimetype": "application/epub+zip",
  "META-INF/container.xml": '<container><rootfiles><rootfile full-path="OEBPS/content.opf"/></rootfiles></container>',
  "OEBPS/content.opf": `<package><manifest>
    <item id="c1" href="c1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="c2.xhtml" media-type="application/xhtml+xml"/>
    </manifest><spine><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
  "OEBPS/c1.xhtml": "<html><head><title>第一章 空信</title></head><body><p>退潮比账本上记的早了两刻。</p><img src=\"https://example.com/a.png\"/></body></html>",
  "OEBPS/c2.xhtml": "<html><head><title>第二章 回潮</title></head><body><p>周晚把油布账本摊在石阶上。</p></body></html>",
})
const docx = zip({
  "word/document.xml": `<w:document><w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>第一卷 退潮</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>第一章 空信</w:t></w:r></w:p>
    <w:p><w:r><w:t>退潮比账本上记的早了两刻。</w:t></w:r></w:p>
    <w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>第二章 回潮</w:t></w:r></w:p>
    <w:p><w:r><w:t>周晚把油布账本摊在石阶上。</w:t></w:r></w:p>
  </w:body></w:document>`,
})

let failed = false
try {
  const textPreview = await upload("book.txt", strToU8(txt))
  assert.equal(textPreview.status, 200, JSON.stringify(textPreview.data))
  assert.equal(textPreview.data.format, "txt")
  assert.equal(textPreview.data.encoding, "utf-8")
  assert.equal(textPreview.data.total, 2)
  assert.equal(textPreview.data.chapters[0].title, "第一章 空信")

  const mdPreview = await upload("book.md", strToU8(md))
  assert.equal(mdPreview.status, 200, JSON.stringify(mdPreview.data))
  assert.equal(mdPreview.data.format, "md")
  assert.equal(mdPreview.data.total, 2)
  assert.equal(mdPreview.data.chapters[0].volumeTitle, "第一卷 退潮")

  const zipPreview = await upload("book.zip", zip({
    "book/第一卷/第二章.txt": "第二章 回潮\n内容二",
    "book/第一卷/第十章.txt": "第十章 归舟\n内容十",
    "book/第二卷/第一章.txt": "第一章 空信\n内容一",
    "__MACOSX/._junk": "junk",
  }))
  assert.equal(zipPreview.status, 200, JSON.stringify(zipPreview.data))
  assert.equal(zipPreview.data.format, "zip")
  assert.equal(zipPreview.data.total, 3)
  assert.equal(zipPreview.data.stats.volumes, 2)
  assert.deepEqual(zipPreview.data.chapters.map((chapter) => chapter.title), ["第二章 回潮", "第十章 归舟", "第一章 空信"])
  assert.ok(zipPreview.data.warnings.some((warning) => warning.code === "IMPORT_IGNORED_SYSTEM_FILE"))

  const gzPreview = await upload("book.txt.gz", Buffer.from(gzipSync(strToU8(txt))))
  assert.equal(gzPreview.status, 200, JSON.stringify(gzPreview.data))
  assert.equal(gzPreview.data.format, "gz")
  assert.equal(gzPreview.data.total, 2)

  const epubPreview = await upload("book.epub", epub)
  assert.equal(epubPreview.status, 200, JSON.stringify(epubPreview.data))
  assert.equal(epubPreview.data.format, "epub")
  assert.deepEqual(epubPreview.data.chapters.map((chapter) => chapter.title), ["第一章 空信", "第二章 回潮"])
  assert.ok(!epubPreview.data.chapters[0].content.includes("example.com"))

  const docxPreview = await upload("book.docx", docx)
  assert.equal(docxPreview.status, 200, JSON.stringify(docxPreview.data))
  assert.equal(docxPreview.data.format, "docx")
  assert.equal(docxPreview.data.total, 2)
  assert.equal(docxPreview.data.chapters[0].volumeTitle, "第一卷 退潮")

  const unsafe = await upload("evil.zip", zip({ "../evil.txt": "x" }))
  assert.equal(unsafe.status, 400)
  assert.equal(unsafe.data.details.code, "IMPORT_ARCHIVE_UNSAFE")

  const badRegex = await upload("book.txt", strToU8(txt), { regex: "[" })
  assert.equal(badRegex.status, 400)
  assert.equal(badRegex.data.details.code, "IMPORT_INVALID_REGEX")

  const legacyTxt = await uploadTxt("book.txt", strToU8(txt))
  assert.equal(legacyTxt.status, 200, JSON.stringify(legacyTxt.data))
  assert.deepEqual(Object.keys(legacyTxt.data).sort(), ["chapters", "total"])
  assert.equal(legacyTxt.data.total, 2)

  const created = await post("/import/apply", {
    newNovel: { title: "夜行录", genre: "玄幻", synopsis: "由 book.zip 导入" },
    chapters: [
      { title: "第一章 空信", content: "<p>退潮比账本上记的早了两刻。</p><img src=\"https://example.com/a.png\"><script>alert(1)</script>", volumeTitle: "第一卷 退潮" },
      { title: "第二章 回潮", content: "周晚把油布账本摊在石阶上。", volumeTitle: "第一卷 退潮" },
      { title: "第三章 归舟", content: "潮水退尽。", volumeTitle: "第二卷 归舟" },
    ],
  })
  assert.equal(created.created.novels, 1)
  assert.equal(created.created.volumes, 2)
  assert.equal(created.created.chapters, 3)
  assert.equal(created.volumes.length, 2)
  const tree = await json(`/novels/${created.novel.id}/tree`)
  assert.equal(tree.volumes.length, 2)
  assert.equal(tree.volumes[0].chapters.length, 2)
  assert.equal(tree.volumes[1].chapters.length, 1)
  assert.equal(tree.volumes[0].title, "第一卷 退潮")
  const saved = tree.volumes[0].chapters[0]
  assert.ok(!/<img|<script|example\.com|alert\(1\)/i.test(saved.content))
  assert.ok(saved.content.includes("退潮比账本上记的早了两刻"))

  const appended = await post("/import/apply", {
    novelId: created.novel.id,
    volumeTitle: "第三卷 新潮",
    chapters: [{ title: "第四章 新潮", content: "新的一章。" }],
  })
  assert.equal(appended.volume.title, "第三卷 新潮")
  assert.equal(appended.chapters[0].volumeId, appended.volume.id)

  const target = await post("/volumes", { novelId: created.novel.id, title: "已有卷" })
  const intoTarget = await post("/import/apply", {
    novelId: created.novel.id,
    targetVolumeId: target.id,
    chapters: [{ title: "第五章 归卷", content: "追加到已有卷。" }],
  })
  assert.equal(intoTarget.created.volumes, 0)
  assert.equal(intoTarget.chapters[0].volumeId, target.id)
  const treeAfterTarget = await json(`/novels/${created.novel.id}/tree`)
  assert.equal(treeAfterTarget.volumes.length, 4)

  const volumesBefore = (await json(`/volumes?novelId=${created.novel.id}`)).items.length
  const conflict = await request("/import/apply", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      novelId: created.novel.id,
      targetVolumeId: target.id,
      volumeTitle: "冲突卷",
      chapters: [{ title: "冲突章", content: "不应写入。" }],
    }),
  })
  assert.equal(conflict.status, 409)
  assert.equal(JSON.parse(conflict.text).details.code, "IMPORT_TARGET_VOLUME_CONFLICT")
  assert.equal((await json(`/volumes?novelId=${created.novel.id}`)).items.length, volumesBefore)

  const novelsBefore = (await json("/novels")).items.length
  const rollback = await request("/import/apply", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      newNovel: { title: "不应留下的空书" },
      targetVolumeId: target.id,
      chapters: [{ title: "回滚章", content: "触发回滚。" }],
    }),
  })
  assert.equal(rollback.status, 404)
  assert.equal(JSON.parse(rollback.text).details.code, "IMPORT_TARGET_VOLUME_NOT_FOUND")
  assert.equal((await json("/novels")).items.length, novelsBefore, "事务失败后残留了新书")

  const oversized = await request("/import/apply", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      novelId: created.novel.id,
      chapters: [{ title: "超限章", content: "x".repeat(25 * 1024 * 1024) }],
    }),
  })
  assert.equal(oversized.status, 413)
  assert.equal(JSON.parse(oversized.text).details.code, "IMPORT_APPLY_TOO_LARGE")

  console.log("[yanfield] import smoke ok (six formats, legacy txt, atomic new/append/target, conflict, rollback, 24MiB guard)")
} catch (error) {
  failed = true
  console.error("[yanfield] import smoke FAILED:", error.stack ?? error.message)
  if (stderr) console.error(stderr)
} finally {
  child.kill("SIGTERM")
  await new Promise((resolve) => { const timer = setTimeout(() => { child.kill("SIGKILL"); resolve() }, 5000); child.on("exit", () => { clearTimeout(timer); resolve() }) })
  await rm(dir, { recursive: true, force: true }).catch(() => undefined)
}
if (failed) process.exit(1)
