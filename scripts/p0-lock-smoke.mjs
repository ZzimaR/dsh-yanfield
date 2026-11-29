/** P0 lock quote API smoke: create, list, reanchor, reject duplicates, delete guard. */
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import { DatabaseSync } from "node:sqlite"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p0-lock-api-"))
const dbPath = path.join(dir, "p0-lock.db")
const child = spawn(process.execPath, [path.join(root, "dist/standalone/server.mjs")], {
  env: { ...process.env, YANFIELD_DB_PATH: dbPath, YANFIELD_PORT: "0", DEEPSEEK_API_KEY: "" },
  stdio: ["ignore", "pipe", "pipe"],
})
let stdout = ""
let stderr = ""
child.stdout.on("data", (chunk) => { stdout += String(chunk) })
child.stderr.on("data", (chunk) => { stderr += String(chunk) })

const base = `${await new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`P0 lock server not ready\n${stdout}\n${stderr}`)), 30000)
  const check = () => {
    for (const line of stdout.split(/\r?\n/)) {
      try {
        const parsed = JSON.parse(line)
        if (parsed.event === "yanfield-standalone-ready") {
          clearTimeout(timer)
          resolve(parsed.url)
          return
        }
      } catch { /* log line */ }
    }
  }
  child.stdout.on("data", check)
  check()
})}/yanfield/api`

async function call(route, method = "GET", body) {
  const response = await fetch(base + route, {
    method,
    headers: body === undefined ? {} : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let value = text
  try { value = JSON.parse(text) } catch { /* text */ }
  return { status: response.status, value, text }
}

let failed = true
try {
  const novel = await call("/novels", "POST", { title: "P0 lock smoke" })
  assert.equal(novel.status, 201, novel.text)
  const novelId = novel.value.id

  const chapter = await call("/chapters", "POST", {
    novelId,
    title: "第一章 锁",
    content: "<p>他把信收进袖口。海风很冷。</p>",
  })
  assert.equal(chapter.status, 201, chapter.text)
  const chapterId = chapter.value.id

  const created = await call(`/chapters/${chapterId}/locks`, "POST", { quote: "他把信收进袖口。" })
  assert.equal(created.status, 201, created.text)
  assert.equal(created.value.status, "active")

  const listed = await call(`/chapters/${chapterId}/locks`)
  assert.equal(listed.status, 200)
  assert.equal(listed.value.items.length, 1)
  assert.equal(listed.value.items[0].status, "active")

  const duplicate = await call(`/chapters/${chapterId}/locks`, "POST", { quote: "他把信收进袖口。" })
  assert.equal(duplicate.status, 409, duplicate.text)

  const changed = await call(`/chapters/${chapterId}`, "PATCH", {
    content: "<p>他把信塞进衣襟。海风很冷。</p>",
  })
  assert.equal(changed.status, 200, changed.text)
  const stale = await call(`/chapters/${chapterId}/locks`)
  assert.equal(stale.value.items[0].status, "stale")

  const restored = await call(`/chapters/${chapterId}`, "PATCH", {
    content: "<p>他把信收进袖口。海风很冷。</p>",
  })
  assert.equal(restored.status, 200, restored.text)
  const activeAgain = await call(`/chapters/${chapterId}/locks`)
  assert.equal(activeAgain.value.items[0].status, "active")

  const blockedDelete = await call(`/chapters/${chapterId}`, "DELETE")
  assert.equal(blockedDelete.status, 409, blockedDelete.text)

  // Deterministic apply gate: insert a ready AgentRun that removes the locked sentence.
  const gateChapter = await call(`/chapters/${chapterId}`)
  assert.equal(gateChapter.status, 200, gateChapter.text)
  const runId = "run_p0_lock_gate"
  const now = new Date().toISOString()
  const db = new DatabaseSync(dbPath)
  try {
    db.prepare("INSERT INTO agent_runs (id,novel_id,data,created_at) VALUES (?,?,?,?)").run(
      runId,
      novelId,
      JSON.stringify({
        id: runId,
        novelId,
        chapterId,
        request: "P0 lock gate",
        status: "ready",
        summary: "",
        error: "",
        steps: [],
        changes: [{
          id: "change_p0_lock_gate",
          kind: "chapter",
          targetId: chapterId,
          title: gateChapter.value.title,
          reason: "P0 lock gate",
          before: gateChapter.value,
          after: { content: "<p>他把信塞进衣襟。海风很冷。</p>" },
          state: "pending",
        }],
        references: [],
        usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, latencyMs: 0 },
        model: "test",
        provider: "test",
        preview: "",
        createdAt: now,
        updatedAt: now,
      }),
      now,
    )
  } finally {
    db.close()
  }
  const blockedApply = await call(`/ai/agent/${runId}/apply`, "POST", {
    novelId,
    selections: [{ id: "change_p0_lock_gate" }],
  })
  assert.equal(blockedApply.status, 409, blockedApply.text)
  assert.match(blockedApply.text, /锁定金句/)
  const unchanged = await call(`/chapters/${chapterId}`)
  assert.match(unchanged.value.content, /他把信收进袖口/)

  const removed = await call(`/chapters/${chapterId}/locks/${created.value.id}`, "DELETE")
  assert.equal(removed.status, 200, removed.text)
  const empty = await call(`/chapters/${chapterId}/locks`)
  assert.equal(empty.value.items.length, 0)

  const applied = await call(`/ai/agent/${runId}/apply`, "POST", {
    novelId,
    selections: [{ id: "change_p0_lock_gate" }],
  })
  assert.equal(applied.status, 200, applied.text)
  const appliedChapter = await call(`/chapters/${chapterId}`)
  assert.match(appliedChapter.value.content, /他把信塞进衣襟/)

  const ambiguousChapter = await call("/chapters", "POST", {
    novelId,
    title: "第二章 重复",
    content: "<p>他把信收进袖口。他把信收进袖口。</p>",
  })
  assert.equal(ambiguousChapter.status, 201, ambiguousChapter.text)
  const ambiguous = await call(`/chapters/${ambiguousChapter.value.id}/locks`, "POST", { quote: "他把信收进袖口。" })
  assert.equal(ambiguous.status, 400, ambiguous.text)

  console.log("P0 lock API: ok")
  failed = false
} catch (error) {
  console.error(error.stack ?? error.message)
} finally {
  child.kill()
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 3000)
    child.once("exit", () => { clearTimeout(timer); resolve() })
  })
  await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  process.exit(failed ? 1 : 0)
}
