import type { NovelListItem } from "./types";
import { apiUrl } from "@/lib/client/api";
import { getYanfieldLocale } from "@/lib/i18n/core";
import { downloadFile } from "@/components/review/download";

export interface EpubDownloadOptions {
  scope?: "book" | "volume" | "chapter" | "range";
  id?: string;
  from?: string;
  to?: string;
  language?: string;
  locale?: "zh" | "en";
}

/** 触发浏览器下载导出文件（GET /api/export/[novelId] 返回 attachment）。 */
export function downloadNovelExport(
  novelId: string,
  options: { format?: "md" | "txt"; scope?: "book" | "chapter" | "volume"; id?: string } = {},
): void {
  const params = new URLSearchParams({ format: options.format ?? "md", scope: options.scope ?? "book" });
  if (options.id) params.set("id", options.id);
  const href = apiUrl(`/api/export/${encodeURIComponent(novelId)}?${params.toString()}`);
  const anchor = document.createElement("a");
  anchor.href = href;
  anchor.rel = "noopener";
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

export async function downloadNovelEpub(novelId: string, options: EpubDownloadOptions = {}): Promise<void> {
  const params = new URLSearchParams({
    format: "epub",
    scope: options.scope ?? "book",
    locale: options.locale ?? getYanfieldLocale(),
    language: options.language ?? "und",
  });
  if (options.id) params.set("id", options.id);
  if (options.from) params.set("from", options.from);
  if (options.to) params.set("to", options.to);
  await downloadFile(`/api/export/${encodeURIComponent(novelId)}?${params.toString()}`, "yanfield.epub");
}

/** 从 novels 列表过滤 + 排序（前端本地处理）。 */
export function filterAndSortNovels(
  items: NovelListItem[],
  options: { search: string; genre: string; sort: string },
): NovelListItem[] {
  const keyword = options.search.trim().toLowerCase();
  const filtered = items.filter((novel) => {
    if (options.genre !== "all" && novel.genre !== options.genre) return false;
    if (!keyword) return true;
    const haystack = `${novel.title} ${novel.subtitle} ${novel.synopsis} ${novel.genre}`.toLowerCase();
    return haystack.includes(keyword);
  });

  const byRecent = (novel: NovelListItem) => novel.lastOpenedAt ?? novel.updatedAt;
  return [...filtered].sort((a, b) => {
    switch (options.sort) {
      case "created":
        return b.createdAt.localeCompare(a.createdAt);
      case "words":
        return (b.wordCount ?? 0) - (a.wordCount ?? 0);
      case "title":
        return a.title.localeCompare(b.title, "zh-CN");
      case "recent":
      default:
        return byRecent(b).localeCompare(byRecent(a));
    }
  });
}
