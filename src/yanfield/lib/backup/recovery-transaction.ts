import { createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { chmod, cp, lstat, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { getDb, getDbPath, SCHEMA_VERSION } from "@/lib/db";
import { validAssetBytes } from "@/lib/universe/assets";
import { validAssetMetadata } from "@/lib/universe/asset-policy";
import { liveAssetsRoot, recoveryRoot } from "./recovery-service";
import {
  createRecoveryId,
  recoveryDirectory,
  transitionRecoveryManifest,
  writeRecoveryManifestAtomic,
  type RecoveryAsset,
  type RecoveryManifest,
} from "./recovery-journal";

export interface RestoreAssetPayload {
  id: string;
  dataBase64: string;
}

export interface RestoreAssetRow {
  id: string;
  novel_id?: string;
  name?: string;
  relative_path?: string;
  mime?: string;
  size?: number;
  sha256?: string;
  width?: number | null;
  height?: number | null;
  created_at?: string;
}

export interface RestoreJournalInput {
  sourceBackupName: string;
  assets: RestoreAssetPayload[];
  assetFiles: RestoreAssetRow[];
}

export interface RestoreJournal {
  recoveryId: string;
  dir: string;
  stagingDir: string;
  stagingAssets: string;
  manifest: RecoveryManifest;
}

function dataRoot(): string {
  return path.dirname(getDbPath());
}

async function exists(target: string): Promise<boolean> {
  try { await stat(target); return true } catch { return false }
}

export async function moveDirectory(source: string, target: string): Promise<void> {
  if (!await exists(source)) {
    await mkdir(target, { recursive: true });
    return;
  }
  await mkdir(path.dirname(target), { recursive: true });
  await rm(target, { recursive: true, force: true });
  await rename(source, target);
}

/** Copy the journal's old assets back while retaining the journal copy for crash resume. */
export async function copyDirectory(source: string, target: string): Promise<void> {
  await rm(target, { recursive: true, force: true })
  if (!await exists(source)) {
    await mkdir(target, { recursive: true })
    return
  }
  await mkdir(path.dirname(target), { recursive: true })
  await cp(source, target, { recursive: true, force: true })
}

async function walkFiles(root: string, relative = ""): Promise<string[]> {
  const target = path.join(root, relative)
  const info = await lstat(target)
  if (info.isSymbolicLink()) return []
  if (info.isFile()) return [relative]
  if (!info.isDirectory()) return []
  const result: string[] = []
  for (const name of await readdir(target)) {
    const child = relative ? `${relative}/${name}` : name
    result.push(...await walkFiles(root, child))
  }
  return result
}

export async function captureAssetManifest(root: string): Promise<RecoveryAsset[]> {
  if (!await exists(root)) return []
  const files = await walkFiles(root)
  const result: RecoveryAsset[] = []
  for (const relPath of files) {
    const bytes = await readFile(path.join(root, relPath))
    result.push({
      relPath,
      sizeBytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
      movedFromLive: false,
    })
  }
  return result.sort((a, b) => a.relPath.localeCompare(b.relPath))
}

export async function captureDatabaseSnapshot(target: string): Promise<{ sizeBytes: number; sha256: string }> {
  const dbPath = getDbPath()
  await mkdir(path.dirname(target), { recursive: true })
  getDb().exec("PRAGMA wal_checkpoint(TRUNCATE)")
  const reader = new DatabaseSync(dbPath, { readOnly: true })
  try {
    await rm(target, { force: true })
    reader.prepare("VACUUM INTO ?").run(target)
    if (process.platform !== "win32") await chmod(target, 0o600)
  } finally {
    reader.close()
  }
  const bytes = await readFile(target)
  return { sizeBytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }
}

async function stageAssets(input: RestoreJournalInput, stagingAssets: string): Promise<void> {
  await mkdir(stagingAssets, { recursive: true })
  const rows = new Map(input.assetFiles.map((row) => [row.id, row]))
  for (const payload of input.assets) {
    const row = rows.get(payload.id)
    if (!row) throw new Error(`asset metadata missing: ${payload.id}`)
    const asset = {
      id: String(row.id),
      novelId: String(row.novel_id ?? ""),
      name: String(row.name ?? ""),
      relativePath: String(row.relative_path ?? ""),
      mime: String(row.mime ?? ""),
      size: Number(row.size),
      sha256: String(row.sha256 ?? ""),
      width: row.width == null ? null : Number(row.width),
      height: row.height == null ? null : Number(row.height),
      createdAt: String(row.created_at ?? ""),
    }
    if (!validAssetMetadata(asset)) throw new Error(`asset metadata invalid: ${payload.id}`)
    const bytes = Buffer.from(payload.dataBase64, "base64")
    if (!validAssetBytes(asset, bytes)) throw new Error(`asset bytes invalid: ${payload.id}`)
    const relativePath = asset.relativePath.replace(/^assets\//, "")
    const target = path.resolve(stagingAssets, relativePath)
    if (target !== stagingAssets && !target.startsWith(`${stagingAssets}${path.sep}`)) throw new Error("asset path escapes staging directory")
    await mkdir(path.dirname(target), { recursive: true })
    const temporary = `${target}.${createHash("sha256").update(payload.id).digest("hex").slice(0, 8)}.tmp`
    await writeFile(temporary, bytes, { flag: "wx", mode: 0o600 })
    await rename(temporary, target)
  }
}

/** Create a PREPARING journal and stage validated backup assets without touching live assets. */
export async function createRestoreJournal(input: RestoreJournalInput): Promise<RestoreJournal> {
  const recoveryId = createRecoveryId()
  const dir = recoveryDirectory(recoveryRoot(), recoveryId)
  const stagingDir = path.join(recoveryRoot(), `.staging-${recoveryId}`)
  const stagingAssets = path.join(stagingDir, "assets")
  await mkdir(dir, { recursive: true })
  await mkdir(stagingAssets, { recursive: true })
  await stageAssets(input, stagingAssets)
  const dbSnapshot = await captureDatabaseSnapshot(path.join(dir, "db.sqlite"))
  const assets = await captureAssetManifest(liveAssetsRoot())
  const now = new Date()
  const manifest: RecoveryManifest = {
    journalVersion: 1,
    recoveryId,
    createdAt: now.toISOString(),
    reason: "backup_restore",
    sourceBackupName: input.sourceBackupName,
    status: "PREPARING",
    phase: "PREPARING",
    dbSnapshot: { path: "db.sqlite", schemaVersion: SCHEMA_VERSION, ...dbSnapshot, walCleared: true },
    assetSafe: false,
    liveAssetsRoot: "assets",
    assets,
    expiresAt: new Date(now.getTime() + 7 * 86400000).toISOString(),
    pinned: false,
  }
  await writeRecoveryManifestAtomic(dir, manifest)
  return { recoveryId, dir, stagingDir, stagingAssets, manifest }
}

/** Move old live assets into the journal and staged backup assets into place. */
export async function activateRestoreAssets(journal: RestoreJournal): Promise<RecoveryManifest> {
  const journalAssets = path.join(journal.dir, "assets")
  await moveDirectory(liveAssetsRoot(), journalAssets)
  await moveDirectory(journal.stagingAssets, liveAssetsRoot())
  const manifest: RecoveryManifest = {
    ...journal.manifest,
    phase: "APPLYING_RESTORE",
    assetSafe: true,
    assets: journal.manifest.assets.map((asset) => ({ ...asset, movedFromLive: true })),
  }
  await writeRecoveryManifestAtomic(journal.dir, manifest)
  journal.manifest = manifest
  return manifest
}

export async function completeRestoreJournal(journal: RestoreJournal): Promise<RecoveryManifest> {
  const manifest = transitionRecoveryManifest(journal.manifest, "READY", "DONE")
  await writeRecoveryManifestAtomic(journal.dir, manifest)
  journal.manifest = manifest
  await rm(journal.stagingDir, { recursive: true, force: true })
  return manifest
}

/** Best-effort in-process compensation before the database transaction commits. */
export async function compensateRestoreJournal(journal: RestoreJournal): Promise<void> {
  const failedAssets = path.join(journal.dir, "post-restore", "assets")
  await moveDirectory(liveAssetsRoot(), failedAssets)
  await moveDirectory(path.join(journal.dir, "assets"), liveAssetsRoot())
  const manifest = transitionRecoveryManifest(journal.manifest, "FAILED_RECONCILED", "FAILED")
  await writeRecoveryManifestAtomic(journal.dir, manifest)
  journal.manifest = manifest
  await rm(journal.stagingDir, { recursive: true, force: true }).catch(() => undefined)
}
