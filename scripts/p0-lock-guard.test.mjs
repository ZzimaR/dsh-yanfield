/** P0 lock guard unit tests: bundle the browser-safe guard with esbuild, then assert. */
import assert from "node:assert/strict"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "esbuild"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p0-lock-"))
const outfile = path.join(dir, "guard.mjs")
try {
  await build({
    entryPoints: [path.join(root, "src/yanfield/lib/locks/guard.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    alias: { "@": path.join(root, "src/yanfield") },
    logLevel: "silent",
  })
  const { findLockViolations, selectionTouchesLock, resolveLockStatus, lockPromptText } =
    await import(pathToFileURL(outfile).href)

  const lock = (quote, status = "active", prefix = "", suffix = "", ambiguous = false) => ({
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
    status,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  })

  const before = "<p>他把信收进袖口。海风很冷。</p>"
  const kept = "<p>他把信收进袖口。海风更冷了。</p>"
  const removed = "<p>他把信塞进衣襟。海风更冷了。</p>"

  assert.equal(findLockViolations(before, kept, [lock("他把信收进袖口。")]).length, 0)
  assert.equal(findLockViolations(before, removed, [lock("他把信收进袖口。")]).length, 1)
  assert.equal(findLockViolations(before, removed, [lock("他把信收进袖口。", "stale")]).length, 0)
  assert.equal(findLockViolations(before, "<p>他把信收进袖口。海风很冷。</p>", [lock("他把信收进袖口。")]).length, 0)

  const twoLocks = [lock("他把信收进袖口。"), lock("海风很冷。")]
  const onlySecond = "<p>他把信塞进衣襟。海风很冷。</p>"
  const violations = findLockViolations(before, onlySecond, twoLocks)
  assert.equal(violations.length, 1)
  assert.equal(violations[0].quote, "他把信收进袖口。")
  assert.equal(violations[0].reason, "missing")

  // T03/T04: 锚点还在，但原句被改了字或标点，应标成 changed。
  const middleBefore = "<p>海风很冷。他把信收进袖口。夜色很深。</p>"
  const middleLock = lock("他把信收进袖口。", "active", "海风很冷。", "夜色很深。")
  const characterChanged = "<p>海风很冷。他把信收进衣袖。夜色很深。</p>"
  const changedCharacter = findLockViolations(middleBefore, characterChanged, [middleLock])
  assert.equal(changedCharacter.length, 1)
  assert.equal(changedCharacter[0].reason, "changed")
  const punctuationChanged = "<p>海风很冷。他把信收进袖口，夜色很深。</p>"
  const changed = findLockViolations(middleBefore, punctuationChanged, [middleLock])
  assert.equal(changed.length, 1)
  assert.equal(changed[0].reason, "changed")

  // T06: 相邻多锁，一条违约时只报那一条。
  const adjacentBefore = "<p>海风很冷。他把信收进袖口。夜色很深。</p>"
  const adjacentLocks = [lock("海风很冷。", "active", "", "他把信收进袖口。"), lock("他把信收进袖口。", "active", "海风很冷。", "夜色很深。")]
  const adjacentAfter = "<p>风停了。他把信收进袖口。夜色很深。</p>"
  const adjacentViolations = findLockViolations(adjacentBefore, adjacentAfter, adjacentLocks)
  assert.equal(adjacentViolations.length, 1)
  assert.equal(adjacentViolations[0].quote, "海风很冷。")

  // T08: 段首/段尾的空锚点边界。
  const boundaryLock = lock("他把信收进袖口。", "active", "", "海风很冷。")
  assert.equal(findLockViolations("<p>他把信收进袖口。海风很冷。</p>", "<p>他把信塞进衣襟。海风很冷。</p>", [boundaryLock]).length, 1)

  // T09: 正则元字符按字面匹配。
  const regexQuote = "（信）*?[]"
  const regexLock = lock(regexQuote)
  assert.equal(findLockViolations(`<p>${regexQuote}</p>`, `<p>${regexQuote}</p>`, [regexLock]).length, 0)
  assert.equal(findLockViolations(`<p>${regexQuote}</p>`, "<p>（信）</p>", [regexLock]).length, 1)

  // T05: 同句在章内出现两次，只锁第二处；AI 删掉第二处但保留第一处，不能漏判。
  const duplicateBefore = "<p>甲。他把信收进袖口。海风很冷。</p><p>乙。他把信收进袖口。夜色很深。</p>"
  const secondLock = lock("他把信收进袖口。", "active", "乙。", "夜色很深。", true)
  assert.equal(findLockViolations(duplicateBefore, duplicateBefore, [secondLock]).length, 0)
  const keptFirstOnly = "<p>甲。他把信收进袖口。海风很冷。</p><p>乙。他把信塞进衣襟。夜色很深。</p>"
  const duplicateViolation = findLockViolations(duplicateBefore, keptFirstOnly, [secondLock])
  assert.equal(duplicateViolation.length, 1)
  assert.equal(duplicateViolation[0].quote, "他把信收进袖口。")
  assert.equal(duplicateViolation[0].occurrenceIndex, 1)
  assert.equal(duplicateViolation[0].paragraphIndex, 1)

  assert.ok(selectionTouchesLock("信收进", [lock("他把信收进袖口。")]))
  assert.ok(selectionTouchesLock("他把信收进袖口。", [lock("他把信收进袖口。")]))
  assert.equal(selectionTouchesLock("海风很冷。", [lock("他把信收进袖口。")]), undefined)

  assert.equal(resolveLockStatus(lock("他把信收进袖口。"), before), "active")
  assert.equal(resolveLockStatus(lock("他把信收进袖口。"), removed), "stale")

  const prompt = lockPromptText([lock("他把信收进袖口。"), lock("海风很冷。", "stale")])
  assert.match(prompt, /他把信收进袖口。/)
  assert.doesNotMatch(prompt, /海风很冷。/)

  console.log("P0 lock guard: ok")
} finally {
  await rm(dir, { recursive: true, force: true })
}
