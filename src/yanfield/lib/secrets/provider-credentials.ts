import type { DatabaseSync } from "node:sqlite";
import { decodeSecret } from "@/lib/secrets";
import { getProviderSecret, deleteProviderSecret, setProviderSecret, SecretStoreError } from "./store";

type DbHandle = Pick<DatabaseSync, "prepare" | "exec">;
let defaultDbGetter: (() => DbHandle) | undefined;

export function registerDefaultDbGetter(getter: () => DbHandle): void {
  defaultDbGetter = getter;
}

function officialDeepSeek(kind: string, baseUrl: string): boolean {
  if (kind !== "deepseek") return false;
  const value = baseUrl.trim();
  if (!value) return true;
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host === "api.deepseek.com" || host === "deepseek.com";
  } catch {
    return false;
  }
}

/** DSH-managed env keys stay in memory and are only ever sent to the official endpoint. */
function envProviderKey(kind: string, baseUrl: string): string {
  if (process.env.YANFIELD_IN_DSH !== "1") return "";
  if (!officialDeepSeek(kind, baseUrl)) return "";
  return process.env.DEEPSEEK_API_KEY?.trim() ?? "";
}

export function providerApiKey(providerId: string, legacyValue = "", endpoint?: { kind: string; baseUrl: string }): string {
  const stored = getProviderSecret(providerId);
  if (stored !== undefined) return stored;
  if (endpoint) {
    const envKey = envProviderKey(endpoint.kind, endpoint.baseUrl);
    if (envKey) return envKey;
  }
  return legacyValue;
}

export function rememberProviderApiKey(providerId: string, value: string): void {
  if (value) setProviderSecret(providerId, value);
  else deleteProviderSecret(providerId);
}

export function forgetProviderApiKey(providerId: string): void {
  deleteProviderSecret(providerId);
}

let unrecoverableLegacyProviderIds: string[] = [];

export function getUnrecoverableLegacyProviderIds(): string[] {
  return [...unrecoverableLegacyProviderIds];
}

/**
 * Move legacy providers.api_key values into the vault before the database is read.
 * Callers that already hold the raw handle (the migration path) pass it in so the
 * function never re-enters getDb().
 */
export function migrateLegacyProviderKeys(handle?: DbHandle): { migrated: number; cleared: number; unrecoverable: number } {
  unrecoverableLegacyProviderIds = [];
  const db = handle ?? defaultDbGetter?.();
  if (!db) throw new Error("数据库尚未初始化");
  const exists = db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'providers'").get();
  if (!exists) return { migrated: 0, cleared: 0, unrecoverable: 0 };
  const columns = db.prepare("PRAGMA table_info(providers)").all() as Array<{ name?: string }>;
  if (!columns.some(column => column.name === "api_key")) return { migrated: 0, cleared: 0, unrecoverable: 0 };
  const rows = db.prepare("SELECT id,kind,base_url,api_key FROM providers WHERE api_key <> ''").all() as Array<{
    id: string; kind: string; base_url: string; api_key: string;
  }>;
  let migrated = 0;
  let cleared = 0;
  let unrecoverable = 0;
  for (const row of rows) {
    let legacy = "";
    try {
      legacy = decodeSecret(row.api_key);
    } catch {
      legacy = "";
    }
    if (!legacy) {
      unrecoverableLegacyProviderIds.push(row.id);
      unrecoverable += 1;
      db.prepare("UPDATE providers SET api_key = '' WHERE id = ?").run(row.id);
      cleared += 1;
      console.warn("[yanfield] cleared unrecoverable legacy provider credential:", row.id);
      continue;
    }
    const envKey = process.env.YANFIELD_IN_DSH === "1" ? process.env.DEEPSEEK_API_KEY?.trim() : "";
    if (!(envKey && officialDeepSeek(row.kind, row.base_url) && legacy === envKey)) {
      setProviderSecret(row.id, legacy);
      if (getProviderSecret(row.id) !== legacy) {
        throw new SecretStoreError("凭据回读校验失败，已保留历史数据库原值", "SECRET_STORE_UNAVAILABLE");
      }
      migrated += 1;
    }
    db.prepare("UPDATE providers SET api_key = '' WHERE id = ?").run(row.id);
    cleared += 1;
  }
  if (cleared) {
    db.exec("PRAGMA secure_delete = ON");
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    db.exec("VACUUM");
  }
  return { migrated, cleared, unrecoverable };
}
