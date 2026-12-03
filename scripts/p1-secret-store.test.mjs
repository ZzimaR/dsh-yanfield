import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = process.cwd();
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p1-secrets-"));
const dbPath = path.join(dir, "secrets.db");
process.env.YANFIELD_DB_PATH = dbPath;
process.env.YANFIELD_IN_DSH = "0";
delete process.env.YANFIELD_SECRET_KEY;
const canary = "sk-yanfield-canary-999";
let closeDatabase;

try {
  const outfile = path.join(dir, "secrets.mjs");
  const nextStub = path.join(dir, "next-server.mjs");
  await writeFile(nextStub, "export const NextResponse = { json: (body, init) => ({ status: init?.status ?? 200, body }) };\n");
  await build({
    stdin: {
      contents: [
        'export * from "@/lib/secrets/store"',
        'export * from "@/lib/secrets/provider-credentials"',
        'export { ensureEnvProviders } from "@/lib/seed"',
        'export { createSnapshot } from "@/lib/db/backup"',
        'export { getDb, closeDatabase, SCHEMA_VERSION } from "@/lib/db"',
      ].join("\n"),
      resolveDir: root,
      sourcefile: "secrets-entry.ts",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    alias: { "@": path.join(root, "src/yanfield"), "next/server": nextStub },
    logLevel: "silent",
  });
    const {
    configureSecretStore, getSecretStorageMode, getProviderSecret, setProviderSecret, providerApiKey,
    migrateLegacyProviderKeys, getUnrecoverableLegacyProviderIds, ensureEnvProviders, createSnapshot, getDb, closeDatabase: close, SCHEMA_VERSION,
  } = await import(pathToFileURL(outfile).href);
  closeDatabase = close;
  configureSecretStore({ dataDir: dir, desktop: false });
  assert.equal(getSecretStorageMode(), "local_encrypted_vault");
  const db = getDb();
  db.prepare("INSERT INTO providers (id,name,kind,base_url,api_key,models,enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .run("prov_legacy", "Legacy", "deepseek", "https://api.deepseek.com", canary, "[]", 1, new Date().toISOString(), new Date().toISOString());
  const migrated = migrateLegacyProviderKeys();
  assert.equal(migrated.migrated, 1);
  assert.equal(db.prepare("SELECT api_key FROM providers WHERE id='prov_legacy'").get().api_key, "");
  assert.equal(getProviderSecret("prov_legacy"), canary);
  const vaultText = await readFile(path.join(dir, "secrets.enc.json"), "utf8");
  assert.equal(vaultText.includes(canary), false);
  for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) {
    try {
      const bytes = await readFile(file);
      assert.equal(bytes.includes(Buffer.from(canary)), false, `${path.basename(file)} contains plaintext key`);
    } catch { /* WAL/SHM may be absent */ }
  }
  const hash = createHash("sha256").update(canary).digest("hex");
  assert.equal(vaultText.includes(hash), false);
  const withKeys = await createSnapshot(null, true, {});
  assert.equal(withKeys.rows.providers[0].api_key, canary);
  const withoutKeys = await createSnapshot(null, false, {});
  assert.equal(withoutKeys.rows.providers[0].api_key, "");

  await writeFile(path.join(dir, "secrets.enc.json"), "{broken", "utf8");
  await assert.rejects(async () => getProviderSecret("prov_legacy"), (error) => error.code === "SECRET_STORE_UNAVAILABLE");
  await writeFile(path.join(dir, "secrets.enc.json"), vaultText, "utf8");
  configureSecretStore({ dataDir: dir, desktop: false });
  assert.equal(getProviderSecret("prov_legacy"), canary);
  closeDatabase();

  // G15b/G16: a schema migration must take its pre-upgrade snapshot only after
  // legacy plaintext keys have moved into the vault.
  const migrationPath = path.join(dir, "migration.db");
  process.env.YANFIELD_DB_PATH = migrationPath;
  configureSecretStore({ dataDir: dir, desktop: false });
  getDb();
  closeDatabase();
  const raw = new DatabaseSync(migrationPath);
  raw.exec(`PRAGMA user_version = ${SCHEMA_VERSION - 1}`);
  raw.prepare("INSERT INTO providers (id,name,kind,base_url,api_key,models,enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .run("prov_migration", "Migration", "deepseek", "https://api.deepseek.com", "sk-migration-canary-555", "[]", 1, new Date().toISOString(), new Date().toISOString());
  raw.close();
  const migratedDb = getDb();
  assert.equal(migratedDb.prepare("SELECT api_key FROM providers WHERE id='prov_migration'").get().api_key, "");
  assert.equal(getProviderSecret("prov_migration"), "sk-migration-canary-555");
  closeDatabase();
  const migrationBackups = (await readdir(dir)).filter(name => name.startsWith("migration.backup-v"));
  assert.ok(migrationBackups.length > 0, "schema migration must leave a pre-upgrade snapshot");
  for (const name of migrationBackups) {
    const bytes = await readFile(path.join(dir, name));
    assert.equal(bytes.includes(Buffer.from("sk-migration-canary-555")), false, `${name} contains a plaintext key`);
  }

  process.env.YANFIELD_IN_DSH = "1";
  process.env.DEEPSEEK_API_KEY = "sk-dsh-canary-888";
  process.env.YANFIELD_DB_PATH = path.join(dir, "dsh.db");
  configureSecretStore({ dataDir: path.join(dir, "dsh-data"), desktop: false });
  assert.equal(getSecretStorageMode(), "host_env");
  assert.equal(ensureEnvProviders().length, 0);
  const dshDb = getDb();
  assert.equal(dshDb.prepare("SELECT COUNT(*) AS count FROM providers").get().count, 0);
  dshDb.prepare("INSERT INTO providers (id,name,kind,base_url,api_key,models,enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .run("prov_dsh", "DeepSeek", "deepseek", "https://api.deepseek.com", "sk-dsh-canary-888", "[]", 1, new Date().toISOString(), new Date().toISOString());
  const dshMigrated = migrateLegacyProviderKeys();
  assert.equal(dshMigrated.migrated, 0);
  assert.equal(dshMigrated.cleared, 1);
  assert.equal(getProviderSecret("prov_dsh"), undefined);
  assert.equal(dshDb.prepare("SELECT api_key FROM providers WHERE id='prov_dsh'").get().api_key, "");
  assert.equal(providerApiKey("prov_dsh", "", { kind: "deepseek", baseUrl: "https://api.deepseek.com" }), "sk-dsh-canary-888");
  assert.equal(providerApiKey("prov_dsh", "", { kind: "deepseek", baseUrl: "https://example.com/v1" }), "");
  assert.equal(getProviderSecret("prov_dsh"), undefined);
  for (const file of [path.join(dir, "dsh.db"), path.join(dir, "dsh.db-wal"), path.join(dir, "dsh.db-shm")]) {
    let bytes;
    try { bytes = await readFile(file); } catch { continue; }
    assert.equal(bytes.includes(Buffer.from("sk-dsh-canary-888")), false, `${path.basename(file)} contains the plugin env key`);
  }
  closeDatabase();

  // P0-2: undecryptable yf-enc:v1 legacy DB rows must not brick getDb().
  const brickPath = path.join(dir, "unrecoverable-legacy.db");
  process.env.YANFIELD_DB_PATH = brickPath;
  process.env.YANFIELD_IN_DSH = "0";
  configureSecretStore({ dataDir: dir, desktop: false });
  getDb();
  closeDatabase();
  const rawBrick = new DatabaseSync(brickPath);
  rawBrick.prepare("INSERT INTO providers (id,name,kind,base_url,api_key,models,enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .run("prov_foreign_dpapi", "Foreign", "deepseek", "https://api.deepseek.com", "yf-enc:v1:foreign-machine-ciphertext", "[]", 1, new Date().toISOString(), new Date().toISOString());
  rawBrick.close();
  const recoveredDb = getDb();
  assert.equal(recoveredDb.prepare("SELECT api_key FROM providers WHERE id='prov_foreign_dpapi'").get().api_key, "");
  assert.deepEqual(getUnrecoverableLegacyProviderIds(), ["prov_foreign_dpapi"]);
  closeDatabase();

  console.log("P1 secret store: ok");
} finally {
  closeDatabase();
  await rm(dir, { recursive: true, force: true });
}
