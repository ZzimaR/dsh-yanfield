/** P0-2 recovery service: adapter, F14-F16, legacy snapshots, workspace lock. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { DatabaseSync } from "node:sqlite"
import { build } from "esbuild"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p0-recovery-service-"))
process.env.YANFIELD_DB_PATH = path.join(dir, "yanfield.db")
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex")

try {
  const nextServerStub = path.join(dir, "next-server.mjs")
  await writeFile(nextServerStub, "export const NextResponse = { json: (body, init) => ({ status: init?.status ?? 200, body }) }\n", "utf8")
  await build({
    entryPoints: [
      path.join(root, "src/yanfield/lib/backup/recovery-service.ts"),
      path.join(root, "src/yanfield/lib/backup/recovery-journal.ts"),
      path.join(root, "src/yanfield/lib/workspace/mutation-lock.ts"),
    ],
    bundle: true,
    format: "esm",
    platform: "node",
    outdir: path.join(dir, "bundle"),
    entryNames: "[name]",
    alias: { "@": path.join(root, "src/yanfield"), "next/server": nextServerStub },
    logLevel: "silent",
  })
  const service = await import(pathToFileURL(path.join(dir, "bundle/recovery-service.js")).href)
  const lockModule = await import(pathToFileURL(path.join(dir, "bundle/mutation-lock.js")).href)
  const recoveryId = "2026-11-29T12-00-00-000Z-abcdef"
  const recoveryDir = path.join(dir, "recovery", recoveryId)
  const assetsDir = path.join(recoveryDir, "assets", "img")
  await mkdir(assetsDir, { recursive: true })
  const dbPath = path.join(recoveryDir, "db.sqlite")
  const db = new DatabaseSync(dbPath)
  db.exec("CREATE TABLE fixture (id TEXT PRIMARY KEY, value TEXT)")
  db.close()
  const dbBytes = await readFile(dbPath)
  const assetBytes = Buffer.from("fixture-image")
  await writeFile(path.join(assetsDir, "a.png"), assetBytes)

  const manifest = {
    journalVersion: 1,
    recoveryId,
    createdAt: "2026-11-29T12:00:00.000Z",
    reason: "backup_restore",
    sourceBackupName: "fixture.yanfield",
    status: "READY",
    phase: "DONE",
    dbSnapshot: { path: "db.sqlite", schemaVersion: 17, sizeBytes: dbBytes.length, sha256: sha(dbBytes), walCleared: true },
    assetSafe: true,
    liveAssetsRoot: "assets",
    assets: [{ relPath: "img/a.png", sizeBytes: assetBytes.length, sha256: sha(assetBytes), movedFromLive: true }],
    expiresAt: "2026-12-06T12:00:00.000Z",
    pinned: false,
  }
  const { writeRecoveryManifestAtomic } = await import(pathToFileURL(path.join(dir, "bundle/recovery-journal.js")).href)
  await writeRecoveryManifestAtomic(recoveryDir, manifest)

  const list = await service.listRecoveryEntries()
  const entry = list.find((item) => item.recoveryId === recoveryId)
  assert.ok(entry)
  assert.equal(entry.canRollback, true)
  assert.equal(entry.assetSafe, true)
  assert.equal((await service.validateRecoveryArtifacts(recoveryId)).assetCount, 1)

  const pinned = await service.setRecoveryPinned(recoveryId, true)
  assert.equal(pinned.pinned, true)
  assert.equal((await service.getRecoveryEntry(recoveryId)).pinned, true)

  async function writeJournal(id, status, createdAt, expiresAt) {
    const journalDir = path.join(dir, "recovery", id)
    await mkdir(journalDir, { recursive: true })
    await writeFile(path.join(journalDir, "db.sqlite"), dbBytes)
    await writeRecoveryManifestAtomic(journalDir, {
      ...manifest,
      recoveryId: id,
      status,
      phase: "DONE",
      createdAt,
      expiresAt,
      assets: [],
      pinned: false,
    })
  }

  const pinnedManifest = { ...manifest, createdAt: "2026-11-01T12:00:00.000Z", expiresAt: "2026-11-02T12:00:00.000Z", pinned: true }
  await writeRecoveryManifestAtomic(recoveryDir, pinnedManifest)
  await writeJournal("recovery-newest-ready", "READY", "2026-11-29T12:00:00.000Z", "2026-12-06T12:00:00.000Z")
  await writeJournal("recovery-old-ready", "READY", "2026-11-01T12:00:00.000Z", "2026-11-02T12:00:00.000Z")
  await writeJournal("recovery-old-terminal", "ROLLED_BACK", "2026-11-01T12:00:00.000Z", "2026-11-02T12:00:00.000Z")
  const pruned = await service.pruneRecoveryEntries({ keep: 1, olderThanDays: 1 })
  assert.equal(pruned.removed, 2)
  assert.ok(pruned.freedBytes > 0)
  const remaining = new Set((await service.listRecoveryEntries()).map(item => item.recoveryId))
  assert.equal(remaining.has(recoveryId), true)
  assert.equal(remaining.has("recovery-newest-ready"), true)
  assert.equal(remaining.has("recovery-old-ready"), false)
  assert.equal(remaining.has("recovery-old-terminal"), false)

  await assert.rejects(service.getRecoveryEntry("../escape"), (error) => {
    assert.equal(error.status, 400)
    assert.equal(error.details.code, "RECOVERY_INVALID")
    assert.equal(error.details.errors[0].code, "RECOVERY_INVALID_ID")
    assert.equal(error.details.errors[0].path, "recovery.id")
    return true
  })
  await assert.rejects(service.getRecoveryEntry("missing-id"), (error) => {
    assert.equal(error.status, 404)
    assert.equal(error.details.code, "RECOVERY_NOT_FOUND")
    assert.equal(error.details.errors[0].code, "RECOVERY_ID_NOT_FOUND")
    return true
  })

  await writeFile(path.join(recoveryDir, "manifest.json"), "{ broken", "utf8")
  await assert.rejects(service.getRecoveryEntry(recoveryId), (error) => {
    assert.equal(error.status, 409)
    assert.equal(error.details.code, "RECOVERY_INVALID")
    assert.equal(error.details.errors[0].code, "RECOVERY_ARTIFACT_CORRUPT")
    assert.equal(error.details.errors[0].path, `recovery.${recoveryId}.manifest`)
    return true
  })
  await writeRecoveryManifestAtomic(recoveryDir, manifest)

  await rm(dbPath)
  await assert.rejects(service.validateRecoveryArtifacts(recoveryId), (error) => {
    assert.equal(error.details.errors[0].code, "RECOVERY_ARTIFACT_MISSING")
    return true
  })
  await writeFile(dbPath, dbBytes)
  await writeFile(dbPath, Buffer.concat([dbBytes, Buffer.from("tamper")]))
  await assert.rejects(service.validateRecoveryArtifacts(recoveryId), (error) => {
    assert.equal(error.details.errors[0].code, "RECOVERY_ARTIFACT_CORRUPT")
    return true
  })
  await writeFile(dbPath, dbBytes)

  const legacyName = "yanfield-before-restore-legacy.db"
  await writeFile(path.join(dir, legacyName), dbBytes)
  const legacy = await service.getRecoveryEntry("yanfield-before-restore-legacy")
  assert.equal(legacy.legacySnapshot, true)
  assert.equal(legacy.assetSafe, false)
  assert.equal(legacy.canRollback, false)
  await assert.rejects(service.validateRecoveryArtifacts("yanfield-before-restore-legacy"), (error) => {
    assert.equal(error.status, 422)
    assert.equal(error.details.errors[0].code, "RECOVERY_NOT_ASSET_SAFE")
    return true
  })

  const lock = lockModule.tryAcquireWorkspaceMutationLock("test")
  assert.ok(lock)
  assert.equal(lockModule.isWorkspaceMutationLocked(), true)
  assert.equal(lockModule.tryAcquireWorkspaceMutationLock("other"), null)
  assert.equal(lock.release(), true)
  assert.equal(lockModule.isWorkspaceMutationLocked(), false)
  assert.equal(lock.release(), false)

  console.log("P0 recovery service: ok")
} finally {
  await rm(dir, { recursive: true, force: true })
}
