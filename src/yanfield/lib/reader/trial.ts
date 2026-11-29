import type { Chapter, TrialChapter, TrialComment, TrialCommentImport, TrialPack } from "@/lib/types";
import { normalizeManuscript, sha256 } from "@/lib/provenance/hash";

const MAX_TRIAL_CHAPTERS = 500;
const MAX_TRIAL_COMMENTS = 2000;
const MAX_COMMENT_BODY = 4000;
const MAX_AUTHOR_NAME = 80;

function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

export function manuscriptHtml(text: string): string {
  return text.split(/\n{2,}/).map((block) => block.trim()).filter(Boolean).map((block) => `<p>${escapeHtml(block).replace(/\n/g, "<br />")}</p>`).join("") || "<p></p>";
}

export function trialChapter(chapter: Pick<Chapter, "id" | "title" | "content">): TrialChapter {
  const contentText = normalizeManuscript(chapter.content);
  return {
    id: chapter.id,
    title: chapter.title,
    contentText,
    contentHtml: manuscriptHtml(contentText),
    contentHash: sha256(contentText),
  };
}

export function buildTrialPack(input: { novelId: string; title: string; chapters: Chapter[]; exportedAt?: string }): TrialPack {
  if (input.chapters.length > MAX_TRIAL_CHAPTERS) throw new Error("试读包章节数量超过上限");
  return {
    format: "yanfield-trial",
    version: 1,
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

export function validateTrialPack(value: unknown): TrialPack {
  if (!record(value) || value.format !== "yanfield-trial" || value.version !== 1 || !safeId(value.novelId)
    || typeof value.title !== "string" || !value.title.trim() || value.title.length > 300
    || typeof value.exportedAt !== "string" || !Number.isFinite(Date.parse(value.exportedAt))
    || !Array.isArray(value.chapters) || value.chapters.length > MAX_TRIAL_CHAPTERS) throw new Error("试读包格式无效");
  const seen = new Set<string>();
  const chapters = value.chapters.map((item) => {
    if (!record(item) || !safeId(item.id) || seen.has(item.id) || typeof item.title !== "string" || item.title.length > 300
      || typeof item.contentText !== "string" || item.contentText.length > 2_000_000) throw new Error("试读包章节无效");
    seen.add(item.id);
    const contentText = item.contentText.replace(/\r\n?/g, "\n").normalize("NFC");
    return { id: item.id, title: item.title, contentText, contentHtml: manuscriptHtml(contentText), contentHash: sha256(contentText) };
  });
  return { format: "yanfield-trial", version: 1, novelId: value.novelId, title: value.title.trim(), exportedAt: value.exportedAt, chapters };
}

export function validateTrialCommentImport(value: unknown, pack: TrialPack): TrialCommentImport {
  if (!record(value) || value.format !== "yanfield-comments" || value.version !== 1 || value.novelId !== pack.novelId
    || typeof value.exportedAt !== "string" || !Number.isFinite(Date.parse(value.exportedAt))
    || !Array.isArray(value.comments) || value.comments.length > MAX_TRIAL_COMMENTS) throw new Error("批注文件格式无效");
  const chapterById = new Map(pack.chapters.map((chapter) => [chapter.id, chapter]));
  const seen = new Set<string>();
  const comments: TrialComment[] = [];
  for (const item of value.comments) {
    if (!record(item) || !safeId(item.id) || seen.has(item.id) || !safeId(item.chapterId)
      || !(item.parentId === null || safeId(item.parentId))
      || !Number.isInteger(item.startOffset) || !Number.isInteger(item.endOffset)
      || typeof item.quote !== "string" || typeof item.body !== "string" || !item.body.trim() || item.body.length > MAX_COMMENT_BODY
      || typeof item.authorName !== "string" || !item.authorName.trim() || item.authorName.length > MAX_AUTHOR_NAME
      || (item.status !== "open" && item.status !== "resolved")
      || typeof item.createdAt !== "string" || !Number.isFinite(Date.parse(item.createdAt))) throw new Error("批注内容无效");
    const chapter = chapterById.get(item.chapterId);
    const startOffset = item.startOffset as number;
    const endOffset = item.endOffset as number;
    if (!chapter || startOffset < 0 || endOffset <= startOffset || endOffset > chapter.contentText.length
      || chapter.contentText.slice(startOffset, endOffset) !== item.quote) throw new Error("批注文本范围与试读包不匹配");
    seen.add(item.id);
    comments.push({
      id: item.id,
      chapterId: item.chapterId,
      parentId: item.parentId,
      startOffset,
      endOffset,
      quote: item.quote,
      body: item.body.trim(),
      authorName: item.authorName.trim(),
      status: item.status,
      createdAt: item.createdAt,
    });
  }
  const byId = new Map(comments.map((comment) => [comment.id, comment]));
  for (const comment of comments) {
    if (!comment.parentId) continue;
    const parent = byId.get(comment.parentId);
    if (!parent || parent.id === comment.id || parent.chapterId !== comment.chapterId || parent.parentId) throw new Error("批注回复引用了无效的父批注");
  }
  return { format: "yanfield-comments", version: 1, novelId: pack.novelId, exportedAt: value.exportedAt, comments };
}
