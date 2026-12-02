/** TXT/Markdown 拆章与卷章映射。 */

import type { ImportChapterDraft } from "@/lib/types";
import { MAX_IMPORT_CHAPTERS, MAX_IMPORT_TITLE } from "./limits";
import { ImportError, type ImportFormat, type ImportPreviewChapter } from "./types";

/** 默认章节切分正则：行首「第X章/回/节/卷/篇/集」或「1、」「1.」编号行。 */
export const DEFAULT_SPLIT_REGEX =
  "^[ \\t　]*(?:第[零〇一二三四五六七八九十百千万两\\d]+[章回节卷篇集][^\\n]{0,40}|\\d{1,4}[、.．:：][^\\n]{0,40}|(?:chapter|volume|book|part)\\s+(?:\\d{1,4}|[ivxlcdm]{1,8}|[a-z]+(?:[- ][a-z]+){0,2})(?:\\s*[:.\\-–—]\\s*[^\\n]{0,80})?|(?:prologue|epilogue|interlude|afterword|foreword)\\b[^\\n]{0,80})[ \\t]*$";

function cleanTitle(line: string): string {
  return line
    .replace(/^[\s　#*\-—=]+/, "")
    .replace(/[\s　]+$/, "")
    .trim();
}

/** 纯文本拆章；与旧 API 层 splitChapters 行为一致，但只抛 ImportError。 */
export function splitChapters(text: string, customRegex?: string, fallbackTitle = "正文"): ImportChapterDraft[] {
  const source = text.replace(/\r\n?/g, "\n").trim();
  if (!source) return [];

  let regex: RegExp;
  try {
    regex = new RegExp(customRegex?.trim() || DEFAULT_SPLIT_REGEX, customRegex?.trim() ? "gm" : "gmi");
  } catch {
    throw new ImportError("章节分割正则无效", "IMPORT_INVALID_REGEX");
  }

  const headings: { index: number; end: number; title: string }[] = [];
  let guard = 0;
  while (true) {
    const match = regex.exec(source);
    if (!match) break;
    guard += 1;
    if (guard > 20000) throw new ImportError("章节分割次数过多，请检查分割正则", "IMPORT_INVALID_REGEX");
    if (match[0].length === 0) {
      regex.lastIndex += 1;
      continue;
    }
    let end = match.index + match[0].length;
    while (end < source.length && source[end] !== "\n") end += 1;
    headings.push({ index: match.index, end, title: cleanTitle(source.slice(match.index, end)) });
    if (headings.length > MAX_IMPORT_CHAPTERS) {
      throw new ImportError(`章节数超过上限（${MAX_IMPORT_CHAPTERS}），请拆分文件后导入`, "IMPORT_TOO_MANY_CHAPTERS");
    }
  }

  const latinSource = !/[\u3400-\u4e00\u9fff]/.test(source);
  if (headings.length === 0) return [{ title: latinSource ? "Body" : fallbackTitle, content: source }];

  const drafts: ImportChapterDraft[] = [];
  const prelude = source.slice(0, headings[0].index).trim();
  if (prelude) drafts.push({ title: latinSource ? "Front matter" : "前言", content: prelude });

  headings.forEach((heading, index) => {
    const nextIndex = index + 1 < headings.length ? headings[index + 1].index : source.length;
    const content = source.slice(heading.end, nextIndex).trim();
    if (!content) return;
    drafts.push({ title: heading.title || (latinSource ? `Chapter ${drafts.length + 1}` : `第 ${drafts.length + 1} 章`), content });
  });

  if (drafts.length === 0) return [{ title: latinSource ? "Body" : fallbackTitle, content: source }];
  if (drafts.length > MAX_IMPORT_CHAPTERS) {
    throw new ImportError(`章节数超过上限（${MAX_IMPORT_CHAPTERS}，含前言），请拆分文件后导入`, "IMPORT_TOO_MANY_CHAPTERS");
  }
  return drafts;
}

export interface ManuscriptParseOptions {
  format: Extract<ImportFormat, "txt" | "md">;
  fileName: string;
  regex?: string;
}

function baseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, "").trim() || "正文";
}

function ensureRegex(regex?: string): void {
  if (!regex?.trim()) return;
  try {
    new RegExp(regex, "gm");
  } catch {
    throw new ImportError("章节分割正则无效", "IMPORT_INVALID_REGEX");
  }
}

function trimTitle(value: string): string {
  return value.trim().slice(0, MAX_IMPORT_TITLE);
}

function markdownHeadings(text: string): Array<{ index: number; end: number; level: 1 | 2; title: string }> {
  const headings: Array<{ index: number; end: number; level: 1 | 2; title: string }> = [];
  const regex = /^(#{1,2})[ \t]+(.+?)[ \t]*#*[ \t]*$/gm;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text))) {
    let end = match.index + match[0].length;
    while (end < text.length && text[end] !== "\n") end += 1;
    headings.push({
      index: match.index,
      end,
      level: match[1].length === 1 ? 1 : 2,
      title: trimTitle(match[2]),
    });
    if (headings.length > MAX_IMPORT_CHAPTERS) {
      throw new ImportError(`章节数超过上限（${MAX_IMPORT_CHAPTERS}），请拆分文件后导入`, "IMPORT_TOO_MANY_CHAPTERS");
    }
  }
  return headings;
}

function parseMarkdown(text: string): ImportChapterDraft[] {
  const headings = markdownHeadings(text);
  if (!headings.length) return [];
  const levels = new Set(headings.map((heading) => heading.level));
  const twoLevels = levels.has(1) && levels.has(2);
  const drafts: ImportChapterDraft[] = [];
  let volumeTitle: string | undefined;
  const push = (title: string, content: string) => {
    const body = content.trim();
    if (!body) return;
    drafts.push({ title: trimTitle(title) || "未命名章节", content: body, ...(twoLevels && volumeTitle ? { volumeTitle } : {}) });
  };

  const prelude = text.slice(0, headings[0].index).trim();
  if (prelude) push("前言", prelude);

  headings.forEach((heading, index) => {
    const nextIndex = index + 1 < headings.length ? headings[index + 1].index : text.length;
    const content = text.slice(heading.end, nextIndex);
    if (twoLevels) {
      if (heading.level === 1) {
        volumeTitle = heading.title;
        return;
      }
      push(heading.title, content);
      return;
    }
    push(heading.title, content);
  });
  return drafts;
}

export function parseManuscriptText(text: string, options: ManuscriptParseOptions): ImportPreviewChapter[] {
  const source = text.replace(/\r\n?/g, "\n").trim();
  if (!source) throw new ImportError("文件内容为空", "IMPORT_EMPTY");
  ensureRegex(options.regex);
  const fallbackTitle = baseName(options.fileName);

  let drafts: ImportChapterDraft[] = [];
  if (options.format === "md") drafts = parseMarkdown(source);
  if (!drafts.length) drafts = splitChapters(source, options.regex, fallbackTitle).map((draft) => ({
    ...draft,
    title: trimTitle(draft.title),
  }));
  if (!drafts.length) throw new ImportError("没有解析出章节内容", "IMPORT_EMPTY");
  if (drafts.length > MAX_IMPORT_CHAPTERS) {
    throw new ImportError(`章节数超过上限（${MAX_IMPORT_CHAPTERS}），请拆分文件后导入`, "IMPORT_TOO_MANY_CHAPTERS");
  }
  return drafts;
}
