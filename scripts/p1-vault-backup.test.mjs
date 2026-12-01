import assert from "node:assert/strict"
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { build } from "esbuild"

const root = process.cwd()
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p1-vault-backup-"))
const dbPath = path.join(dir, "vault.db")
process.env.YANFIELD_DB_PATH = dbPath
process.env.YANFIELD_IN_DSH = "0"
delete process.env.YANFIELD_SECRET_KEY
const canary = "sk-vault-backup-canary-777"

let closeDatabase
try {
  const outfile = path.join(dir, "vault-backup.mjs")
  const nextStub = path.join(dir, "next-server.mjs")
  await writeFile(nextStub, "export const NextResponse = { json: (body, init) => ({ status: init?.status ?? 200, body }) };\n")
  await build({
    stdin: {
      contents: [
        'export * from "@/lib/secrets/store"',
        'export { createSnapshot, importSnapshot } from "@/lib/db/backup"',
        'export { getDb, closeDatabase } from "@/lib/db"',
      ].join("\n"),
      resolveDir: root,
      sourcefile: "vault-backup-entry.ts",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    alias: { "@": path.join(root, "src/yanfield"), "next/server": nextStub },
    logLevel: "silent",
  })
  const {
    configureSecretStore, getProviderSecret, setProviderSecret, deleteProviderSecret, getSecretStorageMode,
    createSnapshot, importSnapshot, getDb, closeDatabase: close,
  } = await import(pathToFileURL(outfile).href)
  closeDatabase = close
  configureSecretStore({ dataDir: dir, desktop: false })

  const db = getDb()
  const stamp = new Date().toISOString()
  db.prepare("INSERT INTO providers (id,name,kind,base_url,api_key,models,enabled,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .run("prov_vault", "Vault fixture", "deepseek", "https://api.deepseek.com", "", "[]", 1, stamp, stamp)
  setProviderSecret("prov_vault", canary)

  // G15: export with keys reads the vault, export without keys stays empty.
  const withKeys = await createSnapshot(null, true, {})
  assert.equal(withKeys.rows.providers.find(row => row.id === "prov_vault").api_key, canary)
  const withoutKeys = await createSnapshot(null, false, {})
  assert.equal(withoutKeys.rows.providers.find(row => row.id === "prov_vault").api_key, "")

  // G16: restoring an old includesKeys=true snapshot moves the plaintext key into the vault,
  // even after the provider and its local vault entry were deleted.
  db.prepare("DELETE FROM providers WHERE id='prov_vault'").run()
  deleteProviderSecret("prov_vault")
  assert.equal(getProviderSecret("prov_vault"), undefined)
  const restored = await importSnapshot(withKeys, null)
  assert.equal(restored.books, 0)
  assert.equal(getProviderSecret("prov_vault"), canary)
  assert.equal(db.prepare("SELECT api_key FROM providers WHERE id='prov_vault'").get().api_key, "")

  // Restoring includesKeys=false keeps the local vault key by id.
  setProviderSecret("prov_vault", "local-kept-key")
  await importSnapshot(withoutKeys, null)
  assert.equal(getProviderSecret("prov_vault"), "local-kept-key")
  assert.equal(db.prepare("SELECT api_key FROM providers WHERE id='prov_vault'").get().api_key, "")

  // Restoring includesKeys=false also matches a renamed provider by endpoint.
  const renamed = await createSnapshot(null, false, {})
  const row = renamed.rows.providers.find(item => item.id === "prov_vault")
  row.id = "prov_renamed"
  row.name = "Renamed fixture"
  await importSnapshot(renamed, null)
  assert.equal(getProviderSecret("prov_renamed"), "local-kept-key")

  // G15b: DB, WAL and recovery snapshots must not contain plaintext keys.
  const secrets = ["local-kept-key", canary]
  const scan = async (file) => {
    let bytes
    try { bytes = await readFile(file) } catch { return }
    for (const secret of secrets) {
      assert.equal(bytes.includes(Buffer.from(secret)), false, `${path.relative(dir, file)} contains a plaintext key`)
    }
  }
  for (const file of [dbPath, `${dbPath}-wal`, `${dbPath}-shm`]) await scan(file)
  const recoveryRoot = path.join(dir, "recovery")
  let recoveryFiles = 0
  const walk = async (current) => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const target = path.join(current, entry.name)
      if (entry.isDirectory()) await walk(target)
      else if (entry.isFile()) {
        recoveryFiles += 1
        await scan(target)
      }
    }
  }
  await walk(recoveryRoot)
  assert.ok(recoveryFiles > 0, "restore must leave a recovery snapshot to scan")

  // G17: a broken vault fails closed instead of silently clearing existing keys.
  const vaultFile = path.join(dir, "secrets.enc.json")
  const before = await readFile(vaultFile, "utf8")
  await writeFile(vaultFile, "{broken", "utf8")
  await assert.rejects(async () => getProviderSecret("prov_renamed"), (error) => error.code === "SECRET_STORE_UNAVAILABLE")
  await writeFile(vaultFile, before, "utf8")
  assert.equal(getProviderSecret("prov_renamed"), "local-kept-key")

  // G17: a changed YANFIELD_SECRET_KEY must never overwrite the existing vault.
  process.env.YANFIELD_SECRET_KEY = "rotated-master-key"
  configureSecretStore({ dataDir: dir, desktop: false })
  assert.equal(getSecretStorageMode(), "env_master_key")
  await assert.rejects(async () => getProviderSecret("prov_renamed"), (error) => error.code === "SECRET_DECRYPT_FAILED")
  await assert.rejects(async () => setProviderSecret("prov_new", "new-key"), (error) => error.code === "SECRET_DECRYPT_FAILED")
  assert.equal(await readFile(vaultFile, "utf8"), before)
  delete process.env.YANFIELD_SECRET_KEY
  configureSecretStore({ dataDir: dir, desktop: false })
  assert.equal(getProviderSecret("prov_renamed"), "local-kept-key")

  // A missing local master key is unrecoverable and must not mint a replacement.
  const masterFile = path.join(dir, "secrets.master.key")
  const masterBytes = await readFile(masterFile)
  await rm(masterFile)
  configureSecretStore({ dataDir: dir, desktop: false })
  await assert.rejects(async () => getProviderSecret("prov_renamed"), (error) => error.code === "SECRET_DECRYPT_FAILED")
  assert.equal(await readFile(vaultFile, "utf8"), before)
  await writeFile(masterFile, masterBytes, { mode: 0o600 })
  configureSecretStore({ dataDir: dir, desktop: false })
  assert.equal(getProviderSecret("prov_renamed"), "local-kept-key")

  closeDatabase()
  console.log("P1 vault backup: ok")
} finally {
  closeDatabase?.()
  await rm(dir, { recursive: true, force: true })
}
