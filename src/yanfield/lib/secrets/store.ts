import fs from "node:fs";
import path from "node:path";
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { getDbPath } from "@/lib/db/path";
import { decodeSecret, encodeSecret, hasSecretCodec } from "@/lib/secrets";

export type SecretStorageMode = "os_keychain" | "local_encrypted_vault" | "env_master_key" | "host_env";

export class SecretStoreError extends Error {
  code: "SECRET_STORE_UNAVAILABLE" | "SECRET_DECRYPT_FAILED";
  constructor(message: string, code: "SECRET_STORE_UNAVAILABLE" | "SECRET_DECRYPT_FAILED" = "SECRET_STORE_UNAVAILABLE") {
    super(message);
    this.name = "SecretStoreError";
    this.code = code;
  }
}

interface VaultFile {
  version: 1;
  entries: Record<string, string>;
}

let dataDirOverride: string | undefined;
let desktopMode = false;
let masterKeyCache: Buffer | undefined;
let masterKeyEnvSnapshot: string | undefined;

export function configureSecretStore(options: { dataDir?: string; desktop?: boolean } = {}): void {
  dataDirOverride = options.dataDir;
  desktopMode = options.desktop === true;
  masterKeyCache = undefined;
  masterKeyEnvSnapshot = undefined;
}

export function secretStoreDataDir(): string {
  return dataDirOverride ?? path.dirname(getDbPath());
}

export function getSecretStorageMode(): SecretStorageMode {
  if (desktopMode && hasSecretCodec()) return "os_keychain";
  if (process.env.YANFIELD_SECRET_KEY?.trim()) return "env_master_key";
  if (process.env.YANFIELD_IN_DSH === "1") {
    try {
      if (Object.keys(readVault().entries).length === 0) return "host_env";
    } catch {
      /* A broken vault is reported when credentials are read. */
    }
  }
  return "local_encrypted_vault";
}

function vaultPath(): string {
  return path.join(secretStoreDataDir(), "secrets.enc.json");
}

function masterKeyPath(): string {
  return path.join(secretStoreDataDir(), "secrets.master.key");
}

function loadMasterKey(): Buffer {
  const envKey = process.env.YANFIELD_SECRET_KEY?.trim();
  if (envKey !== masterKeyEnvSnapshot) {
    masterKeyCache = undefined;
    masterKeyEnvSnapshot = envKey;
  }
  if (masterKeyCache) return masterKeyCache;
  if (envKey) {
    masterKeyCache = scryptSync(envKey, "yanfield-secrets-v1", 32);
    return masterKeyCache;
  }
  const file = masterKeyPath();
  let existing: Buffer | undefined;
  try {
    existing = fs.readFileSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      throw new SecretStoreError("本地主密钥不可读，请检查数据目录权限", "SECRET_STORE_UNAVAILABLE");
    }
  }
  if (existing) {
    if (existing.length !== 32) {
      throw new SecretStoreError("本地主密钥文件无效，无法解密已有凭据", "SECRET_STORE_UNAVAILABLE");
    }
    masterKeyCache = existing;
    return existing;
  }
  if (Object.keys(readVault().entries).length > 0) {
    throw new SecretStoreError("本地主密钥文件缺失，无法解密已有凭据", "SECRET_DECRYPT_FAILED");
  }
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const created = randomBytes(32);
  const handle = fs.openSync(file, "w", 0o600);
  try {
    fs.writeFileSync(handle, created);
    fs.fsyncSync(handle);
  } finally {
    fs.closeSync(handle);
  }
  masterKeyCache = created;
  return created;
}

function encryptLocal(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", loadMasterKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${ciphertext.toString("base64")}`;
}

function decryptLocal(value: string): string {
  const parts = value.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") throw new SecretStoreError("凭据格式无效", "SECRET_DECRYPT_FAILED");
  try {
    const decipher = createDecipheriv("aes-256-gcm", loadMasterKey(), Buffer.from(parts[1], "base64"));
    decipher.setAuthTag(Buffer.from(parts[2], "base64"));
    return Buffer.concat([decipher.update(Buffer.from(parts[3], "base64")), decipher.final()]).toString("utf8");
  } catch {
    throw new SecretStoreError("凭据解密失败，请重新填写 API Key", "SECRET_DECRYPT_FAILED");
  }
}

function encryptSecret(value: string): string {
  return getSecretStorageMode() === "os_keychain" ? encodeSecret(value) : encryptLocal(value);
}

function decryptSecret(value: string): string {
  if (value.startsWith("yf-enc:v1:")) {
    if (!hasSecretCodec()) {
      throw new SecretStoreError("凭据由系统凭据加密，当前环境无法解密", "SECRET_DECRYPT_FAILED");
    }
    const decoded = decodeSecret(value);
    if (!decoded) throw new SecretStoreError("凭据解密失败，请重新填写 API Key", "SECRET_DECRYPT_FAILED");
    return decoded;
  }
  return decryptLocal(value);
}

function readVault(): VaultFile {
  const file = vaultPath();
  try {
    const parsed = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("invalid vault");
    const record = parsed as { version?: unknown; entries?: unknown };
    if (record.version !== 1 || !record.entries || typeof record.entries !== "object" || Array.isArray(record.entries)) {
      throw new Error("invalid vault");
    }
    const entries = record.entries as Record<string, string>;
    for (const [id, value] of Object.entries(entries)) {
      if (typeof value !== "string" || !value) throw new Error(`invalid vault entry: ${id}`);
    }
    return { version: 1, entries };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { version: 1, entries: {} };
    throw new SecretStoreError("凭据库不可用，请检查数据目录权限", "SECRET_STORE_UNAVAILABLE");
  }
}

/** Never rewrite a vault while another entry cannot be decrypted with the current master key. */
function assertVaultDecryptable(vault: VaultFile, exceptId?: string): void {
  for (const [id, value] of Object.entries(vault.entries)) {
    if (id === exceptId) continue;
    try {
      decryptSecret(value);
    } catch {
      throw new SecretStoreError("已有凭据无法用当前主密钥解密，未覆盖原凭据库", "SECRET_DECRYPT_FAILED");
    }
  }
}

function writeVault(vault: VaultFile): void {
  const file = vaultPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  try {
    const handle = fs.openSync(temporary, "w", 0o600);
    try {
      fs.writeFileSync(handle, `${JSON.stringify(vault, null, 2)}\n`, "utf8");
      fs.fsyncSync(handle);
    } finally {
      fs.closeSync(handle);
    }
    fs.renameSync(temporary, file);
    try {
      const directory = fs.openSync(path.dirname(file), "r");
      try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
    } catch {
      /* Windows cannot fsync a directory; the rename is still atomic. */
    }
  } catch {
    try { fs.rmSync(temporary, { force: true }); } catch { /* best effort */ }
    throw new SecretStoreError("凭据库写入失败，请检查数据目录权限", "SECRET_STORE_UNAVAILABLE");
  }
}

export function getProviderSecret(providerId: string): string | undefined {
  const encrypted = readVault().entries[providerId];
  if (!encrypted) return undefined;
  return decryptSecret(encrypted);
}

export function setProviderSecret(providerId: string, value: string): void {
  if (!value) { deleteProviderSecret(providerId); return; }
  const vault = readVault();
  assertVaultDecryptable(vault, providerId);
  vault.entries[providerId] = encryptSecret(value);
  writeVault(vault);
  if (getProviderSecret(providerId) !== value) throw new SecretStoreError("凭据回读校验失败", "SECRET_STORE_UNAVAILABLE");
}

export function deleteProviderSecret(providerId: string): void {
  const vault = readVault();
  if (!(providerId in vault.entries)) return;
  assertVaultDecryptable(vault, providerId);
  delete vault.entries[providerId];
  writeVault(vault);
}

export function listProviderSecretIds(): string[] {
  return Object.keys(readVault().entries);
}
