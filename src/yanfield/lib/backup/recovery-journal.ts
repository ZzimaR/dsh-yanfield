import { mkdir, open, readFile, rename, rm } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import path from "node:path";

/**
 * Asset-safe recovery journal. The manifest lives outside the main database
 * because a restore/rollback replaces the database file itself.
 *
 * This module is pure except for the explicit read/write helpers, so the
 * state machine and validation can be unit-tested without a database.
 */

export type RecoveryStatus =
  | "PREPARING"
  | "READY"
  | "ROLLING_BACK"
  | "ROLLED_BACK"
  | "FAILED_RECONCILED"
  | "CLEANED";

export type RecoveryPhase =
  | "PREPARING"
  | "CAPTURE_CURRENT"
  | "APPLYING_RESTORE"
  | "FINALIZING"
  | "DONE"
  | "FAILED";

export interface RecoveryAsset {
  relPath: string;
  sizeBytes: number;
  sha256: string;
  movedFromLive: boolean;
}

export interface RecoveryManifest {
  journalVersion: 1;
  recoveryId: string;
  createdAt: string;
  reason: "backup_restore" | "manual";
  sourceBackupName: string;
  status: RecoveryStatus;
  phase: RecoveryPhase;
  dbSnapshot: {
    path: "db.sqlite";
    schemaVersion: number;
    sizeBytes: number;
    sha256: string;
    walCleared: boolean;
  };
  assetSafe: boolean;
  liveAssetsRoot: string;
  assets: RecoveryAsset[];
  expiresAt: string;
  pinned: boolean;
  rolledBackAt?: string;
}

export interface RecoveryIssue {
  code: string;
  path: string;
  message: string;
}

export class RecoveryJournalError extends Error {
  code: string;
  path: string;
  details?: unknown;
  constructor(message: string, code: string, at = "$", details?: unknown) {
    super(message);
    this.name = "RecoveryJournalError";
    this.code = code;
    this.path = at;
    this.details = details;
  }
}

const STATUSES: readonly RecoveryStatus[] = ["PREPARING", "READY", "ROLLING_BACK", "ROLLED_BACK", "FAILED_RECONCILED", "CLEANED"];
const PHASES: readonly RecoveryPhase[] = ["PREPARING", "CAPTURE_CURRENT", "APPLYING_RESTORE", "FINALIZING", "DONE", "FAILED"];
const SHA256 = /^[a-f0-9]{64}$/;
const RECOVERY_ID = /^[A-Za-z0-9-]{8,96}$/;

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function safeRelativePath(value: string): boolean {
  if (!value || value.startsWith("/") || value.includes("\\") || value.includes("\0")) return false;
  return value.split("/").every((part) => part && part !== "." && part !== "..");
}

function dateString(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

/** Validate a manifest and collect all paths, not just the first error. */
export function validateRecoveryManifest(value: unknown): RecoveryIssue[] {
  const issues: RecoveryIssue[] = [];
  const add = (code: string, at: string, message: string) => issues.push({ code, path: at, message });
  if (!record(value)) {
    add("RECOVERY_MANIFEST_INVALID", "$", "manifest must be an object");
    return issues;
  }
  if (value.journalVersion !== 1) add("RECOVERY_MANIFEST_VERSION", "journalVersion", "unsupported journal version");
  if (typeof value.recoveryId !== "string" || !RECOVERY_ID.test(value.recoveryId)) add("RECOVERY_MANIFEST_ID", "recoveryId", "invalid recovery id");
  if (!dateString(value.createdAt)) add("RECOVERY_MANIFEST_DATE", "createdAt", "invalid createdAt");
  if (!dateString(value.expiresAt)) add("RECOVERY_MANIFEST_DATE", "expiresAt", "invalid expiresAt");
  if (value.reason !== "backup_restore" && value.reason !== "manual") add("RECOVERY_MANIFEST_REASON", "reason", "invalid reason");
  if (typeof value.sourceBackupName !== "string") add("RECOVERY_MANIFEST_SOURCE", "sourceBackupName", "sourceBackupName must be a string");
  if (!STATUSES.includes(value.status as RecoveryStatus)) add("RECOVERY_MANIFEST_STATUS", "status", "invalid status");
  if (!PHASES.includes(value.phase as RecoveryPhase)) add("RECOVERY_MANIFEST_PHASE", "phase", "invalid phase");
  if (typeof value.assetSafe !== "boolean") add("RECOVERY_MANIFEST_ASSET_SAFE", "assetSafe", "assetSafe must be boolean");
  if (typeof value.liveAssetsRoot !== "string") add("RECOVERY_MANIFEST_LIVE_ASSETS", "liveAssetsRoot", "liveAssetsRoot must be a string");
  if (value.pinned !== undefined && typeof value.pinned !== "boolean") add("RECOVERY_MANIFEST_PINNED", "pinned", "pinned must be boolean");
  if (value.rolledBackAt !== undefined && !dateString(value.rolledBackAt)) add("RECOVERY_MANIFEST_DATE", "rolledBackAt", "invalid rolledBackAt");

  const db = value.dbSnapshot;
  if (!record(db)) {
    add("RECOVERY_MANIFEST_DB", "dbSnapshot", "dbSnapshot must be an object");
  } else {
    if (db.path !== "db.sqlite") add("RECOVERY_MANIFEST_DB", "dbSnapshot.path", "snapshot path must be db.sqlite");
    if (typeof db.schemaVersion !== "number" || !Number.isSafeInteger(db.schemaVersion) || db.schemaVersion < 1) add("RECOVERY_MANIFEST_DB", "dbSnapshot.schemaVersion", "invalid schema version");
    if (typeof db.sizeBytes !== "number" || !Number.isSafeInteger(db.sizeBytes) || db.sizeBytes < 0) add("RECOVERY_MANIFEST_DB", "dbSnapshot.sizeBytes", "invalid size");
    if (typeof db.sha256 !== "string" || !SHA256.test(db.sha256)) add("RECOVERY_MANIFEST_DB", "dbSnapshot.sha256", "invalid sha256");
    if (typeof db.walCleared !== "boolean") add("RECOVERY_MANIFEST_DB", "dbSnapshot.walCleared", "walCleared must be boolean");
  }

  if (!Array.isArray(value.assets)) {
    add("RECOVERY_MANIFEST_ASSETS", "assets", "assets must be an array");
  } else if (value.assets.length > 100_000) {
    add("RECOVERY_MANIFEST_ASSETS", "assets", "assets exceeds the safety limit");
  } else {
    value.assets.forEach((asset, index) => {
      const at = `assets[${index}]`;
      if (!record(asset)) { add("RECOVERY_ASSET_INVALID", at, "asset must be an object"); return; }
      if (typeof asset.relPath !== "string" || !safeRelativePath(asset.relPath)) add("RECOVERY_ASSET_PATH", `${at}.relPath`, "unsafe relative path");
      if (typeof asset.sizeBytes !== "number" || !Number.isSafeInteger(asset.sizeBytes) || asset.sizeBytes < 0) add("RECOVERY_ASSET_SIZE", `${at}.sizeBytes`, "invalid size");
      if (typeof asset.sha256 !== "string" || !SHA256.test(asset.sha256)) add("RECOVERY_ASSET_HASH", `${at}.sha256`, "invalid sha256");
      if (typeof asset.movedFromLive !== "boolean") add("RECOVERY_ASSET_STATE", `${at}.movedFromLive`, "movedFromLive must be boolean");
    });
  }
  return issues;
}

export function assertRecoveryManifest(value: unknown): asserts value is RecoveryManifest {
  const issues = validateRecoveryManifest(value);
  if (issues.length) {
    throw new RecoveryJournalError("恢复日志格式无效", "RECOVERY_MANIFEST_INVALID", issues[0].path, { issues });
  }
}

/** Only an asset-safe READY journal may be rolled back. Legacy raw DB snapshots are refused. */
export function canRollbackManifest(manifest: RecoveryManifest): boolean {
  return manifest.status === "READY"
    && manifest.assetSafe === true
    && manifest.dbSnapshot.walCleared === true
    && manifest.assets.every((asset) => asset.movedFromLive === true);
}

const TRANSITIONS: Record<RecoveryStatus, readonly RecoveryStatus[]> = {
  PREPARING: ["READY", "FAILED_RECONCILED", "CLEANED"],
  READY: ["ROLLING_BACK", "CLEANED"],
  ROLLING_BACK: ["READY", "ROLLED_BACK", "FAILED_RECONCILED"],
  ROLLED_BACK: ["CLEANED"],
  FAILED_RECONCILED: ["CLEANED"],
  CLEANED: [],
};

export function transitionRecoveryManifest(
  manifest: RecoveryManifest,
  status: RecoveryStatus,
  phase: RecoveryPhase,
  now = new Date().toISOString(),
): RecoveryManifest {
  if (!TRANSITIONS[manifest.status].includes(status)) {
    throw new RecoveryJournalError(
      `恢复日志不能从 ${manifest.status} 进入 ${status}`,
      "RECOVERY_INVALID_TRANSITION",
      "status",
      { from: manifest.status, to: status },
    );
  }
  const next: RecoveryManifest = { ...manifest, status, phase };
  if (status === "ROLLED_BACK") next.rolledBackAt = now;
  assertRecoveryManifest(next);
  return next;
}

export type RecoveryReconcileAction =
  | "NONE"
  | "REVERT_TO_READY"
  | "RESUME_ROLLBACK"
  | "MARK_FAILED"
  | "CLEAN_POST_RESTORE";

export interface RecoveryDiskState {
  dbExists: boolean;
  postRestoreExists: boolean;
}

/** Cold-start reconciliation for a manifest left in an intermediate phase. */
export function reconcileRecoveryManifest(
  manifest: RecoveryManifest,
  disk: RecoveryDiskState,
): { action: RecoveryReconcileAction; status: RecoveryStatus; phase: RecoveryPhase; reason: string } {
  if (manifest.status === "PREPARING") {
    return { action: "MARK_FAILED", status: "FAILED_RECONCILED", phase: "FAILED", reason: "PREPARING was interrupted before the snapshot was ready" };
  }
  if (manifest.status === "ROLLING_BACK") {
    if (manifest.phase === "CAPTURE_CURRENT" && !disk.postRestoreExists) {
      return { action: "REVERT_TO_READY", status: "READY", phase: "DONE", reason: "live assets were not captured yet" };
    }
    return { action: "RESUME_ROLLBACK", status: "ROLLING_BACK", phase: "APPLYING_RESTORE", reason: "resume the idempotent rollback swap" };
  }
  if (manifest.status === "ROLLED_BACK" && disk.postRestoreExists) {
    return { action: "CLEAN_POST_RESTORE", status: "ROLLED_BACK", phase: "DONE", reason: "rollback committed; clean captured post-restore state" };
  }
  return { action: "NONE", status: manifest.status, phase: manifest.phase, reason: "no recovery action required" };
}

export function createRecoveryId(now = new Date(), suffix = randomBytes(3).toString("hex")): string {
  return `${now.toISOString().replace(/[:.]/g, "-")}-${suffix}`;
}

export function recoveryDirectory(root: string, recoveryId: string): string {
  if (!RECOVERY_ID.test(recoveryId)) {
    throw new RecoveryJournalError("恢复日志 ID 无效", "RECOVERY_INVALID_ID", "recoveryId");
  }
  return path.join(root, recoveryId);
}

/** Write manifest.json through .tmp + fsync + rename; never overwrite a partial JSON in place. */
export async function writeRecoveryManifestAtomic(dir: string, manifest: RecoveryManifest): Promise<void> {
  assertRecoveryManifest(manifest);
  await mkdir(dir, { recursive: true });
  const target = path.join(dir, "manifest.json");
  const temporary = path.join(dir, `.manifest.${process.pid}.${Date.now()}.${randomBytes(4).toString("hex")}.tmp`);
  const handle = await open(temporary, "w");
  try {
    await handle.writeFile(JSON.stringify(manifest, null, 2), "utf8");
    await handle.sync();
  } finally {
    await handle.close();
  }
  try {
    await rename(temporary, target);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}

export async function readRecoveryManifest(dir: string): Promise<RecoveryManifest> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await readFile(path.join(dir, "manifest.json"), "utf8"));
  } catch {
    throw new RecoveryJournalError("恢复日志清单损坏或缺失", "RECOVERY_MANIFEST_CORRUPT", "manifest.json");
  }
  assertRecoveryManifest(parsed);
  return parsed;
}
