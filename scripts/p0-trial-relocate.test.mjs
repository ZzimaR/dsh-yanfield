/** P0-3 trial protocol v2 and pure comment relocation. */
import assert from "node:assert/strict"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { build } from "esbuild"

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p0-trial-relocate-"))
try {
  const outfile = path.join(dir, "trial.mjs")
  await build({
    stdin: {
      contents: [
        'export * from "@/lib/reader/relocate"',
        'export * from "@/lib/reader/trial"',
      ].join("\n"),
      resolveDir: root,
      sourcefile: "trial-entry.ts",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    alias: { "@": path.join(root, "src/yanfield") },
    logLevel: "silent",
  })
  const { relocateComment, normalizeParagraph, trialParagraphs, validateTrialCommentImport, validateTrialPack, buildTrialPack } = await import(pathToFileURL(outfile).href)

  const original = "潮水退去后，账本出现在石阶上。\n\n纸船漂向对岸，周晚没有回头。\n\n风把最后一页吹进了江里。"
  const paragraphs = trialParagraphs(original)
  assert.equal(paragraphs.length, 3)
  assert.equal(paragraphs[0].startOffset, 0)
  assert.ok(paragraphs.every((paragraph) => paragraph.hash.length === 64))
  assert.ok(paragraphs[1].startOffset > paragraphs[0].endOffset)
  assert.equal(paragraphs[1].endOffset - paragraphs[1].startOffset, "纸船漂向对岸，周晚没有回头。".length)

  const quote = "纸船漂向对岸"
  const offset = original.indexOf(quote)
  const baseComment = {
    id: "comment-1", chapterId: "chapter-1", parentId: null,
    startOffset: offset, endOffset: offset + quote.length, quote,
    body: "这里很好", authorName: "读者", status: "open", createdAt: "2026-11-30T12:00:00.000Z",
  }

  const exact = relocateComment({ text: original, paragraphs, comment: baseComment })
  assert.equal(exact.mode, "exact")
  assert.equal(exact.anchorState, "valid")
  assert.equal(exact.startOffset, offset)

  const shifted = "新的开头。\n\n" + original
  const shiftedParagraphs = trialParagraphs(shifted)
  const paragraph = relocateComment({
    text: shifted,
    paragraphs: shiftedParagraphs,
    comment: { ...baseComment, paragraphIndex: 1, paragraphHash: paragraphs[1].hash },
  })
  assert.equal(paragraph.mode, "paragraph")
  assert.equal(paragraph.anchorState, "valid")
  assert.equal(shifted.slice(paragraph.startOffset, paragraph.endOffset), quote)

  const changedParagraph = shifted.replace("周晚没有回头", "周晚没有停下")
  const fuzzy = relocateComment({
    text: changedParagraph,
    paragraphs: trialParagraphs(changedParagraph),
    comment: { ...baseComment, paragraphHash: paragraphs[1].hash },
  })
  assert.equal(fuzzy.mode, "fuzzy")
  assert.equal(fuzzy.anchorState, "stale")
  assert.equal(changedParagraph.slice(fuzzy.startOffset, fuzzy.endOffset), quote)

  const typoText = "纸船飘向对岸，周晚没有回头，风把最后一页吹进了江里。"
  const longQuote = "纸船漂向对岸，周晚没有回头，风把"
  const typoMatch = relocateComment({
    text: typoText,
    paragraphs: trialParagraphs(typoText),
    comment: { ...baseComment, startOffset: 60, endOffset: 60 + longQuote.length, quote: longQuote, paragraphHash: undefined },
  })
  assert.equal(typoMatch.mode, "fuzzy", JSON.stringify({ typoMatch, typoText, longQuote }))
  assert.ok(typoMatch.quote.includes("纸船"))

  const punctuation = shifted.replace("纸船漂向对岸，", "纸船漂向对岸 ")
  const punctuationMatch = relocateComment({
    text: punctuation,
    paragraphs: trialParagraphs(punctuation),
    comment: { ...baseComment, paragraphHash: paragraphs[1].hash },
  })
  assert.equal(punctuationMatch.mode, "fuzzy")
  assert.ok(punctuationMatch.quote)

  const removed = shifted.replace(quote, "小船已经靠岸")
  const orphan = relocateComment({
    text: removed,
    paragraphs: trialParagraphs(removed),
    comment: { ...baseComment, paragraphHash: paragraphs[1].hash },
  })
  assert.equal(orphan.mode, "orphan")
  assert.equal(orphan.anchorState, "stale")
  assert.equal(orphan.quote, "")

  const repeated = "纸船漂向对岸。\n\n纸船漂向对岸。"
  const ambiguous = relocateComment({
    text: repeated,
    paragraphs: trialParagraphs(repeated),
    comment: { ...baseComment, startOffset: 40, endOffset: 40 + quote.length, paragraphHash: undefined },
  })
  assert.equal(ambiguous.mode, "orphan", "two equally good matches must not be attached")

  assert.equal(normalizeParagraph("  纸船 \n 漂向对岸  "), "纸船 漂向对岸")

  const pack = buildTrialPack({
    novelId: "novel-1",
    title: "漂",
    chapters: [{ id: "chapter-1", title: "第一章", content: original.replaceAll("\n", "<br>") }],
  })
  assert.equal(pack.version, 2)
  assert.ok(pack.chapters[0].paragraphs?.length)
  const validatedPack = validateTrialPack(pack)
  assert.equal(validatedPack.version, 2)
  assert.equal(validatedPack.chapters[0].paragraphs[1].hash, paragraphs[1].hash)
  const v2 = validateTrialCommentImport({
    format: "yanfield-comments", version: 2, novelId: "novel-1", exportedAt: "2026-11-30T12:00:00.000Z",
    comments: [{ ...baseComment, paragraphIndex: 1, paragraphHash: paragraphs[1].hash, prefix: "潮水退去后", suffix: "，周晚没有回头。" }],
  }, pack)
  assert.equal(v2.version, 2)
  assert.equal(v2.comments[0].paragraphHash, paragraphs[1].hash)
  const v1 = validateTrialCommentImport({
    format: "yanfield-comments", version: 1, novelId: "novel-1", exportedAt: "2026-11-30T12:00:00.000Z",
    comments: [baseComment],
  }, pack)
  assert.equal(v1.version, 1)

  console.log("P0 trial relocate: ok")
} finally {
  await rm(dir, { recursive: true, force: true })
}
