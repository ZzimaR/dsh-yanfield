/** P0-2 preflight fixtures F01-F07, F10-F11, F13. */
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "esbuild"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p0-preflight-"))
const outfile = path.join(dir, "preflight.mjs")
const image = Buffer.from("fixture-image-bytes")
const imageHash = createHash("sha256").update(image).digest("hex")

function base() {
  return {
    version: 1,
    schema: 18,
    scope: "all",
    createdAt: "2026-11-29T12:00:00.000Z",
    includesKeys: false,
    rows: {
      novels: [{ id: "n1", title: "Book" }],
      volumes: [{ id: "v1", novel_id: "n1" }],
      chapters: [{ id: "c1", novel_id: "n1", volume_id: "v1", num: 1, content: "<p>text</p>" }],
      characters: [{ id: "ch1", relations: "[]" }],
      memes: [{ id: "m1", novel_id: "n1", phrase: "梗", normalized_phrase: "梗", category: "通用", tags: "[]" }],
      meme_subscriptions: [{ novel_id: "n1", category: "通用", enabled: 1, updated_at: "2026-11-29T12:00:00.000Z" }],
      meme_usages: [{ id: "mu1", novel_id: "n1", chapter_id: "c1", chapter_num: 1, meme_id: "m1", source: "manual", mode: "direct", phrase_used: "梗", created_at: "2026-11-29T12:00:00.000Z" }],
      app_settings: [{ key: "editor", value: JSON.stringify({ activeChapterId: "c1" }) }],
      asset_files: [{ id: "a1", relative_path: "img/a.png", sha256: imageHash, size: image.length }],
    },
    assets: [{ id: "a1", dataBase64: image.toString("base64") }],
  }
}

try {
  await build({
    entryPoints: [path.join(root, "src/yanfield/lib/backup/preflight.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    alias: { "@": path.join(root, "src/yanfield") },
    logLevel: "silent",
  })
  const { preflightBackup } = await import(pathToFileURL(outfile).href)
  const run = (value, options = {}) => preflightBackup(value, { targetSchema: 18, ...options })
  const codes = (result) => result.blockingErrors.map((item) => item.code)

  const good = run(base())
  assert.deepEqual(good.blockingErrors, [])
  assert.equal(good.migrationSteps, 0)
  assert.equal(good.migratable, true)

  const missingTable = base(); delete missingTable.rows.chapters
  assert.ok(codes(run(missingTable)).includes("BACKUP_MISSING_TABLE"))

  const missingColumn = base(); delete missingColumn.rows.chapters[0].content
  assert.ok(codes(run(missingColumn)).includes("BACKUP_MISSING_COLUMN"))

  const migrated = base(); migrated.schema = 5
  const migratedResult = run(migrated)
  assert.equal(migratedResult.migrationSteps, 13)
  assert.equal(migratedResult.migratable, true)
  assert.ok(migratedResult.repairs.some((item) => item.code === "BACKUP_SCHEMA_MIGRATION"))

  const v17 = base(); v17.schema = 17
  delete v17.rows.memes
  delete v17.rows.meme_subscriptions
  delete v17.rows.meme_usages
  const v17Result = run(v17)
  assert.equal(v17Result.migrationSteps, 1)
  assert.equal(v17Result.migratable, true)

  const badType = base(); badType.rows.chapters[0].num = "one"
  assert.ok(codes(run(badType)).includes("BACKUP_INVALID_TYPE"))

  const badFk = base(); badFk.rows.chapters[0].novel_id = "missing"
  assert.ok(codes(run(badFk)).includes("BACKUP_FK_VIOLATION"))

  const danglingSettings = base()
  danglingSettings.rows.app_settings[0].value = JSON.stringify({ activeChapterId: "missing" })
  const settingsResult = run(danglingSettings)
  assert.ok(settingsResult.repairs.some((item) => item.code === "REPAIR_DANGLING_CHAPTER_REF"))
  assert.equal(JSON.parse(settingsResult.rows.app_settings[0].value).activeChapterId, null)

  const danglingCharacter = base()
  danglingCharacter.rows.characters[0].relations = JSON.stringify([{ targetId: "missing" }])
  const characterResult = run(danglingCharacter)
  assert.ok(characterResult.repairs.some((item) => item.code === "REPAIR_DANGLING_CHARACTER_REF"))
  assert.equal(JSON.parse(characterResult.rows.characters[0].relations).length, 0)

  const tooMany = base(); tooMany.rows.chapters.push({ ...tooMany.rows.chapters[0], id: "c2" })
  assert.ok(codes(run(tooMany, { maxRowsPerTable: 1 })).includes("BACKUP_ARRAY_LIMIT_EXCEEDED"))

  const future = base(); future.schema = 19
  assert.ok(codes(run(future)).includes("BACKUP_FUTURE_SCHEMA"))

  const badAsset = base(); badAsset.rows.asset_files[0].sha256 = "b".repeat(64)
  assert.ok(codes(run(badAsset)).includes("BACKUP_ASSET_HASH_MISMATCH"))

  const missingAsset = base(); missingAsset.assets = []
  assert.ok(codes(run(missingAsset)).includes("BACKUP_ASSET_MISSING"))

  console.log("P0 backup preflight: ok")
} finally {
  await rm(dir, { recursive: true, force: true })
}
