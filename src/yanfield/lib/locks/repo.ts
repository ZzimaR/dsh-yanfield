import { all, get, nowIso, run, type Row } from "@/lib/db";
import { ApiError } from "@/lib/api-utils";
import { normalizeManuscript, sha256 } from "@/lib/provenance/hash";
import { uid } from "@/lib/ui/cn";
import type { ChapterLock } from "@/lib/types";

const MAX_LOCKS_PER_CHAPTER = 20;
const MIN_QUOTE_LENGTH = 4;
const MAX_QUOTE_LENGTH = 500;
const CONTEXT_LENGTH = 12;

const s = (value: unknown, fallback = ""): string =>
  typeof value === "string" ? value : value == null ? fallback : String(value);

function lockFromRow(row: Row): ChapterLock {
  return {
    id: s(row.id),
    novelId: s(row.novel_id),
    chapterId: s(row.chapter_id),
    quote: s(row.quote),
    quoteHash: s(row.quote_hash),
    prefix: s(row.prefix),
    suffix: s(row.suffix),
    startOffset: Number(row.start_offset),
    endOffset: Number(row.end_offset),
    chapterHash: s(row.chapter_hash),
    status: s(row.status, "active") === "stale" ? "stale" : "active",
    createdAt: s(row.created_at),
    updatedAt: s(row.updated_at),
  };
}

function chapterRow(chapterId: string): Row | undefined {
  return get<Row>("SELECT id,novel_id,content FROM chapters WHERE id = ?", [chapterId]);
}

function occurrences(text: string, quote: string): number[] {
  const result: number[] = [];
  let index = text.indexOf(quote);
  while (index >= 0) {
    result.push(index);
    index = text.indexOf(quote, index + Math.max(1, quote.length));
  }
  return result;
}

function contextOf(text: string, start: number, end: number): { prefix: string; suffix: string } {
  return {
    prefix: text.slice(Math.max(0, start - CONTEXT_LENGTH), start),
    suffix: text.slice(end, end + CONTEXT_LENGTH),
  };
}

function uniquePosition(text: string, lock: Pick<ChapterLock, "quote" | "prefix" | "suffix">): number | undefined {
  const positions = occurrences(text, lock.quote);
  if (positions.length === 1) return positions[0];
  if (positions.length <= 1) return undefined;
  const matched = positions.filter((start) => {
    const end = start + lock.quote.length;
    return text.slice(Math.max(0, start - CONTEXT_LENGTH), start) === lock.prefix
      && text.slice(end, end + CONTEXT_LENGTH) === lock.suffix;
  });
  return matched.length === 1 ? matched[0] : undefined;
}

export function listChapterLocks(chapterId: string): ChapterLock[] {
  return all<Row>("SELECT * FROM chapter_locks WHERE chapter_id = ? ORDER BY created_at,rowid", [chapterId])
    .map(lockFromRow);
}

export function getChapterLock(id: string): ChapterLock | undefined {
  const row = get<Row>("SELECT * FROM chapter_locks WHERE id = ?", [id]);
  return row ? lockFromRow(row) : undefined;
}

export function hasChapterLocks(chapterId: string): boolean {
  return Boolean(get<{ count: number }>("SELECT COUNT(*) AS count FROM chapter_locks WHERE chapter_id = ?", [chapterId])?.count);
}

export function deleteChapterLock(id: string): void {
  run("DELETE FROM chapter_locks WHERE id = ?", [id]);
}

export function createChapterLock(input: { novelId: string; chapterId: string; quote: string }): ChapterLock {
  const chapter = chapterRow(input.chapterId);
  if (!chapter) throw new ApiError("章节不存在", 404);
  if (s(chapter.novel_id) !== input.novelId) throw new ApiError("章节不属于该作品", 400);

  const quote = input.quote.trim().normalize("NFC");
  if (quote.length < MIN_QUOTE_LENGTH) throw new ApiError("锁定句太短，请选择至少 4 个字的完整句子", 400);
  if (quote.length > MAX_QUOTE_LENGTH) throw new ApiError("锁定句不能超过 500 字", 400);
  if (/[\r\n\u2028\u2029]/.test(quote)) throw new ApiError("锁定句不能跨段，请按单句锁定", 400);

  const text = normalizeManuscript(s(chapter.content));
  const positions = occurrences(text, quote);
  if (!positions.length) throw new ApiError("锁定句不在当前正文中", 400);
  if (positions.length > 1) throw new ApiError("该句在正文中出现多次，请选择更长片段", 400);

  const quoteHash = sha256(quote);
  const existing = get<Row>("SELECT * FROM chapter_locks WHERE chapter_id = ? AND quote_hash = ?", [input.chapterId, quoteHash]);
  if (existing) {
    if (s(existing.status, "active") === "active") throw new ApiError("该句已锁定", 409);
    const start = positions[0];
    const end = start + quote.length;
    const context = contextOf(text, start, end);
    run(
      "UPDATE chapter_locks SET start_offset=?, end_offset=?, prefix=?, suffix=?, chapter_hash=?, status='active', updated_at=? WHERE id=?",
      [start, end, context.prefix, context.suffix, sha256(text), nowIso(), s(existing.id)],
    );
    return getChapterLock(s(existing.id))!;
  }

  const count = Number(get<{ count: number }>("SELECT COUNT(*) AS count FROM chapter_locks WHERE chapter_id = ?", [input.chapterId])?.count ?? 0);
  if (count >= MAX_LOCKS_PER_CHAPTER) throw new ApiError("每章最多锁定 20 句", 400);

  const start = positions[0];
  const end = start + quote.length;
  const context = contextOf(text, start, end);
  const id = uid("lock");
  const now = nowIso();
  run(
    "INSERT INTO chapter_locks (id,novel_id,chapter_id,quote,quote_hash,prefix,suffix,start_offset,end_offset,chapter_hash,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,'active',?,?)",
    [id, input.novelId, input.chapterId, quote, quoteHash, context.prefix, context.suffix, start, end, sha256(text), now, now],
  );
  return getChapterLock(id)!;
}

/** 章节正文变化后，尽量把锁重新锚定到新位置；找不到的转为 stale。 */
export function reanchorChapterLocks(chapterId: string): void {
  const chapter = chapterRow(chapterId);
  if (!chapter) return;
  const text = normalizeManuscript(s(chapter.content));
  const chapterHash = sha256(text);
  for (const lock of listChapterLocks(chapterId)) {
    const start = uniquePosition(text, lock);
    if (start === undefined) {
      run("UPDATE chapter_locks SET status='stale', updated_at=? WHERE id=?", [nowIso(), lock.id]);
      continue;
    }
    const end = start + lock.quote.length;
    const context = contextOf(text, start, end);
    run(
      "UPDATE chapter_locks SET start_offset=?, end_offset=?, prefix=?, suffix=?, chapter_hash=?, status='active', updated_at=? WHERE id=?",
      [start, end, context.prefix, context.suffix, chapterHash, nowIso(), lock.id],
    );
  }
}
