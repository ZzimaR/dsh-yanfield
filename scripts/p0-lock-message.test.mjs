/** P0 409 detail → readable message, including lockId-miss fallback. */
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "esbuild"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p0-message-"))
const outfile = path.join(dir, "message.mjs")
try {
  await build({
    entryPoints: [path.join(root, "src/yanfield/lib/locks/violation-message.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    alias: { "@": path.join(root, "src/yanfield") },
    logLevel: "silent",
  })
  const { describeLockViolations } = await import(pathToFileURL(outfile).href)
  const tr = (key, params) => params ? `${key} ${JSON.stringify(params)}` : key

  const lock = {
    id: "lock-1", novelId: "n", chapterId: "c", quote: "他把信收进袖口。", quoteHash: "h",
    prefix: "乙。", suffix: "夜色很深。", ambiguous: true, startOffset: 0, endOffset: 8,
    chapterHash: "ch", status: "active", createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z",
    occurrenceIndex: 1, paragraphIndex: 1,
  }
  const known = describeLockViolations({
    code: "LOCK_VIOLATION",
    violations: [{ lockId: "lock-1", reason: "changed", occurrenceIndex: 1, paragraphIndex: 1 }],
  }, [lock], tr)
  assert.ok(known?.includes("他把信收进袖口。"))
  assert.ok(known?.includes('"count":2'))

  const missing = describeLockViolations({
    code: "LOCK_VIOLATION",
    violations: [{ lockId: "stale-id", reason: "missing", occurrenceIndex: 1, paragraphIndex: 1 }],
  }, [lock], tr)
  assert.ok(missing?.includes("第 {paragraph} 段第 {occurrence} 处锁定金句"))
  assert.ok(missing?.includes('"paragraph":2'))
  assert.ok(missing?.includes('"occurrence":2'))

  assert.equal(describeLockViolations(null, [lock], tr), null)
  assert.equal(describeLockViolations({ code: "OTHER", violations: [] }, [lock], tr), null)
  console.log("P0 lock message: ok")
} finally {
  await rm(dir, { recursive: true, force: true })
}
