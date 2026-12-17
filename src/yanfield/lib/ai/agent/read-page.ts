import { estimateTokens } from "@/lib/ui/cn"
import type { Fields } from "./types";

export const TOOL_RECEIPT_LIMIT = 4000;

/** Fit the serialized receipt, including JSON escapes and pagination metadata. */
export function chapterReadPage(row: Fields, offset: number, limit: number, tokenLimit = Infinity): Fields {
  const fits = (value: Fields) => {
    const serialized = JSON.stringify(value)
    return serialized.length <= TOOL_RECEIPT_LIMIT && estimateTokens(serialized) <= tokenLimit
  }
  const text = String(row.content ?? "");
  const start = Math.min(offset, text.length);
  const pagination = (length: number) => ({
    content: text.slice(start, start + length),
    contentOffset: start,
    contentEnd: start + length,
    contentTotal: text.length,
    nextOffset: start + length < text.length ? start + length : null,
    truncated: start + length < text.length,
  });
  const maxLength = Math.min(limit, text.length - start);
  const fullPage = { ...row, ...pagination(maxLength) };
  if (fits(fullPage)) return fullPage;

  const { id, title, wordCount, field, fields, source, materialKind, chapterId, pendingDelete } = row;
  const page = (length: number) => ({ id, title, wordCount, field, fields, source, materialKind, chapterId, pendingDelete, ...pagination(length) });
  let low = 0;
  let high = maxLength;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(page(middle))) low = middle;
    else high = middle - 1;
  }
  return page(low);
}
