import { DatabaseSync } from "node:sqlite";
import { lstat, readdir, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import { getDbPath } from "@/lib/db";
import { sha256 } from "@/lib/provenance/hash";
import { ApiError } from "@/lib/api-utils";
import type { RecoveryEntry } from "@/lib/backup-format";
import {
  canRollbackManifest,
  readRecoveryManifest,
  reconcileRecoveryManifest,
  recoveryDirectory,
  writeRecoveryManifestAtomic,
  type RecoveryManifest,
  type RecoveryStatus,
} from "./recovery-journal";
import { recoveryApiError, toRecoveryApiError } from "./recovery-api";

function dataRoot(): string {
  return path.dirname(getDbPath());
}

export function recoveryRoot(): string {
  return path.join(dataRoot(), "recovery");
}

export function liveAssetsRoot(): string {
  return path.join(dataRoot(), "assets");
}

async function exists(target: string): Promise<boolean> {
  try { await stat(target); return true } catch { return false }
}

function legacyId(filename: string): string {
  return filename.replace(/\.db$/i, "");
}

async function legacyEntry(filename: string): Promise<RecoveryEntry> {
  const file = path.join(dataRoot(), filename);
  const info = await stat(file)
  return {
    recoveryId: legacyId(filename),
    status: "LEGACY",
    createdAt: info.mtime.toISOString(),
    assetSafe: false,
    legacySnapshot: true,
    assetCount: 0,
    dbSizeBytes: info.size,
    recoveryFile: filename,
    canRollback: false,
    canCleanup: true,
  }
}

async function journalEntry(id: string, manifest: RecoveryManifest): Promise<RecoveryEntry> {
  const dir = recoveryDirectory(recoveryRoot(), id)
  const db = path.join(dir, "db.sqlite")
  const dbInfo = await stat(db).catch(() => null)
  const reconciliation = reconcileRecoveryManifest(manifest, {
    dbExists: Boolean(dbInfo),
    postRestoreExists: await exists(path.join(dir, "post-restore")),
  })
  const canCleanup = ["ROLLED_BACK", "FAILED_RECONCILED", "CLEANED", "READY"].includes(manifest.status)
  return {
    recoveryId: id,
    status: manifest.status,
    phase: manifest.phase,
    createdAt: manifest.createdAt,
    expiresAt: manifest.expiresAt,
    reason: manifest.reason,
    sourceBackupName: manifest.sourceBackupName,
    sourceSchema: manifest.dbSnapshot.schemaVersion,
    assetSafe: manifest.assetSafe,
    legacySnapshot: false,
    assetCount: manifest.assets.length,
    dbSizeBytes: dbInfo?.size ?? manifest.dbSnapshot.sizeBytes,
    recoveryFile: `recovery/${id}/db.sqlite`,
    canRollback: canRollbackManifest(manifest),
    canCleanup,
    pinned: manifest.pinned,
    reconcileAction: reconciliation.action,
  }
}

export async function listRecoveryEntries(): Promise<RecoveryEntry[]> {
  const root = recoveryRoot()
  // Do not create or mutate the directory during a read; an empty list is valid.
  let names: string[] = []
  try { names = await readdir(root) } catch { /* no recovery workspace yet */ }
  const entries: RecoveryEntry[] = []
  for (const name of names) {
    if (name.startsWith(".")) continue
    const dir = path.join(root, name)
    const info = await stat(dir).catch(() => null)
    if (!info?.isDirectory()) continue
    try {
      const manifest = await readRecoveryManifest(dir)
      if (manifest.recoveryId !== name) {
        const error = toRecoveryApiError(Object.assign(new Error("recovery id mismatch"), { code: "RECOVERY_MANIFEST_INVALID", path: "recoveryId" }), name)
        entries.push({
          recoveryId: name, status: "CORRUPT", createdAt: info.mtime.toISOString(), assetSafe: false,
          legacySnapshot: false, assetCount: 0, dbSizeBytes: 0, recoveryFile: `recovery/${name}/db.sqlite`,
          canRollback: false, canCleanup: false,
          corruptError: { code: error.details && typeof error.details === "object" && "errors" in error.details ? String((error.details as { errors: Array<{ code: string }> }).errors[0]?.code ?? "RECOVERY_ARTIFACT_CORRUPT") : "RECOVERY_ARTIFACT_CORRUPT", path: `recovery.${name}.manifest` },
        })
        continue
      }
      entries.push(await journalEntry(name, manifest))
    } catch (cause) {
      const error = cause instanceof Error && "code" in cause
        ? toRecoveryApiError(cause as Parameters<typeof toRecoveryApiError>[0], name)
        : recoveryApiError(409, "RECOVERY_INVALID", "RECOVERY_ARTIFACT_CORRUPT", `recovery.${name}.manifest`, "恢复日志清单损坏")
      const details = error.details as { errors?: Array<{ code: string; path: string }> } | undefined
      entries.push({
        recoveryId: name,
        status: "CORRUPT",
        createdAt: info.mtime.toISOString(),
        assetSafe: false,
        legacySnapshot: false,
        assetCount: 0,
        dbSizeBytes: 0,
        recoveryFile: `recovery/${name}/db.sqlite`,
        canRollback: false,
        canCleanup: false,
        corruptError: { code: details?.errors?.[0]?.code ?? "RECOVERY_ARTIFACT_CORRUPT", path: details?.errors?.[0]?.path ?? `recovery.${name}.manifest` },
      })
    }
  }
  let files: string[] = []
  try { files = await readdir(dataRoot()) } catch { /* no data root */ }
  for (const filename of files) {
    if (/^yanfield-before-restore-.*\.db$/i.test(filename)) entries.push(await legacyEntry(filename))
  }
  return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

export async function getRecoveryManifest(id: string): Promise<{ manifest: RecoveryManifest; dir: string }> {
  return manifestFor(id)
}

async function manifestFor(id: string): Promise<{ manifest: RecoveryManifest; dir: string }> {
  let dir: string
  try { dir = recoveryDirectory(recoveryRoot(), id) } catch (error) {
    if (error instanceof Error && "code" in error) throw toRecoveryApiError(error as Parameters<typeof toRecoveryApiError>[0], id)
    throw error
  }
  if (!await exists(dir)) {
    const legacy = path.join(dataRoot(), `${id}.db`)
    if (await exists(legacy)) {
      throw recoveryApiError(422, "RECOVERY_INVALID", "RECOVERY_NOT_ASSET_SAFE", `recovery.${id}`, "遗留裸数据库快照没有资产日志，不能自动回滚")
    }
    throw recoveryApiError(404, "RECOVERY_NOT_FOUND", "RECOVERY_ID_NOT_FOUND", `recovery.${id}`, "恢复日志不存在")
  }
  try {
    return { manifest: await readRecoveryManifest(dir), dir }
  } catch (error) {
    if (error instanceof Error && "code" in error) throw toRecoveryApiError(error as Parameters<typeof toRecoveryApiError>[0], id)
    throw error
  }
}

export async function getRecoveryEntry(id: string): Promise<RecoveryEntry> {
  try { recoveryDirectory(recoveryRoot(), id) } catch (error) {
    if (error instanceof Error && "code" in error) throw toRecoveryApiError(error as Parameters<typeof toRecoveryApiError>[0], id)
    throw error
  }
  const legacy = path.join(dataRoot(), `${id}.db`)
  if (/^yanfield-before-restore-.*\.db$/i.test(`${id}.db`) && await exists(legacy)) return legacyEntry(`${id}.db`)
  const { manifest } = await manifestFor(id)
  return journalEntry(id, manifest)
}

export async function validateRecoveryArtifacts(id: string, options: { allowRollingBack?: boolean } = {}): Promise<{ manifest: RecoveryManifest; dir: string; dbPath: string; assetCount: number }> {
  const { manifest, dir } = await manifestFor(id)
  if (!manifest.assetSafe) {
    throw recoveryApiError(422, "RECOVERY_INVALID", "RECOVERY_NOT_ASSET_SAFE", `recovery.${id}`, "遗留裸数据库快照没有资产日志，不能自动回滚")
  }
  if (!options.allowRollingBack && !canRollbackManifest(manifest)) {
    throw recoveryApiError(409, "RECOVERY_STATE_CONFLICT", "RECOVERY_NOT_READY", `recovery.${id}.status`, "恢复日志当前不是可回滚状态")
  }
  const dbPath = path.join(dir, "db.sqlite")
  let bytes: Buffer
  try { bytes = await readFile(dbPath) } catch {
    throw recoveryApiError(409, "RECOVERY_INVALID", "RECOVERY_ARTIFACT_MISSING", `recovery.${id}.db`, "恢复数据库快照缺失")
  }
  if (bytes.length !== manifest.dbSnapshot.sizeBytes || sha256(bytes) !== manifest.dbSnapshot.sha256) {
    throw recoveryApiError(409, "RECOVERY_INVALID", "RECOVERY_ARTIFACT_CORRUPT", `recovery.${id}.db`, "恢复数据库快照校验失败")
  }
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    const result = db.prepare("PRAGMA integrity_check").get() as { integrity_check?: string } | undefined
    if (result?.integrity_check !== "ok") {
      throw recoveryApiError(409, "RECOVERY_INVALID", "RECOVERY_ARTIFACT_CORRUPT", `recovery.${id}.db`, "恢复数据库完整性检查失败")
    }
  } finally { db.close() }

  const assetsRoot = path.join(dir, "assets")
  for (const asset of manifest.assets) {
    const target = path.resolve(assetsRoot, asset.relPath)
    if (target !== assetsRoot && !target.startsWith(`${assetsRoot}${path.sep}`)) {
      throw recoveryApiError(409, "RECOVERY_INVALID", "RECOVERY_ARTIFACT_CORRUPT", `recovery.${id}.assets.${asset.relPath}`, "恢复资产路径不安全")
    }
    let data: Buffer
    try { data = await readFile(target) } catch {
      throw recoveryApiError(409, "RECOVERY_INVALID", "RECOVERY_ARTIFACT_MISSING", `recovery.${id}.assets.${asset.relPath}`, "恢复资产文件缺失")
    }
    if (data.length !== asset.sizeBytes || sha256(data) !== asset.sha256) {
      throw recoveryApiError(409, "RECOVERY_INVALID", "RECOVERY_ARTIFACT_CORRUPT", `recovery.${id}.assets.${asset.relPath}`, "恢复资产校验失败")
    }
  }
  return { manifest, dir, dbPath, assetCount: manifest.assets.length }
}

export async function setRecoveryPinned(id: string, pinned: boolean): Promise<RecoveryEntry> {
  const { manifest, dir } = await manifestFor(id)
  if (manifest.status === "PREPARING" || manifest.status === "ROLLING_BACK") {
    throw recoveryApiError(409, "RECOVERY_STATE_CONFLICT", "RECOVERY_IN_PROGRESS", `recovery.${id}.status`, "恢复事务进行中，不能修改固定状态")
  }
  const next = { ...manifest, pinned }
  await writeRecoveryManifestAtomic(dir, next)
  return journalEntry(id, next)
}

async function directorySize(dir: string): Promise<number> {
  let total = 0
  let names: string[]
  try { names = await readdir(dir) } catch { return 0 }
  for (const name of names) {
    const target = path.join(dir, name)
    const info = await lstat(target).catch(() => null)
    if (!info) continue
    total += info.isDirectory() ? await directorySize(target) : info.size
  }
  return total
}

/** Conservative GC: pinned + newest N + newest READY are always retained. */
export async function pruneRecoveryEntries(options: { keep?: number; olderThanDays?: number } = {}): Promise<{ removed: number; freedBytes: number }> {
  const entries = (await listRecoveryEntries()).filter((entry) => entry.status !== "CORRUPT")
  const keep = Math.max(1, Math.min(10, Math.floor(Number.isFinite(options.keep) ? options.keep! : 3)))
  const olderThanDays = Math.max(1, Math.min(365, Math.floor(Number.isFinite(options.olderThanDays) ? options.olderThanDays! : 7)))
  const cutoff = Date.now() - olderThanDays * 86400000
  const ordered = [...entries].sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const protectedIds = new Set(ordered.slice(0, keep).map((entry) => entry.recoveryId))
  const newestReady = ordered.find((entry) => entry.status === "READY")
  if (newestReady) protectedIds.add(newestReady.recoveryId)
  let removed = 0
  let freedBytes = 0
  for (const entry of ordered) {
    if (entry.pinned || protectedIds.has(entry.recoveryId)) continue
    const expiredReady = entry.status === "READY" && Boolean(entry.expiresAt && Date.parse(entry.expiresAt) <= cutoff)
    const expiredLegacy = entry.legacySnapshot && Date.parse(entry.createdAt) <= cutoff
    const terminal = ["ROLLED_BACK", "FAILED_RECONCILED", "CLEANED"].includes(entry.status)
    const expiredTerminal = terminal && Date.parse(entry.createdAt) <= cutoff
    if (!expiredReady && !expiredLegacy && !expiredTerminal) continue
    const dir = entry.legacySnapshot ? path.join(dataRoot(), entry.recoveryFile) : recoveryDirectory(recoveryRoot(), entry.recoveryId)
    const size = await directorySize(dir)
    try {
      await cleanupRecovery(entry.recoveryId, true)
    } catch {
      continue
    }
    freedBytes += size
    removed++
  }
  return { removed, freedBytes }
}

export async function cleanupRecovery(id: string, abandon: boolean): Promise<{ removed: boolean }> {
  try { recoveryDirectory(recoveryRoot(), id) } catch (error) {
    if (error instanceof Error && "code" in error) throw toRecoveryApiError(error as Parameters<typeof toRecoveryApiError>[0], id)
    throw error
  }
  const legacy = path.join(dataRoot(), `${id}.db`)
  if (/^yanfield-before-restore-.*\.db$/i.test(`${id}.db`) && await exists(legacy)) {
    if (!abandon) throw recoveryApiError(409, "RECOVERY_STATE_CONFLICT", "RECOVERY_NOT_READY", `recovery.${id}.status`, "清理遗留快照需要显式确认")
    await rm(legacy, { force: true })
    return { removed: true }
  }
  const { manifest, dir } = await manifestFor(id)
  if (manifest.status === "PREPARING" || manifest.status === "ROLLING_BACK") {
    throw recoveryApiError(409, "RECOVERY_STATE_CONFLICT", "RECOVERY_IN_PROGRESS", `recovery.${id}.status`, "恢复事务进行中，不能清理")
  }
  if (manifest.status === "READY" && !abandon) {
    throw recoveryApiError(409, "RECOVERY_STATE_CONFLICT", "RECOVERY_NOT_READY", `recovery.${id}.status`, "放弃可回滚日志需要显式确认")
  }
  await rm(dir, { recursive: true, force: true })
  return { removed: true }
}
