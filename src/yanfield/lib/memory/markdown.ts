/**
 * 纯本地 Markdown + Frontmatter 编解码器（chapters/*.md 与 bible/*.md）
 * Frontmatter 字段采用单行 JSON 值以兼顾 YAML 可读性与 100% 确定性无损往返。
 */
import { createHash } from "node:crypto";
import { textToHtml } from "@/lib/import/html";
import type { MemoryEntityType } from "@/lib/types";

export function hashMemoryText(text: string): string {
  return createHash("sha256").update(text.replace(/\r\n/g, "\n")).digest("hex");
}

export function stripHtmlToPlainText(htmlOrText: string): string {
  return htmlOrText
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|h[1-6]|blockquote|li|div)>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\r\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface ChapterMarkdownData {
  id: string;
  seqOrder: number;
  volumeNo: number;
  title: string;
  contentHash: string;
  inStoryTimeStart: string | null;
  inStoryTimeEnd: string | null;
  bodyText: string;
}

export interface BibleMarkdownData {
  id: string;
  type: MemoryEntityType;
  name: string;
  aliases: string[];
  isArchived: boolean;
  baseState: Record<string, unknown>;
  createdAt?: string;
  updatedAt?: string;
  bodyMarkdown: string;
}

function serializeFrontmatter(entries: ReadonlyArray<readonly [string, unknown]>): string {
  const lines = ["---"];
  for (const [key, value] of entries) {
    lines.push(`${key}: ${JSON.stringify(value === undefined ? null : value)}`);
  }
  lines.push("---");
  return lines.join("\n");
}

function parseFrontmatterValue(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  try {
    return JSON.parse(trimmed);
  } catch {
    if (trimmed === "true") return true;
    if (trimmed === "false") return false;
    if (trimmed === "null") return null;
    if (/^-?\d+(\.\d+)?$/.test(trimmed)) return Number(trimmed);
    return trimmed;
  }
}

export function parseFrontmatter(raw: string): { meta: Record<string, unknown>; body: string } {
  const normalized = raw.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { meta: {}, body: normalized.trim() };
  }
  const endMarker = normalized.indexOf("\n---\n", 4);
  const eofMarker = normalized.endsWith("\n---") ? normalized.length - 4 : -1;
  const splitAt = endMarker !== -1 ? endMarker : eofMarker;
  if (splitAt === -1) {
    return { meta: {}, body: normalized.trim() };
  }

  const headerBlock = normalized.slice(4, splitAt);
  const body = endMarker !== -1 ? normalized.slice(endMarker + 5).replace(/^\n+/, "").trim() : "";
  const meta: Record<string, unknown> = {};
  for (const line of headerBlock.split("\n")) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const key = line.slice(0, colon).trim();
    const val = line.slice(colon + 1);
    if (key) meta[key] = parseFrontmatterValue(val);
  }
  return { meta, body };
}

export function serializeChapterMarkdown(data: ChapterMarkdownData): string {
  const header = serializeFrontmatter([
    ["id", data.id],
    ["seq_order", data.seqOrder],
    ["volume_no", data.volumeNo],
    ["title", data.title],
    ["content_hash", data.contentHash],
    ["in_story_time_start", data.inStoryTimeStart],
    ["in_story_time_end", data.inStoryTimeEnd],
  ]);
  const cleanBody = data.bodyText.replace(/\r\n/g, "\n").trim();
  return cleanBody ? `${header}\n\n${cleanBody}\n` : `${header}\n`;
}

export function parseChapterMarkdown(raw: string, fallbackFileName: string): ChapterMarkdownData {
  const { meta, body } = parseFrontmatter(raw);
  const stem = fallbackFileName.replace(/\.md$/i, "");
  const seqPrefixMatch = /^(\d{1,6})-(.+)$/.exec(stem);
  const id = typeof meta.id === "string" && meta.id.trim()
    ? meta.id.trim()
    : (seqPrefixMatch ? seqPrefixMatch[2] : stem);
  const seqOrder = typeof meta.seq_order === "number" && Number.isInteger(meta.seq_order) && meta.seq_order > 0
    ? meta.seq_order
    : (seqPrefixMatch ? Math.max(1, Number(seqPrefixMatch[1])) : 1);
  const volumeNo = typeof meta.volume_no === "number" && Number.isInteger(meta.volume_no) && meta.volume_no > 0
    ? meta.volume_no
    : 1;
  const title = typeof meta.title === "string" && meta.title.trim() ? meta.title.trim() : stem;
  const contentHash = typeof meta.content_hash === "string" ? meta.content_hash : "";
  const inStoryTimeStart = typeof meta.in_story_time_start === "string" ? meta.in_story_time_start : null;
  const inStoryTimeEnd = typeof meta.in_story_time_end === "string" ? meta.in_story_time_end : null;
  return {
    id,
    seqOrder,
    volumeNo,
    title,
    contentHash,
    inStoryTimeStart,
    inStoryTimeEnd,
    bodyText: body,
  };
}

const ENTITY_TYPES = new Set<MemoryEntityType>(["character", "location", "item", "faction", "concept"]);

export function serializeBibleMarkdown(data: BibleMarkdownData): string {
  const header = serializeFrontmatter([
    ["id", data.id],
    ["type", data.type],
    ["name", data.name],
    ["aliases", data.aliases],
    ["is_archived", data.isArchived],
    ["base_state", data.baseState],
    ["created_at", data.createdAt ?? null],
    ["updated_at", data.updatedAt ?? null],
  ]);
  const cleanBody = data.bodyMarkdown.replace(/\r\n/g, "\n").trim();
  return cleanBody ? `${header}\n\n${cleanBody}\n` : `${header}\n`;
}

export function parseBibleMarkdown(raw: string, relativePath: string): BibleMarkdownData {
  const { meta, body } = parseFrontmatter(raw);
  const baseName = relativePath.split("/").pop()?.replace(/\.md$/i, "") ?? relativePath;
  const typeMatch = /^(character|location|item|faction|concept)-(.+)$/.exec(baseName);
  const rawType = typeof meta.type === "string" ? meta.type : typeMatch?.[1];
  const type: MemoryEntityType = ENTITY_TYPES.has(rawType as MemoryEntityType) ? (rawType as MemoryEntityType) : "concept";
  const id = typeof meta.id === "string" && meta.id.trim() ? meta.id.trim() : (typeMatch?.[2] ?? baseName);
  const name = typeof meta.name === "string" && meta.name.trim() ? meta.name.trim() : id;
  const aliases = Array.isArray(meta.aliases) ? meta.aliases.filter((x): x is string => typeof x === "string") : [];
  const isArchived = meta.is_archived === true || meta.is_archived === 1;
  const baseState = meta.base_state && typeof meta.base_state === "object" && !Array.isArray(meta.base_state)
    ? (meta.base_state as Record<string, unknown>)
    : {};
  return {
    id,
    type,
    name,
    aliases,
    isArchived,
    baseState,
    createdAt: typeof meta.created_at === "string" ? meta.created_at : undefined,
    updatedAt: typeof meta.updated_at === "string" ? meta.updated_at : undefined,
    bodyMarkdown: body,
  };
}

export function markdownBodyToTiptapHtml(markdownBody: string): string {
  return textToHtml(markdownBody);
}
