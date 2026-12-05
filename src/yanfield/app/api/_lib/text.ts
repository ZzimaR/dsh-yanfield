/**
 * 导入相关的文本工具：按章节标题拆分、纯文本 ⇄ Tiptap HTML。
 *
 * 纯函数实现已下沉到 `@/lib/import/`，这里只保留 API 层兼容包装。
 */
import { ApiError } from "@/lib/api-utils";
import { countWords, stripHtml } from "@/lib/ui/cn";
import {
  DEFAULT_SPLIT_REGEX,
  splitChapters as splitChaptersPure,
} from "@/lib/import/manuscript";
import { looksLikeHtml, textToHtml } from "@/lib/import/html";
import type { ImportChapterDraft } from "@/lib/types";
import { MAX_IMPORT_CHAPTERS } from "@/lib/import/limits";

export { countWords, stripHtml, looksLikeHtml, textToHtml, DEFAULT_SPLIT_REGEX, MAX_IMPORT_CHAPTERS };

/** 章节正文入库前统一转 HTML：已是 HTML 则清掉危险标签/内联事件 */
export function toContentHtml(content: string): string {
  if (!looksLikeHtml(content)) return textToHtml(content);
  return content
    .replace(/<\s*(script|style|iframe|object|embed)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, "")
    .replace(/\son\w+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, "");
}

/**
 * 按章节标题拆分纯文本。
 * @param text 原始文本
 * @param customRegex 自定义切分正则（用户提供，可无捕获组；无效时抛 400）
 * @param fallbackTitle 未识别到任何标题时使用的章名
 */
export function splitChapters(text: string, customRegex?: string, fallbackTitle = "正文"): ImportChapterDraft[] {
  try {
    return splitChaptersPure(text, customRegex, fallbackTitle);
  } catch (error) {
    if (error instanceof Error && error.name === "ImportError") {
      const status = (error as Error & { status?: number }).status ?? 400;
      throw new ApiError(error.message, status);
    }
    throw error;
  }
}
