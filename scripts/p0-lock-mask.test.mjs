/** P0 lock mask unit tests: mask before generation, restore after, detect residual tokens. */
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "esbuild"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p0-mask-"))
const outfile = path.join(dir, "mask.mjs")
try {
  await build({
    entryPoints: [path.join(root, "src/yanfield/lib/locks/mask.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    alias: { "@": path.join(root, "src/yanfield") },
    logLevel: "silent",
  })
  const { maskLockedText, restoreLockedText, hasResidualLockToken } = await import(pathToFileURL(outfile).href)

  const lock = (quote, prefix = "", suffix = "", ambiguous = false) => ({
    id: `lock-${quote}`,
    novelId: "novel-1",
    chapterId: "chapter-1",
    quote,
    quoteHash: `hash-${quote}`,
    prefix,
    suffix,
    ambiguous,
    startOffset: 0,
    endOffset: quote.length,
    chapterHash: "chapter-hash",
    status: "active",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  })

  const text = "海风很冷。他把信收进袖口。夜色很深。"
  const masked = maskLockedText(text, [lock("他把信收进袖口。", "海风很冷。", "夜色很深。")])
  assert.equal(masked.slots.length, 1)
  assert.ok(masked.text.includes(masked.slots[0].token))
  assert.ok(!masked.text.includes("他把信收进袖口。"))
  assert.equal(restoreLockedText(masked.text, masked), text)

  const duplicate = "甲。他把信收进袖口。海风很冷。乙。他把信收进袖口。夜色很深。"
  const duplicateMask = maskLockedText(duplicate, [lock("他把信收进袖口。", "乙。", "夜色很深。", true)])
  assert.equal(duplicateMask.slots.length, 1)
  assert.ok(duplicateMask.text.includes("甲。他把信收进袖口。海风很冷。"))
  assert.ok(!duplicateMask.text.includes("乙。他把信收进袖口。夜色很深。"))
  assert.equal(restoreLockedText(duplicateMask.text, duplicateMask), duplicate)

  assert.equal(maskLockedText(text, []).text, text)
  assert.equal(hasResidualLockToken("正常正文"), false)
  assert.equal(hasResidualLockToken(masked.text), true)

  console.log("P0 lock mask: ok")
} finally {
  await rm(dir, { recursive: true, force: true })
}
