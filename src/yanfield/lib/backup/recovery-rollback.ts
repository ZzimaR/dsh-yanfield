import { createHash } from "node:crypto";
import { existsSync, readdirSync } from "node:fs";
import { copyFile, mkdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { bumpWorkspaceRevision, closeDatabase, getDb, getDbPath } from "@/lib/db";
import { booksRootDir, closeAllBookMemoryDbs } from "@/lib/memory/db";
import { rebuildBookMemoryFromDisk } from "@/lib/memory/ledger";
import { liveAssetsRoot, getRecoveryManifest, validateRecoveryArtifacts } from "./recovery-service";
import { recoveryApiError } from "./recovery-api";
import { captureDatabaseSnapshot, copyDirectory, moveDirectory } from "./recovery-transaction";
import {
  transitionRecoveryManifest,
  writeRecoveryManifestAtomic,
  type RecoveryManifest,
} from "./recovery-journal";

async function verifyLiveAssets(manifest: RecoveryManifest): Promise<void> {
  for (const asset of manifest.assets) {
    const target = path.resolve(liveAssetsRoot(), asset.relPath);
    if (target !== liveAssetsRoot() && !target.startsWith(`${liveAssetsRoot()}${path.sep}`)) {
      throw recoveryApiError(409, "RECOVERY_INVALID", "RECOVERY_ARTIFACT_CORRUPT", `recovery.${manifest.recoveryId}.assets.${asset.relPath}`, "恢复资产路径不安全")
    }
    let bytes: Buffer
    try { bytes = await readFile(target) } catch {
      throw recoveryApiError(409, "RECOVERY_INVALID", "RECOVERY_ARTIFACT_MISSING", `recovery.${manifest.recoveryId}.assets.${asset.relPath}`, "回滚后的资产文件缺失")
    }
    if (bytes.length !== asset.sizeBytes || createHash("sha256").update(bytes).digest("hex") !== asset.sha256) {
      throw recoveryApiError(409, "RECOVERY_INVALID", "RECOVERY_ARTIFACT_CORRUPT", `recovery.${manifest.recoveryId}.assets.${asset.relPath}`, "回滚后的资产校验失败")
    }
  }
}

async function replaceDatabase(snapshotPath: string): Promise<{ schemaVersion: number; books: number }> {
  const target = getDbPath()
  closeDatabase()
  await copyFile(snapshotPath, target)
  await rm(`${target}-wal`, { force: true })
  await rm(`${target}-shm`, { force: true })
  const db = getDb()
  const integrity = db.prepare("PRAGMA integrity_check").get() as { integrity_check?: string } | undefined
  if (integrity?.integrity_check !== "ok") {
    throw recoveryApiError(409, "RECOVERY_INVALID", "RECOVERY_ARTIFACT_CORRUPT", "recovery.current.db", "回滚后的数据库完整性检查失败")
  }
  const schemaVersion = Number((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version)
  const books = Number((db.prepare("SELECT COUNT(*) AS count FROM novels").get() as { count: number }).count)
  return { schemaVersion, books }
}

/** A failed swap must reopen the post-restore database, never a partially written target. */
async function replaceDatabaseWithFallback(snapshotPath: string, fallbackPath: string): Promise<{ schemaVersion: number; books: number }> {
  try {
    return await replaceDatabase(snapshotPath)
  } catch (error) {
    await replaceDatabase(fallbackPath).catch(() => undefined)
    throw error
  }
}

async function restorePostRestoreState(postRestore: string): Promise<void> {
  closeAllBookMemoryDbs()
  await replaceDatabase(path.join(postRestore, "db.sqlite"))
  await moveDirectory(liveAssetsRoot(), path.join(postRestore, "rollback-failed-assets"))
  await moveDirectory(path.join(postRestore, "assets"), liveAssetsRoot())
  const postRestoreBooks = path.join(postRestore, "books")
  if (existsSync(postRestoreBooks)) {
    await moveDirectory(postRestoreBooks, booksRootDir())
    rebuildExistingBookMemoriesFromDisk()
  }
}

function rebuildExistingBookMemoriesFromDisk(): void {
  const root = booksRootDir()
  if (!existsSync(root)) return
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue
    const bookDir = path.join(root, entry.name)
    if (existsSync(path.join(bookDir, "chapters")) || existsSync(path.join(bookDir, "ledger"))) {
      try {
        rebuildBookMemoryFromDisk(entry.name, { syncToMainDb: false })
      } catch {
        /* best effort rebuild for non-critical derived index */
      }
    }
  }
}

/**
 * Three-phase rollback. The workspace mutation lock must be held by the caller.
 * The recovery snapshot is copied, never moved, so an interrupted swap can resume.
 */
export async function rollbackRecovery(id: string): Promise<{
  recoveryId: string;
  status: "ROLLED_BACK";
  schemaVersion: number;
  assetCount: number;
  books: number;
  workspaceRevision: string;
}> {
  const { manifest: current, dir } = await getRecoveryManifest(id)
  if (current.status === "ROLLED_BACK") {
    throw recoveryApiError(409, "RECOVERY_STATE_CONFLICT", "RECOVERY_ALREADY_ROLLED_BACK", `recovery.${id}.status`, "恢复日志已经回滚，不能重复回滚")
  }
  if (current.status !== "READY") {
    throw recoveryApiError(409, "RECOVERY_STATE_CONFLICT", "RECOVERY_NOT_READY", `recovery.${id}.status`, "恢复日志当前不是可回滚状态")
  }
  const validated = await validateRecoveryArtifacts(id)
  const manifest = validated.manifest
  const postRestore = path.join(dir, "post-restore")
  await mkdir(postRestore, { recursive: true })

  let phaseManifest = transitionRecoveryManifest(manifest, "ROLLING_BACK", "CAPTURE_CURRENT")
  await writeRecoveryManifestAtomic(dir, phaseManifest)
  closeAllBookMemoryDbs()
  await captureDatabaseSnapshot(path.join(postRestore, "db.sqlite"))
  await moveDirectory(liveAssetsRoot(), path.join(postRestore, "assets"))
  if (existsSync(booksRootDir())) {
    await moveDirectory(booksRootDir(), path.join(postRestore, "books"))
  }

  phaseManifest = { ...phaseManifest, phase: "APPLYING_RESTORE" }
  await writeRecoveryManifestAtomic(dir, phaseManifest)
  await copyDirectory(path.join(dir, "assets"), liveAssetsRoot())
  const journalBooks = path.join(dir, "books")
  if (existsSync(journalBooks)) {
    await copyDirectory(journalBooks, booksRootDir())
  }

  let result: { schemaVersion: number; books: number }
  try {
    result = await replaceDatabaseWithFallback(validated.dbPath, path.join(postRestore, "db.sqlite"))
    await verifyLiveAssets(manifest)
    if (existsSync(journalBooks)) rebuildExistingBookMemoriesFromDisk()
  } catch (error) {
    // Restore both halves of the post-restore state so READY remains retryable.
    // If compensation itself fails, keep ROLLING_BACK for cold-start resume.
    try {
      await restorePostRestoreState(postRestore)
      const ready = transitionRecoveryManifest(phaseManifest, "READY", "DONE")
      await writeRecoveryManifestAtomic(dir, ready)
    } catch { /* keep ROLLING_BACK for cold-start reconciliation */ }
    throw error
  }

  const workspaceRevision = bumpWorkspaceRevision()
  const rolled = transitionRecoveryManifest(phaseManifest, "ROLLED_BACK", "DONE")
  await writeRecoveryManifestAtomic(dir, rolled)
  return {
    recoveryId: id,
    status: "ROLLED_BACK",
    schemaVersion: result.schemaVersion,
    assetCount: manifest.assets.length,
    books: result.books,
    workspaceRevision,
  }
}

/** Idempotent cold-start continuation for a journal left in APPLYING_RESTORE. */
export async function resumeRecoveryRollback(id: string): Promise<{
  recoveryId: string;
  status: "ROLLED_BACK";
  schemaVersion: number;
  assetCount: number;
  books: number;
  workspaceRevision: string;
}> {
  const { manifest: current, dir } = await getRecoveryManifest(id)
  if (current.status === "ROLLED_BACK") {
    throw recoveryApiError(409, "RECOVERY_STATE_CONFLICT", "RECOVERY_ALREADY_ROLLED_BACK", `recovery.${id}.status`, "恢复日志已经回滚，不能重复回滚")
  }
  if (current.status !== "ROLLING_BACK") {
    throw recoveryApiError(409, "RECOVERY_STATE_CONFLICT", "RECOVERY_NOT_READY", `recovery.${id}.status`, "恢复日志当前不是可续跑的回滚状态")
  }
  const validated = await validateRecoveryArtifacts(id, { allowRollingBack: true })
  const manifest = validated.manifest
  const postRestore = path.join(dir, "post-restore")
  try { await stat(postRestore) } catch {
    throw recoveryApiError(409, "RECOVERY_STATE_CONFLICT", "RECOVERY_IN_PROGRESS", `recovery.${id}.status`, "回滚现场尚未捕获，无法续跑")
  }
  const phaseManifest: RecoveryManifest = { ...manifest, phase: "APPLYING_RESTORE" }
  await writeRecoveryManifestAtomic(dir, phaseManifest)
  closeAllBookMemoryDbs()
  await copyDirectory(path.join(dir, "assets"), liveAssetsRoot())
  const journalBooks = path.join(dir, "books")
  if (existsSync(journalBooks)) {
    await copyDirectory(journalBooks, booksRootDir())
  }
  const result = await replaceDatabaseWithFallback(validated.dbPath, path.join(postRestore, "db.sqlite"))
  await verifyLiveAssets(manifest)
  if (existsSync(journalBooks)) rebuildExistingBookMemoriesFromDisk()
  const workspaceRevision = bumpWorkspaceRevision()
  const rolled = transitionRecoveryManifest(phaseManifest, "ROLLED_BACK", "DONE")
  await writeRecoveryManifestAtomic(dir, rolled)
  return {
    recoveryId: id,
    status: "ROLLED_BACK",
    schemaVersion: result.schemaVersion,
    assetCount: manifest.assets.length,
    books: result.books,
    workspaceRevision,
  }
}
