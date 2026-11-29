import { all, get, nowIso, run, type Row } from "@/lib/db";
import { ApiError } from "@/lib/api-utils";
import { normalizeManuscript, sha256 } from "@/lib/provenance/hash";
import { uid } from "@/lib/ui/cn";
import type { ChapterLock, ChapterLockView } from "@/lib/types";
import { lockPosition } from "./guard";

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
    ambiguous: Number(row.ambiguous) === 1,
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

function contextMatches(text: string, start: number, lock: Pick<ChapterLock, "quote" | "prefix" | "suffix">): boolean {
  const end = start + lock.quote.length;
  return (!lock.prefix || text.slice(Math.max(0, start - lock.prefix.length), start) === lock.prefix)
    && (!lock.suffix || text.slice(end, end + lock.suffix.length) === lock.suffix);
}

function uniquePosition(text: string, lock: Pick<ChapterLock, "quote" | "prefix" | "suffix" | "ambiguous">): number | undefined {
  const positions = occurrences(text, lock.quote);
  if (positions.length === 0) return undefined;
  if (positions.length === 1) {
    return lock.ambiguous && !contextMatches(text, positions[0], lock) ? undefined : positions[0];
  }
  const matched = positions.filter((start) => contextMatches(text, start, lock));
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

function lockView(lock: ChapterLock, text: string): ChapterLockView {
  const position = lockPosition(text, lock);
  return { ...lock, occurrenceIndex: position?.occurrenceIndex ?? 0, paragraphIndex: position?.paragraphIndex ?? -1 };
}

export function listChapterLockViews(chapterId: string): ChapterLockView[] {
  const chapter = chapterRow(chapterId);
  const text = normalizeManuscript(s(chapter?.content));
  return listChapterLocks(chapterId).map((lock) => lockView(lock, text));
}

export function getChapterLockView(id: string): ChapterLockView | undefined {
  const lock = getChapterLock(id);
  if (!lock) return undefined;
  const chapter = chapterRow(lock.chapterId);
  return lockView(lock, normalizeManuscript(s(chapter?.content)));
}

export function hasChapterLocks(chapterId: string): boolean {
  return Boolean(get<{ count: number }>("SELECT COUNT(*) AS count FROM chapter_locks WHERE chapter_id = ?", [chapterId])?.count);
}

export function deleteChapterLock(id: string): void {
  run("DELETE FROM chapter_locks WHERE id = ?", [id]);
}

function choosePosition(text: string, quote: string, prefix?: string, suffix?: string): number | undefined {
  const positions = occurrences(text, quote);
  if (positions.length === 1) return positions[0];
  if (positions.length <= 1) return undefined;
  const matched = positions.filter((start) => {
    const end = start + quote.length;
    return (!prefix || text.slice(Math.max(0, start - prefix.length), start) === prefix)
      && (!suffix || text.slice(end, end + suffix.length) === suffix);
  });
  return matched.length === 1 ? matched[0] : undefined;
}

export function createChapterLock(input: {
  novelId: string;
  chapterId: string;
  quote: string;
  prefix?: string;
  suffix?: string;
}): ChapterLock {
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
  const start = choosePosition(text, quote, input.prefix, input.suffix);
  if (start === undefined) throw new ApiError("该句在正文中出现多次，请提供前后文或选择更长片段", 400);
  const end = start + quote.length;
  const context = contextOf(text, start, end);
  const quoteHash = sha256(quote);
  const ambiguous = positions.length > 1;

  const existing = get<Row>("SELECT * FROM chapter_locks WHERE chapter_id = ? AND quote_hash = ?", [input.chapterId, quoteHash]);
  const overlap = listChapterLocks(input.chapterId).find((lock) => {
    if (lock.status !== "active" || lock.id === s(existing?.id)) return false;
    const other = uniquePosition(text, lock);
    return other !== undefined && start < other + lock.quote.length && end > other;
  });
  if (overlap) throw new ApiError("与已有锁金句重叠，请先解除或调整选区", 409);

  if (existing) {
    if (s(existing.status, "active") === "active") throw new ApiError("该句已锁定", 409);
    run(
      "UPDATE chapter_locks SET start_offset=?, end_offset=?, prefix=?, suffix=?, ambiguous=?, chapter_hash=?, status='active', updated_at=? WHERE id=?",
      [start, end, context.prefix, context.suffix, ambiguous ? 1 : 0, sha256(text), nowIso(), s(existing.id)],
    );
    return getChapterLock(s(existing.id))!;
  }

  const count = Number(get<{ count: number }>("SELECT COUNT(*) AS count FROM chapter_locks WHERE chapter_id = ?", [input.chapterId])?.count ?? 0);
  if (count >= MAX_LOCKS_PER_CHAPTER) throw new ApiError("每章最多锁定 20 句", 400);

  const id = uid("lock");
  const now = nowIso();
  run(
    "INSERT INTO chapter_locks (id,novel_id,chapter_id,quote,quote_hash,prefix,suffix,ambiguous,start_offset,end_offset,chapter_hash,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,'active',?,?)",
    [id, input.novelId, input.chapterId, quote, quoteHash, context.prefix, context.suffix, ambiguous ? 1 : 0, start, end, sha256(text), now, now],
  );
  return getChapterLock(id)!;
}

/** 把一条已漂移的锁重新绑定到当前正文；不改变其他锁。 */
export function rebindChapterLock(id: string, input: { quote?: string; prefix?: string; suffix?: string }): ChapterLock {
  const lock = getChapterLock(id);
  if (!lock) throw new ApiError("锁定金句不存在", 404);
  const chapter = chapterRow(lock.chapterId);
  if (!chapter) throw new ApiError("章节不存在", 404);
  const quote = (input.quote ?? lock.quote).trim().normalize("NFC");
  if (quote.length < MIN_QUOTE_LENGTH) throw new ApiError("锁定句太短，请选择至少 4 个字的完整句子", 400);
  if (quote.length > MAX_QUOTE_LENGTH) throw new ApiError("锁定句不能超过 500 字", 400);
  if (/[\r\n\u2028\u2029]/.test(quote)) throw new ApiError("锁定句不能跨段，请按单句锁定", 400);
  const text = normalizeManuscript(s(chapter.content));
  const positions = occurrences(text, quote);
  const start = choosePosition(text, quote, input.prefix, input.suffix);
  if (start === undefined) throw new ApiError("该句在正文中出现多次，请提供前后文或选择更长片段", 400);
  const end = start + quote.length;
  const context = contextOf(text, start, end);
  const quoteHash = sha256(quote);
  const ambiguous = positions.length > 1;
  const conflict = get<Row>("SELECT id FROM chapter_locks WHERE chapter_id = ? AND quote_hash = ? AND id <> ?", [lock.chapterId, quoteHash, id]);
  if (conflict) throw new ApiError("该句已锁定", 409);
  const overlap = listChapterLocks(lock.chapterId).find((other) => {
    if (other.id === id || other.status !== "active") return false;
    const otherStart = uniquePosition(text, other);
    return otherStart !== undefined && start < otherStart + other.quote.length && end > otherStart;
  });
  if (overlap) throw new ApiError("与已有锁金句重叠，请先解除或调整选区", 409);
  run(
    "UPDATE chapter_locks SET quote=?, quote_hash=?, start_offset=?, end_offset=?, prefix=?, suffix=?, ambiguous=?, chapter_hash=?, status='active', updated_at=? WHERE id=?",
    [quote, quoteHash, start, end, context.prefix, context.suffix, ambiguous ? 1 : 0, sha256(text), nowIso(), id],
  );
  return getChapterLock(id)!;
}

/** 删除本章所有已漂移的锁；返回删除数量。 */
export function deleteStaleChapterLocks(chapterId: string): number {
  return Number(run("DELETE FROM chapter_locks WHERE chapter_id = ? AND status = 'stale'", [chapterId]).changes ?? 0);
}

/** 章节版本回滚：用快照中的锁替换当前锁。 */
export function replaceChapterLocks(chapterId: string, locks: ChapterLock[]): void {
  run("DELETE FROM chapter_locks WHERE chapter_id = ?", [chapterId]);
  for (const lock of locks) {
    if (lock.chapterId !== chapterId) continue;
    run(
      "INSERT INTO chapter_locks (id,novel_id,chapter_id,quote,quote_hash,prefix,suffix,ambiguous,start_offset,end_offset,chapter_hash,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
      [lock.id, lock.novelId, lock.chapterId, lock.quote, lock.quoteHash, lock.prefix, lock.suffix, lock.ambiguous ? 1 : 0, lock.startOffset, lock.endOffset, lock.chapterHash, lock.status, lock.createdAt, lock.updatedAt],
    );
  }
}

export interface LockReanchorSummary {
  active: number;
  stale: number;
  newlyStale: ChapterLock[];
}

/** 章节正文变化后，尽量把锁重新锚定到新位置；找不到的转为 stale。 */
export function reanchorChapterLocks(chapterId: string): LockReanchorSummary {
  const chapter = chapterRow(chapterId);
  if (!chapter) return { active: 0, stale: 0, newlyStale: [] };
  const text = normalizeManuscript(s(chapter.content));
  const chapterHash = sha256(text);
  const newlyStale: ChapterLock[] = [];
  for (const lock of listChapterLocks(chapterId)) {
    const start = uniquePosition(text, lock);
    if (start === undefined) {
      run("UPDATE chapter_locks SET status='stale', updated_at=? WHERE id=?", [nowIso(), lock.id]);
      if (lock.status === "active") newlyStale.push({ ...lock, status: "stale" });
      continue;
    }
    const end = start + lock.quote.length;
    const context = contextOf(text, start, end);
    run(
      "UPDATE chapter_locks SET start_offset=?, end_offset=?, prefix=?, suffix=?, chapter_hash=?, status='active', updated_at=? WHERE id=?",
      [start, end, context.prefix, context.suffix, chapterHash, nowIso(), lock.id],
    );
  }
  const after = listChapterLocks(chapterId);
  return {
    active: after.filter((lock) => lock.status === "active").length,
    stale: after.filter((lock) => lock.status === "stale").length,
    newlyStale,
  };
}
