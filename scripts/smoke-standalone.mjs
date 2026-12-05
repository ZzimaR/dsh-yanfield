/**
 * Standalone smoke test: boots dist/standalone/server.mjs in a temp dir
 * (no DSH anywhere) and exercises static serving, the API surface,
 * provider fallbacks, and the local auth adapter.
 */
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { DatabaseSync } from "node:sqlite"
import { tmpdir } from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"
import assert from "node:assert/strict"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-standalone-"))
const dbPath = path.join(dir, "custom.db")

const child = spawn(process.execPath, [path.join(root, "dist", "standalone", "server.mjs")], {
  env: { ...process.env, YANFIELD_DB_PATH: dbPath, YANFIELD_PORT: "0", DEEPSEEK_API_KEY: "" },
  stdio: ["ignore", "pipe", "pipe"],
})

let stdout = ""
let stderr = ""
child.stdout.on("data", (chunk) => { stdout += String(chunk) })
child.stderr.on("data", (chunk) => { stderr += String(chunk) })

function waitForReady(timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`独立版服务未在 ${timeoutMs}ms 内就绪\n${stdout}\n${stderr}`)), timeoutMs)
    const check = () => {
      for (const line of stdout.split(/\r?\n/)) {
        if (!line.startsWith("{")) continue
        try {
          const parsed = JSON.parse(line)
          if (parsed.event === "yanfield-standalone-ready" && parsed.url && parsed.token) {
            clearTimeout(timer)
            resolve({ url: parsed.url, authUrl: parsed.authUrl, token: parsed.token })
            return
          }
        } catch { /* not the ready line */ }
      }
    }
    child.stdout.on("data", check)
    check()
  })
}

let failed = false
try {
  const { url, authUrl, token } = await waitForReady(30000)
  assert.ok(url.startsWith("http://127.0.0.1:"), "服务必须只绑定回环地址")
  assert.ok(authUrl?.includes(`token=${token}`), "ready 事件必须返回带令牌地址")

  const unauthApi = await fetch(`${url}/yanfield/api/system`)
  assert.equal(unauthApi.status, 401, "未带会话令牌的 API 请求必须被拒绝")
  const unauthMcp = await fetch(`${url}/yanfield/api/mcp/servers`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ servers: [] }),
  })
  assert.equal(unauthMcp.status, 401, "未带会话令牌的 MCP 配置修改必须被拒绝")

  const unauthPage = await fetch(`${url}/`)
  assert.equal(unauthPage.status, 401, "未带会话令牌的首页请求必须被拒绝")
  const handoff = await fetch(authUrl, { redirect: "manual" })
  assert.equal(handoff.status, 302, "带令牌访问首页应 302 交换 HttpOnly 会话 Cookie")
  const setCookie = handoff.headers.get("set-cookie") ?? ""
  assert.ok(setCookie.includes("HttpOnly") && setCookie.includes("SameSite=Strict"), `Cookie 安全属性缺失: ${setCookie}`)
  const sessionCookie = setCookie.split(";")[0]

  const authedHeaders = { "x-yanfield-token": token }
  const api = (target, init = {}) => fetch(target, { ...init, headers: { ...authedHeaders, ...(init.headers ?? {}) } })

  const page = await fetch(`${url}/`, { headers: { cookie: sessionCookie } })
  assert.equal(page.status, 200)
  assert.ok(page.headers.get("content-security-policy")?.includes("script-src 'self'"), "首页响应缺少严格 CSP")
  assert.equal(page.headers.get("x-frame-options"), "DENY")
  assert.ok((await page.text()).includes('id="root"'), "首页 HTML 缺少挂载点")

  const app = await fetch(`${url}/app.js`)
  assert.equal(app.status, 200)
  assert.ok(app.headers.get("content-type")?.includes("javascript"))
  assert.ok((await app.text()).length > 10000, "浏览器产物过小")

  const themeInit = await fetch(`${url}/theme-init.js`)
  assert.equal(themeInit.status, 200)

  const system = await (await api(`${url}/yanfield/api/system`)).json()
  assert.ok(system.version, "system 缺少版本")
  assert.equal(system.dbPath, dbPath, "数据库路径没有跟随 YANFIELD_DB_PATH")

  const ipv6Host = await fetch(`${url}/yanfield/api/system`, {
    headers: { ...authedHeaders, host: `[::1]:${new URL(url).port}` },
  })
  assert.equal(ipv6Host.status, 200, "IPv6 回环 Host 应被正确解析")

  const crossSiteFetch = await api(`${url}/yanfield/api/system`, {
    headers: { "sec-fetch-site": "cross-site" },
  })
  assert.equal(crossSiteFetch.status, 403, "Sec-Fetch-Site: cross-site 必须被拒绝")

  const recoveryList = await api(`${url}/yanfield/api/recovery`)
  assert.equal(recoveryList.status, 200)
  assert.ok(Array.isArray((await recoveryList.json()).items), "recovery list must return items")
  const invalidRecovery = await api(`${url}/yanfield/api/recovery/${encodeURIComponent("../escape")}`)
  assert.equal(invalidRecovery.status, 400)
  assert.equal((await invalidRecovery.json()).details.code, "RECOVERY_INVALID")
  const missingRecovery = await api(`${url}/yanfield/api/recovery/missing-id`)
  assert.equal(missingRecovery.status, 404)
  assert.equal((await missingRecovery.json()).details.code, "RECOVERY_NOT_FOUND")

  const recoveryId = "fixture-ready"
  const recoveryDir = path.join(dir, "recovery", recoveryId)
  await mkdir(recoveryDir, { recursive: true })
  const snapshotPath = path.join(recoveryDir, "db.sqlite")
  const snapshotReader = new DatabaseSync(dbPath, { readOnly: true })
  snapshotReader.prepare("VACUUM INTO ?").run(snapshotPath)
  snapshotReader.close()
  const snapshotBytes = await readFile(snapshotPath)
  const now = new Date().toISOString()
  await writeFile(path.join(recoveryDir, "manifest.json"), JSON.stringify({
    journalVersion: 1,
    recoveryId,
    createdAt: now,
    reason: "backup_restore",
    sourceBackupName: "fixture.yanfield",
    status: "READY",
    phase: "DONE",
    dbSnapshot: { path: "db.sqlite", schemaVersion: 17, sizeBytes: snapshotBytes.length, sha256: createHash("sha256").update(snapshotBytes).digest("hex"), walCleared: true },
    assetSafe: true,
    liveAssetsRoot: "assets",
    assets: [],
    expiresAt: new Date(Date.now() + 7 * 86400000).toISOString(),
    pinned: false,
  }), "utf8")
  const recoveryEntry = await api(`${url}/yanfield/api/recovery/${recoveryId}`)
  assert.equal(recoveryEntry.status, 200)
  assert.equal((await recoveryEntry.json()).canRollback, true)
  const pin = await api(`${url}/yanfield/api/recovery/${recoveryId}`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ pinned: true }),
  })
  const pinText = await pin.text()
  assert.equal(pin.status, 200, pinText)
  assert.equal(JSON.parse(pinText).pinned, true)
  const invalidPin = await api(`${url}/yanfield/api/recovery/${recoveryId}`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ pinned: "yes" }),
  })
  assert.equal(invalidPin.status, 400)
  const invalidPinBody = await invalidPin.json()
  assert.equal(invalidPinBody.details.code, "RECOVERY_INVALID")
  assert.equal(invalidPinBody.details.errors[0].code, "RECOVERY_PIN_INVALID")
  const prune = await api(`${url}/yanfield/api/recovery/prune`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({}),
  })
  const pruneText = await prune.text()
  assert.equal(prune.status, 200, pruneText)
  assert.equal(JSON.parse(pruneText).removed, 0)
  const rollback = await api(`${url}/yanfield/api/recovery/${recoveryId}/rollback`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirm: true }),
  })
  const rollbackText = await rollback.text()
  assert.equal(rollback.status, 200, rollbackText)
  assert.equal(JSON.parse(rollbackText).status, "ROLLED_BACK")
  const rollbackAgain = await api(`${url}/yanfield/api/recovery/${recoveryId}/rollback`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirm: true }),
  })
  assert.equal(rollbackAgain.status, 409)
  assert.equal((await rollbackAgain.json()).details.errors[0].code, "RECOVERY_ALREADY_ROLLED_BACK")

  const novels = await (await api(`${url}/yanfield/api/novels`)).json()
  assert.ok(Array.isArray(novels.items) && novels.items.length >= 1, "首次启动应有示例作品")
  const baseline = novels.items.length

  const created = await api(`${url}/yanfield/api/novels`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "独立版冒烟作品" }),
  })
  assert.equal(created.status, 201)
  const novel = await created.json()
  assert.ok(novel.id)
  const chapter = await api(`${url}/yanfield/api/chapters`, {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ novelId: novel.id, title: "检索测试章", content: "<p>星河渡口秘语出现在这一章。</p>" }),
  })
  assert.equal(chapter.status, 201)
  const chapterRow = await chapter.json()
  const found = await (await api(`${url}/yanfield/api/search?q=${encodeURIComponent("星河渡口")}&novelId=${novel.id}`)).json()
  assert.ok(found.items.some((item) => item.type === "chapter" && item.id === chapterRow.id), "FTS should find inserted chapter")
  await api(`${url}/yanfield/api/chapters/${chapterRow.id}`, {
    method: "PATCH", headers: { "content-type": "application/json" },
    body: JSON.stringify({ content: "<p>潮汐灯塔新的线索。</p>" }),
  })
  const oldHit = await (await api(`${url}/yanfield/api/search?q=${encodeURIComponent("星河渡口")}&novelId=${novel.id}`)).json()
  const newHit = await (await api(`${url}/yanfield/api/search?q=${encodeURIComponent("潮汐灯塔")}&novelId=${novel.id}`)).json()
  assert.ok(!oldHit.items.some((item) => item.id === chapterRow.id), "FTS update trigger should remove old content")
  assert.ok(newHit.items.some((item) => item.id === chapterRow.id), "FTS update trigger should index new content")
  const removed = await api(`${url}/yanfield/api/novels/${novel.id}`, { method: "DELETE" })
  assert.equal(removed.status, 200)
  const after = await (await api(`${url}/yanfield/api/novels`)).json()
  assert.equal(after.items.length, baseline, "删除作品后数量应还原")

  const harness = await (await api(`${url}/yanfield/api/providers/harness`)).json()
  assert.deepEqual(harness.routes, [], "无宿主时不应有 DSH 路由")
  assert.equal(harness.current, null)

  const providers = await (await api(`${url}/yanfield/api/providers`)).json()
  assert.ok(providers.items.some((item) => item.kind === "demo"), "应内置离线演示服务")

  const crossSite = await api(`${url}/yanfield/api/system`, { headers: { origin: "http://evil.example" } })
  assert.equal(crossSite.status, 403, "跨站 Origin 必须被拒绝")

  const notJson = await api(`${url}/yanfield/api/system`, {
    method: "POST",
    headers: { "content-type": "text/plain" },
    body: "action=open-data-dir",
  })
  assert.equal(notJson.status, 415, "非 JSON 请求必须被拒绝")

  const missing = await fetch(`${url}/nope`)
  assert.equal(missing.status, 404)

  const schedule = await (await api(`${url}/yanfield/api/backup/schedule`)).json()
  assert.equal(schedule.schedule.enabled, false, "schedule should default to disabled")
  await api(`${url}/yanfield/api/backup/schedule`, {
    method: "PATCH", headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled: true, frequency: "daily", time: "02:00", retention: 2 }),
  })
  for (let i = 0; i < 3; i++) {
    const response = await api(`${url}/yanfield/api/backup/schedule/run`, {
      method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "run" }),
    })
    const result = await response.json()
    assert.ok(response.ok, `scheduled backup failed: ${JSON.stringify(result)}`)
    assert.ok(result.file?.endsWith(".yanfield"), "scheduled backup should return a file")
  }
  const backupFiles = (await readdir(path.join(dir, "backups"))).filter((name) => name.endsWith(".yanfield"))
  assert.equal(backupFiles.length, 2, "retention should keep only the latest two backups")
  await api(`${url}/yanfield/api/backup/schedule`, {
    method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ enabled: false }),
  })

  console.log("[yanfield] standalone smoke ok (static shell, system/novels CRUD, recovery list/errors, FTS insert/update triggers, demo provider, no harness routes, cross-site rejection, JSON-only guard, scheduled backups + retention)")
} catch (error) {
  failed = true
  console.error("[yanfield] standalone smoke FAILED:", error.message)
  if (stderr) console.error(stderr)
} finally {
  child.kill("SIGTERM")
  await new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill("SIGKILL"); resolve() }, 5000)
    child.on("exit", () => { clearTimeout(timer); resolve() })
  })
  await rm(dir, { recursive: true, force: true }).catch(() => undefined)
}
if (failed) process.exit(1)
