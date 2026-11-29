/** P0-2 asset-safe restore journal: stage, move old assets, activate, compensate. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "esbuild"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p0-recovery-tx-"))
process.env.YANFIELD_DB_PATH = path.join(dir, "yanfield.db")
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex")
let closeDatabase

try {
  const nextServerStub = path.join(dir, "next-server.mjs")
  await writeFile(nextServerStub, "export const NextResponse = { json: (body, init) => ({ status: init?.status ?? 200, body }) }\n", "utf8")
  await build({
    entryPoints: [
      path.join(root, "src/yanfield/lib/backup/recovery-transaction.ts"),
      path.join(root, "src/yanfield/lib/db/index.ts"),
    ],
    bundle: true,
    format: "esm",
    platform: "node",
    outdir: path.join(dir, "bundle"),
    entryNames: "[name]",
    alias: { "@": path.join(root, "src/yanfield"), "next/server": nextServerStub },
    logLevel: "silent",
  })
  const { createRestoreJournal, activateRestoreAssets, completeRestoreJournal, compensateRestoreJournal } = await import(pathToFileURL(path.join(dir, "bundle/recovery-transaction.js")).href)
  closeDatabase = (await import(pathToFileURL(path.join(dir, "bundle/index.js")).href)).closeDatabase

  const liveAssets = path.join(dir, "assets")
  await mkdir(liveAssets, { recursive: true })
  const oldBytes = Buffer.from("old-asset")
  await writeFile(path.join(liveAssets, "old.png"), oldBytes)

  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=", "base64")
  const assetId = "asset_new"
  const assetHash = sha(png)
  const relativePath = `assets/${assetId}-${assetHash}.png`
  const input = {
    sourceBackupName: "fixture.yanfield",
    assets: [{ id: assetId, dataBase64: png.toString("base64") }],
    assetFiles: [{ id: assetId, novel_id: "n1", name: "new.png", relative_path: relativePath, mime: "image/png", size: png.length, sha256: assetHash, created_at: "2026-11-29T12:00:00.000Z" }],
  }

  const journal = await createRestoreJournal(input)
  assert.equal(journal.manifest.status, "PREPARING")
  assert.equal(journal.manifest.assetSafe, false)
  assert.equal(journal.manifest.assets.length, 1)
  assert.equal(journal.manifest.assets[0].relPath, "old.png")
  assert.equal(await readFile(path.join(liveAssets, "old.png"), "utf8"), "old-asset")

  await activateRestoreAssets(journal)
  assert.equal(journal.manifest.status, "PREPARING")
  assert.equal(journal.manifest.phase, "APPLYING_RESTORE")
  assert.equal(journal.manifest.assetSafe, true)
  assert.equal(journal.manifest.assets[0].movedFromLive, true)
  assert.equal(await readFile(path.join(journal.dir, "assets", "old.png"), "utf8"), "old-asset")
  assert.deepEqual(await readFile(path.join(liveAssets, `${assetId}-${assetHash}.png`)), png)

  await completeRestoreJournal(journal)
  assert.equal(journal.manifest.status, "READY")
  assert.equal(journal.manifest.phase, "DONE")

  await rm(liveAssets, { recursive: true, force: true })
  await mkdir(liveAssets, { recursive: true })
  await writeFile(path.join(liveAssets, "old.png"), oldBytes)
  const second = await createRestoreJournal(input)
  await activateRestoreAssets(second)
  await compensateRestoreJournal(second)
  assert.equal(second.manifest.status, "FAILED_RECONCILED")
  assert.equal(await readFile(path.join(liveAssets, "old.png"), "utf8"), "old-asset")

  console.log("P0 recovery transaction: ok")
} finally {
  closeDatabase?.()
  await rm(dir, { recursive: true, force: true }).catch(() => undefined)
}
