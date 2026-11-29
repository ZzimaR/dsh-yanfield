/** P0-2 asset-safe recovery journal: manifest validation, state machine, atomic IO. */
import assert from "node:assert/strict"
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "esbuild"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p0-recovery-"))
const outfile = path.join(dir, "journal.mjs")
const sha = "a".repeat(64)

try {
  await build({
    entryPoints: [path.join(root, "src/yanfield/lib/backup/recovery-journal.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    alias: { "@": path.join(root, "src/yanfield") },
    logLevel: "silent",
  })
  const {
    validateRecoveryManifest, canRollbackManifest, transitionRecoveryManifest,
    reconcileRecoveryManifest, createRecoveryId, writeRecoveryManifestAtomic, readRecoveryManifest,
  } = await import(pathToFileURL(outfile).href)

  const manifest = {
    journalVersion: 1,
    recoveryId: "2026-11-29T12-00-00-000Z-abcdef",
    createdAt: "2026-11-29T12:00:00.000Z",
    reason: "backup_restore",
    sourceBackupName: "fixture.yanfield",
    status: "READY",
    phase: "DONE",
    dbSnapshot: { path: "db.sqlite", schemaVersion: 17, sizeBytes: 1024, sha256: sha, walCleared: true },
    assetSafe: true,
    liveAssetsRoot: "yanfield-assets",
    assets: [{ relPath: "img/cover.png", sizeBytes: 32, sha256: sha, movedFromLive: true }],
    expiresAt: "2026-12-06T12:00:00.000Z",
    pinned: false,
  }

  assert.deepEqual(validateRecoveryManifest(manifest), [])
  assert.equal(canRollbackManifest(manifest), true)
  assert.equal(canRollbackManifest({ ...manifest, assetSafe: false }), false)
  assert.equal(canRollbackManifest({ ...manifest, status: "ROLLED_BACK" }), false)

  const dirty = { ...manifest, recoveryId: "../escape", assets: [{ ...manifest.assets[0], relPath: "../secret" }] }
  const issues = validateRecoveryManifest(dirty)
  assert.ok(issues.some((issue) => issue.code === "RECOVERY_MANIFEST_ID"))
  assert.ok(issues.some((issue) => issue.code === "RECOVERY_ASSET_PATH"))

  const rolling = transitionRecoveryManifest(manifest, "ROLLING_BACK", "CAPTURE_CURRENT")
  assert.equal(rolling.status, "ROLLING_BACK")
  assert.equal(rolling.phase, "CAPTURE_CURRENT")
  assert.throws(() => transitionRecoveryManifest(manifest, "ROLLED_BACK", "DONE"), /不能从 READY/)
  const rolled = transitionRecoveryManifest(rolling, "ROLLED_BACK", "DONE")
  assert.equal(rolled.status, "ROLLED_BACK")
  assert.ok(rolled.rolledBackAt)

  // Four critical states: PREPARING, CAPTURE_CURRENT, APPLYING_RESTORE, ROLLED_BACK.
  const preparing = { ...manifest, status: "PREPARING", phase: "PREPARING" }
  const interrupted = reconcileRecoveryManifest(preparing, { dbExists: true, postRestoreExists: false })
  assert.equal(interrupted.action, "MARK_FAILED")
  assert.equal(interrupted.status, "FAILED_RECONCILED")
  assert.equal(interrupted.phase, "FAILED")

  assert.equal(reconcileRecoveryManifest(rolling, { dbExists: true, postRestoreExists: false }).action, "REVERT_TO_READY")
  assert.equal(reconcileRecoveryManifest(rolling, { dbExists: true, postRestoreExists: true }).action, "RESUME_ROLLBACK")

  const applying = { ...manifest, status: "ROLLING_BACK", phase: "APPLYING_RESTORE" }
  const resumed = reconcileRecoveryManifest(applying, { dbExists: true, postRestoreExists: true })
  assert.equal(resumed.action, "RESUME_ROLLBACK")
  assert.equal(resumed.status, "ROLLING_BACK")
  assert.equal(resumed.phase, "APPLYING_RESTORE")

  assert.equal(reconcileRecoveryManifest(rolled, { dbExists: true, postRestoreExists: true }).action, "CLEAN_POST_RESTORE")
  assert.equal(reconcileRecoveryManifest(manifest, { dbExists: true, postRestoreExists: false }).action, "NONE")
  assert.match(createRecoveryId(new Date("2026-11-29T12:00:00.000Z"), "abcdef"), /^2026-11-29T12-00-00-000Z-abcdef$/)

  const recoveryDir = path.join(dir, "recovery", manifest.recoveryId)
  await writeRecoveryManifestAtomic(recoveryDir, manifest)
  assert.deepEqual(await readRecoveryManifest(recoveryDir), manifest)
  await mkdir(recoveryDir, { recursive: true })
  await writeFile(path.join(recoveryDir, "manifest.json"), "{ broken", "utf8")
  await assert.rejects(readRecoveryManifest(recoveryDir), (error) => error.code === "RECOVERY_MANIFEST_CORRUPT")

  console.log("P0 recovery journal: ok")
} finally {
  await rm(dir, { recursive: true, force: true })
}
