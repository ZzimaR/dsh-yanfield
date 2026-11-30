import type { Chapter, TrialChapter, TrialComment, TrialCommentImport, TrialPack, TrialParagraph } from "@/lib/types";
import { normalizeManuscript, sha256 } from "@/lib/provenance/hash";
import { normalizeParagraph } from "./relocate";

const MAX_TRIAL_CHAPTERS = 500;
const MAX_TRIAL_COMMENTS = 2000;
const MAX_COMMENT_BODY = 4000;
const MAX_COMMENT_QUOTE = 10_000;
const MAX_AUTHOR_NAME = 80;
const MAX_CONTEXT = 200;

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function manuscriptHtml(text: string): string {
  return text.split(/\n{2,}/).map((block) => block.trim()).filter(Boolean).map((block) => `<p>${escapeHtml(block).replace(/\n/g, "<br />")}</p>`).join("") || "<p></p>";
}

/** Split on blank lines while keeping offsets in the normalized chapter text. */
export function trialParagraphs(text: string): TrialParagraph[] {
  const paragraphs: TrialParagraph[] = [];
  let cursor = 0;
  for (const part of text.split(/(\n{2,})/)) {
    if (!part) continue;
    if (/^\n{2,}$/.test(part)) {
      cursor += part.length;
      continue;
    }
    const value = part.trim();
    if (value) {
      const leading = part.length - part.trimStart().length;
      paragraphs.push({
        index: paragraphs.length,
        startOffset: cursor + leading,
        endOffset: cursor + leading + value.length,
        hash: sha256(normalizeParagraph(value)),
      });
    }
    cursor += part.length;
  }
  return paragraphs;
}

export function trialChapter(chapter: Pick<Chapter, "id" | "title" | "content">): TrialChapter {
  const contentText = normalizeManuscript(chapter.content);
  return {
    id: chapter.id,
    title: chapter.title,
    contentText,
    contentHtml: manuscriptHtml(contentText),
    contentHash: sha256(contentText),
    paragraphs: trialParagraphs(contentText),
  };
}

export function buildTrialPack(input: { novelId: string; title: string; chapters: Chapter[]; exportedAt?: string }): TrialPack {
  if (input.chapters.length > MAX_TRIAL_CHAPTERS) throw new Error("试读包章节数量超过上限");
  return {
    format: "yanfield-trial",
    version: 2,
    novelId: input.novelId,
    title: input.title,
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    chapters: input.chapters.map(trialChapter),
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function safeId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,120}$/.test(value);
}

function validParagraphs(value: unknown, contentText: string): TrialParagraph[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 100_000) throw new Error("试读包段落无效");
  let previousEnd = 0;
  return value.map((item, index) => {
    if (!record(item) || item.index !== index || !Number.isInteger(item.startOffset) || !Number.isInteger(item.endOffset)
      || (item.startOffset as number) < previousEnd || (item.endOffset as number) <= (item.startOffset as number)
      || (item.endOffset as number) > contentText.length
      || typeof item.hash !== "string" || !/^[a-f0-9]{64}$/.test(item.hash)) throw new Error("试读包段落无效");
    const startOffset = item.startOffset as number;
    const endOffset = item.endOffset as number;
    if (sha256(normalizeParagraph(contentText.slice(startOffset, endOffset))) !== item.hash) throw new Error("试读包段落指纹不匹配");
    previousEnd = endOffset;
    return { index, startOffset, endOffset, hash: item.hash };
  });
}

export function validateTrialPack(value: unknown): TrialPack {
  if (!record(value) || value.format !== "yanfield-trial" || (value.version !== 1 && value.version !== 2) || !safeId(value.novelId)
    || typeof value.title !== "string" || !value.title.trim() || value.title.length > 300
    || typeof value.exportedAt !== "string" || !Number.isFinite(Date.parse(value.exportedAt))
    || !Array.isArray(value.chapters) || value.chapters.length > MAX_TRIAL_CHAPTERS) throw new Error("试读包格式无效");
  const version = value.version;
  const seen = new Set<string>();
  const chapters = value.chapters.map((item) => {
    if (!record(item) || !safeId(item.id) || seen.has(item.id) || typeof item.title !== "string" || item.title.length > 300
      || typeof item.contentText !== "string" || item.contentText.length > 2_000_000) throw new Error("试读包章节无效");
    seen.add(item.id);
    const contentText = item.contentText.replace(/\r\n?/g, "\n").normalize("NFC");
    return {
      id: item.id,
      title: item.title,
      contentText,
      contentHtml: manuscriptHtml(contentText),
      contentHash: sha256(contentText),
      paragraphs: validParagraphs(item.paragraphs, contentText),
    };
  });
  return { format: "yanfield-trial", version, novelId: value.novelId, title: value.title.trim(), exportedAt: value.exportedAt, chapters };
}

export function validateTrialCommentImport(value: unknown, pack: TrialPack): TrialCommentImport {
  if (!record(value) || value.format !== "yanfield-comments" || (value.version !== 1 && value.version !== 2) || value.novelId !== pack.novelId
    || typeof value.exportedAt !== "string" || !Number.isFinite(Date.parse(value.exportedAt))
    || !Array.isArray(value.comments) || value.comments.length > MAX_TRIAL_COMMENTS) throw new Error("批注文件格式无效");
  const version = value.version;
  const chapterById = new Map(pack.chapters.map((chapter) => [chapter.id, chapter]));
  const seen = new Set<string>();
  const comments: TrialComment[] = [];
  for (const item of value.comments) {
    if (!record(item) || !safeId(item.id) || seen.has(item.id) || !safeId(item.chapterId)
      || !(item.parentId === null || safeId(item.parentId))
      || typeof item.quote !== "string" || item.quote.length > MAX_COMMENT_QUOTE
      || typeof item.body !== "string" || !item.body.trim() || item.body.length > MAX_COMMENT_BODY
      || typeof item.authorName !== "string" || !item.authorName.trim() || item.authorName.length > MAX_AUTHOR_NAME
      || (item.status !== "open" && item.status !== "resolved")
      || typeof item.createdAt !== "string" || !Number.isFinite(Date.parse(item.createdAt))
      || (item.paragraphIndex !== undefined && (!Number.isSafeInteger(item.paragraphIndex) || (item.paragraphIndex as number) < 0))
      || (item.paragraphHash !== undefined && (typeof item.paragraphHash !== "string" || !/^[a-f0-9]{64}$/.test(item.paragraphHash)))
      || (item.prefix !== undefined && (typeof item.prefix !== "string" || item.prefix.length > MAX_CONTEXT))
      || (item.suffix !== undefined && (typeof item.suffix !== "string" || item.suffix.length > MAX_CONTEXT))) throw new Error("批注内容无效");
    if (!chapterById.has(item.chapterId)) throw new Error("批注引用了不存在的章节");
    const quote = item.quote;
    let startOffset = 0;
    let endOffset = 1;
    if (quote) {
      startOffset = item.startOffset as number;
      endOffset = item.endOffset as number;
      if (!Number.isSafeInteger(startOffset) || !Number.isSafeInteger(endOffset) || startOffset < 0 || endOffset <= startOffset) {
        throw new Error("批注文本范围无效");
      }
    }
    seen.add(item.id);
    comments.push({
      id: item.id,
      chapterId: item.chapterId,
      parentId: item.parentId,
      startOffset,
      endOffset,
      quote,
      body: item.body.trim(),
      authorName: item.authorName.trim(),
      status: item.status,
      createdAt: item.createdAt,
      paragraphIndex: item.paragraphIndex as number | undefined,
      paragraphHash: item.paragraphHash as string | undefined,
      prefix: item.prefix as string | undefined,
      suffix: item.suffix as string | undefined,
    });
  }
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  for (const comment of comments) {
    if (!comment.parentId) continue;
    const parent = byId.get(comment.parentId);
    if (!parent || parent.id === comment.id || parent.chapterId !== comment.chapterId || parent.parentId) throw new Error("批注回复引用了无效的父批注");
  }
  return { format: "yanfield-comments", version, novelId: pack.novelId, exportedAt: value.exportedAt, comments };
}
