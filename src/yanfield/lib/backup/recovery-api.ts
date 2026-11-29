import { ApiError } from "@/lib/api-utils";
import { RecoveryJournalError, type RecoveryManifest } from "./recovery-journal";

const SAFE_ID = /^[A-Za-z0-9-]{8,96}$/;

function recoveryPath(id: string | undefined, suffix: string): string {
  return `recovery.${id && SAFE_ID.test(id) ? id : "unknown"}.${suffix}`;
}

export function recoveryApiError(
  status: number,
  code: string,
  child: string,
  path: string,
  message: string,
): ApiError {
  return new ApiError(message, status, {
    code,
    errors: [{ code: child, path, message: child.toLowerCase().replaceAll("_", " ") }],
  });
}

/** Single mapping boundary: filesystem/journal details never leak to HTTP. */
export function toRecoveryApiError(error: RecoveryJournalError, recoveryId?: string): ApiError {
  const details = error.details && typeof error.details === "object"
    ? error.details as Record<string, unknown>
    : {};
  switch (error.code) {
    case "RECOVERY_INVALID_ID":
      return recoveryApiError(400, "RECOVERY_INVALID", "RECOVERY_INVALID_ID", "recovery.id", "恢复日志 ID 无效");
    case "RECOVERY_MANIFEST_CORRUPT":
    case "RECOVERY_MANIFEST_INVALID":
    case "RECOVERY_MANIFEST_VERSION":
    case "RECOVERY_MANIFEST_DB":
    case "RECOVERY_MANIFEST_ASSETS":
    case "RECOVERY_MANIFEST_ASSET_PATH":
    case "RECOVERY_MANIFEST_ASSET_HASH":
      return recoveryApiError(409, "RECOVERY_INVALID", "RECOVERY_ARTIFACT_CORRUPT", recoveryPath(recoveryId, "manifest"), "恢复日志清单损坏或无效");
    case "RECOVERY_INVALID_TRANSITION": {
      const from = String(details.from ?? "");
      const to = String(details.to ?? "");
      const child = from === "ROLLED_BACK"
        ? "RECOVERY_ALREADY_ROLLED_BACK"
        : (from === "PREPARING" || from === "ROLLING_BACK") && to === "CLEANED"
          ? "RECOVERY_IN_PROGRESS"
          : "RECOVERY_NOT_READY";
      return recoveryApiError(409, "RECOVERY_STATE_CONFLICT", child, recoveryPath(recoveryId, "status"), "恢复日志当前状态不允许此操作");
    }
    default:
      return recoveryApiError(409, "RECOVERY_INVALID", "RECOVERY_ARTIFACT_CORRUPT", recoveryPath(recoveryId, "manifest"), "恢复日志无法使用");
  }
}

export function recoveryArtifacts(
  manifest: RecoveryManifest,
): { dbPath: string; assetPaths: Array<{ relPath: string; path: string }> } {
  // The concrete filesystem root is supplied by recovery-service; this helper
  // only normalizes public, relative artifact paths for API responses.
  return {
    dbPath: `recovery.${manifest.recoveryId}.db`,
    assetPaths: manifest.assets.map((asset) => ({
      relPath: asset.relPath,
      path: `recovery.${manifest.recoveryId}.assets.${asset.relPath}`,
    })),
  };
}
