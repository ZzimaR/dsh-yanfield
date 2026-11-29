import { createHash } from "node:crypto";
import { ApiError } from "@/lib/api-utils";
import { createBookEpub } from "@/lib/export/book-epub";
import type { Chapter, Novel, Volume } from "@/lib/types";
import { safeFileName, type ExportVolumeGroup } from "./export";

export type EpubScope = "book" | "volume" | "chapter" | "range";

export interface EpubExportInput {
  novel: Novel;
  volumes: ExportVolumeGroup[];
  looseChapters: Chapter[];
  scope: EpubScope;
  id?: string | null;
  from?: string | null;
  to?: string | null;
  locale?: "zh" | "en";
  language?: string | null;
}

export interface EpubExportResult {
  body: Buffer;
  fileName: string;
  contentType: "application/epub+zip";
}

export function asEpubScope(value: string | null | undefined): EpubScope {
  return value === "volume" || value === "chapter" || value === "range" ? value : "book";
}

function selectedGroups(input: EpubExportInput): { volumes: ExportVolumeGroup[]; looseChapters: Chapter[]; chapters: Chapter[] } {
  const all = [
    ...input.volumes.flatMap((group) => group.chapters.map((chapter) => ({ chapter, volume: group.volume }))),
    ...input.looseChapters.map((chapter) => ({ chapter, volume: null as Volume | null })),
  ];
  if (input.scope === "book") {
    return { volumes: input.volumes, looseChapters: input.looseChapters, chapters: all.map((item) => item.chapter) };
  }
  if (input.scope === "volume") {
    if (!input.id) throw new ApiError("导出分卷需要提供 id（卷 ID）", 400);
    const group = input.volumes.find((item) => item.volume.id === input.id);
    if (!group) throw new ApiError("卷不存在", 404);
    return { volumes: [group], looseChapters: [], chapters: group.chapters };
  }
  if (input.scope === "chapter") {
    if (!input.id) throw new ApiError("导出单章需要提供 id（章节 ID）", 400);
    const chapter = all.find((item) => item.chapter.id === input.id)?.chapter;
    if (!chapter) throw new ApiError("章节不存在", 404);
    return { volumes: [], looseChapters: [chapter], chapters: [chapter] };
  }
  if (!input.from || !input.to) throw new ApiError("导出章节范围需要提供 from 和 to", 400);
  const from = all.findIndex((item) => item.chapter.id === input.from);
  const to = all.findIndex((item) => item.chapter.id === input.to);
  if (from < 0 || to < 0) throw new ApiError("章节不存在", 404);
  if (from > to) throw new ApiError("章节范围顺序无效", 400);
  const selected = all.slice(from, to + 1);
  const ids = new Set(selected.map((item) => item.chapter.id));
  return {
    volumes: input.volumes.map((group) => ({ ...group, chapters: group.chapters.filter((chapter) => ids.has(chapter.id)) })).filter((group) => group.chapters.length > 0),
    looseChapters: input.looseChapters.filter((chapter) => ids.has(chapter.id)),
    chapters: selected.map((item) => item.chapter),
  };
}

export function buildEpubExport(input: EpubExportInput): EpubExportResult {
  const selected = selectedGroups(input);
  if (!selected.chapters.length) throw new ApiError("没有可导出的章节", 400);
  if (selected.chapters.length > 2000) throw new ApiError("导出章节数量超过上限", 400);
  if (selected.chapters.reduce((sum, chapter) => sum + chapter.content.length, 0) > 64_000_000) throw new ApiError("导出内容过大", 413);
  const language = (input.language || "und").trim();
  if (!/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(language)) throw new ApiError("EPUB 语言代码无效", 400);
  const locale = input.locale ?? "zh";
  const timestamps = [input.novel.updatedAt, ...selected.chapters.map((chapter) => chapter.updatedAt)]
    .map((value) => Date.parse(value)).filter(Number.isFinite);
  const modified = new Date(timestamps.length ? Math.max(...timestamps) : 0).toISOString().replace(/\.\d{3}Z$/, "Z");
  const chapterIds = selected.chapters.map((chapter) => chapter.id);
  const identifier = `urn:yanfield:${createHash("sha256").update(JSON.stringify({ novelId: input.novel.id, scope: input.scope, chapterIds })).digest("hex")}`;
  const toBookChapter = (chapter: Chapter) => ({ id: chapter.id, title: chapter.title, contentHtml: chapter.content });
  const volumes = [
    ...selected.volumes.map((group) => ({ title: group.volume.title, chapters: group.chapters.map(toBookChapter) })),
    ...(selected.looseChapters.length ? [{ title: locale === "zh" ? "未分卷章节" : "Unfiled chapters", chapters: selected.looseChapters.map(toBookChapter) }] : []),
  ];
  let body: Buffer;
  try {
    body = createBookEpub({
      id: input.novel.id,
      title: input.novel.title,
      author: input.novel.author,
      description: input.novel.synopsis,
      language,
      uiLocale: locale,
      identifier,
      modified,
      volumes,
    });
  } catch (error) {
    if (error instanceof Error && /过大|章节数量/.test(error.message)) throw new ApiError("导出内容过大", 413);
    throw error;
  }
  const stamp = modified.slice(0, 10).replaceAll("-", "");
  return {
    body,
    fileName: `${safeFileName(input.novel.title)}-${input.scope}-${stamp}.epub`,
    contentType: "application/epub+zip",
  };
}

export function buildEpubResponse(result: EpubExportResult): Response {
  const headers = new Headers({
    "Content-Type": result.contentType,
    "Content-Disposition": `attachment; filename="yanfield.epub"; filename*=UTF-8''${encodeURIComponent(result.fileName)}`,
    "Cache-Control": "no-store",
    "Content-Length": String(result.body.length),
  });
  return new Response(new Uint8Array(result.body), { status: 200, headers });
}
