/** P0-3 trial pack v2, drift relocation, manual relocate, dedupe and v1 import. */
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p0-trial-"))
const database = path.join(dir, "trial.db")
let server

function manuscript(text) {
  return text.split(/\n{2,}/).map(paragraph => `<p>${paragraph.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")}</p>`).join("<p><br></p>")
}

async function startServer() {
  const child = spawn(process.execPath, [path.join(root, "dist/standalone/server.mjs")], {
    env: { ...process.env, YANFIELD_DB_PATH: database, YANFIELD_PORT: "0", DEEPSEEK_API_KEY: "" },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let stdout = ""
  let stderr = ""
  child.stdout.on("data", chunk => { stdout += String(chunk) })
  child.stderr.on("data", chunk => { stderr += String(chunk) })
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server not ready\n${stdout}\n${stderr}`)), 30000)
    const check = () => {
      for (const line of stdout.split(/\r?\n/)) {
        try {
          const parsed = JSON.parse(line)
          if (parsed.event === "yanfield-standalone-ready") { clearTimeout(timer); resolve(parsed); return }
        } catch {}
      }
    }
    child.stdout.on("data", check)
    check()
  })
  return { child, base: `${ready.url}/yanfield/api`, token: ready.token }
}

async function stopServer(handle) {
  if (!handle) return
  handle.child.kill()
  await new Promise(resolve => {
    const timer = setTimeout(resolve, 3000)
    handle.child.once("exit", () => { clearTimeout(timer); resolve() })
  })
}

async function call(route, method = "GET", body) {
  const response = await fetch(server.base + route, {
    method,
    headers: { "x-yanfield-token": server.token, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let value = text
  try { value = JSON.parse(text) } catch {}
  return { status: response.status, value, text }
}

let failed = true
try {
  server = await startServer()
  const novelResult = await call("/novels", "POST", { title: "漂" })
  assert.equal(novelResult.status, 201, novelResult.text)
  const novel = novelResult.value
  const originalText = "潮水退去后，账本出现在石阶上。\n\n纸船漂向对岸，周晚没有回头。\n\n风把最后一页吹进了江里。"
  const chapterResult = await call("/chapters", "POST", { novelId: novel.id, title: "第一章", content: manuscript(originalText) })
  assert.equal(chapterResult.status, 201, chapterResult.text)
  const chapter = chapterResult.value
  const chapter2 = await call("/chapters", "POST", { novelId: novel.id, title: "第二章", content: manuscript("账本又少了一页。") })
  assert.equal(chapter2.status, 201, chapter2.text)

  const exported = await call(`/trial-pack?novelId=${encodeURIComponent(novel.id)}`)
  assert.equal(exported.status, 200)
  const pack = exported.value
  assert.equal(pack.version, 2)
  const packChapter = pack.chapters.find(item => item.id === chapter.id)
  assert.ok(packChapter.paragraphs.length >= 3)
  assert.ok(packChapter.paragraphs.every(item => item.hash.length === 64))
  assert.equal(packChapter.paragraphs[0].startOffset, 0)

  const quote = "纸船漂向对岸"
  const localComment = await call("/reader-comments", "POST", {
    novelId: novel.id, chapterId: chapter.id, quote, body: "这里节奏很好", authorName: "读者甲",
  })
  assert.equal(localComment.status, 201, localComment.text)
  const shiftedText = "新的开头。\n\n" + packChapter.contentText
  const shifted = await call(`/chapters/${chapter.id}`, "PATCH", { content: manuscript(shiftedText) })
  assert.equal(shifted.status, 200, shifted.text)
  const relocatedLocal = await call(`/reader-comments/${localComment.value.id}/relocate`, "POST", { novelId: novel.id })
  assert.equal(relocatedLocal.status, 200, relocatedLocal.text)
  assert.equal(relocatedLocal.value.anchorState, "stale")
  assert.equal(relocatedLocal.value.quote, quote)
  assert.equal(relocatedLocal.value.startOffset, shiftedText.indexOf(quote))

  const currentPack = await call(`/trial-pack?novelId=${encodeURIComponent(novel.id)}`)
  const currentChapter = currentPack.value.chapters.find(item => item.id === chapter.id)
  const exactStart = currentChapter.contentText.indexOf(quote)
  const oldParagraph = packChapter.paragraphs.find(paragraph => packChapter.contentText.slice(paragraph.startOffset, paragraph.endOffset).includes(quote))
  assert.ok(oldParagraph)
  const timestamp = new Date().toISOString()
  const commentFile = {
    format: "yanfield-comments", version: 2, novelId: novel.id, exportedAt: timestamp,
    comments: [
      {
        id: "v2-exact", chapterId: chapter.id, parentId: null, startOffset: exactStart, endOffset: exactStart + quote.length,
        quote, body: "精确批注", authorName: "试读者", status: "open", createdAt: timestamp,
      },
      {
        id: "v2-reply", chapterId: chapter.id, parentId: "v2-exact", startOffset: exactStart, endOffset: exactStart + quote.length,
        quote, body: "精确回复", authorName: "作者", status: "open", createdAt: timestamp,
      },
      {
        id: "v2-relocated", chapterId: chapter.id, parentId: null,
        startOffset: packChapter.contentText.indexOf(quote), endOffset: packChapter.contentText.indexOf(quote) + quote.length,
        quote, body: "改稿后仍应挂上", authorName: "试读者乙", status: "open", createdAt: timestamp,
        paragraphIndex: oldParagraph.index, paragraphHash: oldParagraph.hash,
      },
      {
        id: "v2-orphan", chapterId: chapter.id, parentId: null, startOffset: 0, endOffset: 30,
        quote: "这句已经从正文里删掉了", body: "原段已删除", authorName: "试读者丙", status: "open", createdAt: timestamp,
      },
    ],
  }
  const imported = await call("/trial-pack/import", "POST", commentFile)
  assert.equal(imported.status, 200, imported.text)
  assert.equal(imported.value.imported, 4)
  assert.equal(imported.value.exact, 2)
  assert.equal(imported.value.relocated, 1)
  assert.equal(imported.value.orphaned, 1)
  assert.equal(imported.value.skipped, 0)

  const repeated = await call("/trial-pack/import", "POST", commentFile)
  assert.equal(repeated.status, 200, repeated.text)
  assert.equal(repeated.value.imported, 0)
  assert.equal(repeated.value.skipped, 4)

  const listed = await call(`/reader-comments?novelId=${encodeURIComponent(novel.id)}&chapterId=${encodeURIComponent(chapter.id)}`)
  assert.equal(listed.status, 200)
  const byExternal = new Map(listed.value.items.filter(item => item.externalId).map(item => [item.externalId, item]))
  assert.equal(byExternal.get("v2-exact").anchorState, "valid")
  assert.equal(byExternal.get("v2-relocated").startOffset, exactStart)
  assert.equal(byExternal.get("v2-orphan").quote, "")
  assert.ok(byExternal.get("v2-orphan").body.startsWith("【原段未找到，请手动定位】"))
  assert.equal(byExternal.get("v2-reply").parentId, byExternal.get("v2-exact").id)
  const orphanReply = await call("/reader-comments", "POST", {
    novelId: novel.id, chapterId: chapter.id, parentId: byExternal.get("v2-orphan").id,
    quote: "", body: "回复仍挂在总评下", authorName: "作者",
  })
  assert.equal(orphanReply.status, 201, orphanReply.text)
  assert.equal(orphanReply.value.quote, "")
  assert.equal(orphanReply.value.anchorState, "stale")

  const conflict = structuredClone(commentFile)
  conflict.comments[0].body = "冲突内容"
  const conflictResult = await call("/trial-pack/import", "POST", conflict)
  assert.equal(conflictResult.status, 409, conflictResult.text)

  const v1Comment = {
    id: "v1-external", chapterId: chapter.id, parentId: null, startOffset: exactStart, endOffset: exactStart + quote.length,
    quote, body: "v1 批注", authorName: "旧阅读器", status: "open", createdAt: timestamp,
  }
  const v1 = await call("/trial-pack/import", "POST", {
    format: "yanfield-comments", version: 1, novelId: novel.id, exportedAt: timestamp, comments: [v1Comment],
  })
  assert.equal(v1.status, 200, v1.text)
  assert.equal(v1.value.imported, 1)
  assert.equal(v1.value.exact, 1)

  const crossChapter = structuredClone(commentFile)
  crossChapter.comments = [
    { ...v1Comment, id: "cross-root" },
    { ...v1Comment, id: "cross-reply", chapterId: chapter2.value.id, parentId: "cross-root", startOffset: 0, endOffset: 7, quote: "账本又少了一页" },
  ]
  assert.equal((await call("/trial-pack/import", "POST", crossChapter)).status, 400)

  const template = await call(`/trial-pack/template?novelId=${encodeURIComponent(novel.id)}`)
  assert.equal(template.status, 200)
  assert.equal(template.value.version, 2)

  console.log("P0 trial smoke: ok")
  failed = false
} catch (error) {
  console.error(error.stack ?? error.message)
} finally {
  await stopServer(server)
  await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  process.exit(failed ? 1 : 0)
}
