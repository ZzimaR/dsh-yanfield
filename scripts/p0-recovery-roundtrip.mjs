/** P0-2 standalone real-disk roundtrip: restore B over A, mutate assets, rollback to A. */
import assert from "node:assert/strict"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { DatabaseSync } from "node:sqlite"
import { fileURLToPath } from "node:url"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p0-roundtrip-"))
const pngA = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==", "base64")
const pngB = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYPj/HwADAgH/5ncLrgAAAABJRU5ErkJggg==", "base64")
let server

async function startServer(name) {
  const dbPath = path.join(dir, `${name}.db`)
  const child = spawn(process.execPath, [path.join(root, "dist/standalone/server.mjs")], {
    env: { ...process.env, YANFIELD_DB_PATH: dbPath, YANFIELD_PORT: "0", DEEPSEEK_API_KEY: "" },
    stdio: ["ignore", "pipe", "pipe"],
  })
  let stdout = ""
  let stderr = ""
  child.stdout.on("data", (chunk) => { stdout += String(chunk) })
  child.stderr.on("data", (chunk) => { stderr += String(chunk) })
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server ${name} not ready\n${stdout}\n${stderr}`)), 30000)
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
  return { child, dbPath, base: `${ready.url}/yanfield/api`, token: ready.token }
}

async function stopServer(handle) {
  if (!handle) return
  handle.child.kill()
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 3000)
    handle.child.once("exit", () => { clearTimeout(timer); resolve() })
  })
}

async function json(handle, route, method = "GET", body) {
  const response = await fetch(handle.base + route, {
    method,
    headers: { "x-yanfield-token": handle.token, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  let value = text
  try { value = JSON.parse(text) } catch {}
  return { status: response.status, value, text }
}

async function createAsset(handle, novelId, name, bytes) {
  const result = await json(handle, "/assets", "POST", {
    novelId, name, mime: "image/png", dataBase64: bytes.toString("base64"),
  })
  assert.equal(result.status, 201, result.text)
  return result.value
}

async function backupForm(handle, bytes, mode, fingerprint) {
  const form = new FormData()
  form.set("file", new Blob([bytes]), "roundtrip.yanfield")
  form.set("mode", mode)
  if (fingerprint) form.set("fingerprint", fingerprint)
  const response = await fetch(`${handle.base}/backup/import`, {
    method: "POST", headers: { "x-yanfield-token": handle.token, "X-Yanfield-Backup": "1" }, body: form,
  })
  const text = await response.text()
  let value = text
  try { value = JSON.parse(text) } catch {}
  return { status: response.status, value, text }
}

let failed = true

function insertMeme(dbPath, novelId) {
  const db = new DatabaseSync(dbPath)
  try {
    db.exec("PRAGMA busy_timeout = 5000")
    const now = new Date().toISOString()
    db.prepare(`INSERT INTO memes
      (id,novel_id,phrase,normalized_phrase,category,tags,tone,intensity,adaptation,cooldown_days,enabled,source,deleted_at,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      "meme_roundtrip", novelId, "回环热梗", "回环热梗", "测试", "[]", "", "medium", "auto", 14, 1, "", null, now, now,
    )
  } finally {
    db.close()
  }
}

function readMeme(dbPath, phrase) {
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    return db.prepare("SELECT phrase FROM memes WHERE phrase = ? AND deleted_at IS NULL").get(phrase)
  } finally {
    db.close()
  }
}
try {
  // Build backup B in an isolated database.
  const source = await startServer("source-b")
  const novelB = await json(source, "/novels", "POST", { title: "Roundtrip B" })
  assert.equal(novelB.status, 201, novelB.text)
  const assetB = await createAsset(source, novelB.value.id, "b.png", pngB)
  insertMeme(source.dbPath, novelB.value.id)
  const exported = await fetch(`${source.base}/backup/export`, {
    method: "POST", headers: { "x-yanfield-token": source.token, "content-type": "application/json" }, body: JSON.stringify({ scope: "all" }),
  })
  assert.equal(exported.status, 200)
  const backupBytes = Buffer.from(await exported.arrayBuffer())
  await stopServer(source)

  // Initial state A.
  server = await startServer("target-a")
  const systemA = await json(server, "/system")
  assert.equal(systemA.status, 200, systemA.text)
  const revisionA = systemA.value.workspaceRevision
  assert.match(revisionA, /^[a-f0-9-]{36}$/i)
  const novelA = await json(server, "/novels", "POST", { title: "Roundtrip A" })
  assert.equal(novelA.status, 201, novelA.text)
  const assetA = await createAsset(server, novelA.value.id, "a.png", pngA)
  const originalAPath = path.join(server.dbPath, "..", assetA.relativePath)
  assert.deepEqual(await readFile(originalAPath), pngA)

  const preview = await backupForm(server, backupBytes, "preview")
  assert.equal(preview.status, 200, preview.text)
  assert.deepEqual(preview.value.blockingErrors, [])
  const restored = await backupForm(server, backupBytes, "restore", preview.value.fingerprint)
  assert.equal(restored.status, 200, restored.text)
  assert.equal(restored.value.assetSafe, true)
  assert.ok(restored.value.recoveryId)
  const revisionB = restored.value.workspaceRevision
  assert.match(revisionB, /^[a-f0-9-]{36}$/i)
  assert.notEqual(revisionB, revisionA)
  const systemB = await json(server, "/system")
  assert.equal(systemB.value.workspaceRevision, revisionB)
  assert.ok(readMeme(server.dbPath, "回环热梗"))
  const assetBAfter = await fetch(`${server.base}/assets/${assetB.id}?v=${encodeURIComponent(revisionB)}`, { headers: { "x-yanfield-token": server.token } })
  assert.equal(assetBAfter.status, 200)
  assert.match(assetBAfter.headers.get("cache-control") ?? "", /no-store/)
  assert.equal(assetBAfter.headers.get("x-yanfield-revision"), revisionB)
  assert.deepEqual(Buffer.from(await assetBAfter.arrayBuffer()), pngB)
  assert.equal((await fetch(`${server.base}/assets/${assetA.id}`, { headers: { "x-yanfield-token": server.token } })).status, 404)

  // Mutate the restored live assets before rollback.
  const liveBPath = path.join(server.dbPath, "..", assetB.relativePath)
  await writeFile(liveBPath, Buffer.from("tampered-after-restore"))
  await writeFile(path.join(server.dbPath, "..", "assets", "post-restore-extra.bin"), Buffer.from("extra"))

  const rolled = await json(server, `/recovery/${restored.value.recoveryId}/rollback`, "POST", { confirm: true })
  assert.equal(rolled.status, 200, rolled.text)
  assert.equal(rolled.value.status, "ROLLED_BACK")
  const revisionAfterRollback = rolled.value.workspaceRevision
  assert.match(revisionAfterRollback, /^[a-f0-9-]{36}$/i)
  assert.notEqual(revisionAfterRollback, revisionB)
  const systemAfterRollback = await json(server, "/system")
  assert.equal(systemAfterRollback.value.workspaceRevision, revisionAfterRollback)
  const assetAAfter = await fetch(`${server.base}/assets/${assetA.id}?v=${encodeURIComponent(revisionAfterRollback)}`, { headers: { "x-yanfield-token": server.token } })
  assert.equal(assetAAfter.status, 200)
  assert.match(assetAAfter.headers.get("cache-control") ?? "", /no-store/)
  assert.equal(assetAAfter.headers.get("x-yanfield-revision"), revisionAfterRollback)
  assert.deepEqual(Buffer.from(await assetAAfter.arrayBuffer()), pngA)
  assert.equal((await fetch(`${server.base}/assets/${assetB.id}`, { headers: { "x-yanfield-token": server.token } })).status, 404)
  await assert.rejects(readFile(path.join(server.dbPath, "..", "assets", "post-restore-extra.bin")))
  const novels = await json(server, "/novels")
  assert.ok(novels.value.items.some((novel) => novel.id === novelA.value.id))
  assert.ok(!novels.value.items.some((novel) => novel.id === novelB.value.id))
  assert.equal(readMeme(server.dbPath, "回环热梗"), undefined)

  await stopServer(server)
  server = await startServer("target-a")
  const systemRestarted = await json(server, "/system")
  assert.equal(systemRestarted.value.workspaceRevision, revisionAfterRollback)
  const assetARestarted = await fetch(`${server.base}/assets/${assetA.id}?v=${encodeURIComponent(revisionAfterRollback)}`, { headers: { "x-yanfield-token": server.token } })
  assert.deepEqual(Buffer.from(await assetARestarted.arrayBuffer()), pngA)

  console.log("P0 recovery roundtrip: ok")
  failed = false
} catch (error) {
  console.error(error.stack ?? error.message)
} finally {
  await stopServer(server)
  await rm(dir, { recursive: true, force: true }).catch(() => undefined)
  process.exit(failed ? 1 : 0)
}
