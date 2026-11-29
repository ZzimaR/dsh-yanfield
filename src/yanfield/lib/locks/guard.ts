import { stripHtml } from "@/lib/ui/cn";
import type { ChapterLock } from "@/lib/types";

/**
 * 锁金句的纯函数守卫。这里只依赖浏览器可用的 stripHtml，
 * 不引入 node:crypto，方便客户端审阅台与单元测试共用。
 */

export interface LockViolation {
  lockId: string;
  quote: string;
  /** missing = 原句被删；changed = 原句附近还在，但字句/标点被改。 */
  reason: "missing" | "changed";
  /** 同一句在违约前正文中的第几次出现，0 基。 */
  occurrenceIndex: number;
  /** 所在自然段，0 基；-1 表示无法定位。 */
  paragraphIndex: number;
}

function textOf(html: string): string {
  return stripHtml(html ?? "")
    .replace(/\r\n?/g, "\n")
    .normalize("NFC");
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

function contextMatches(text: string, start: number, lock: Pick<ChapterLock, "quote" | "prefix" | "suffix">): boolean {
  const end = start + lock.quote.length;
  return (!lock.prefix || text.slice(Math.max(0, start - lock.prefix.length), start) === lock.prefix)
    && (!lock.suffix || text.slice(end, end + lock.suffix.length) === lock.suffix);
}

/**
 * 找到“被锁的那一处”，而不是任意一处相同文本。
 * 同句出现多次时必须由 prefix/suffix 消歧；消歧失败返回 undefined。
 */
export function locateLockedInstance(
  text: string,
  lock: Pick<ChapterLock, "quote" | "prefix" | "suffix" | "ambiguous" | "startOffset" | "endOffset">,
  requireContext = lock.ambiguous,
): { start: number; end: number } | undefined {
  const positions = occurrences(text, lock.quote);
  if (!positions.length) return undefined;
  if (positions.length === 1) {
    if (requireContext && !contextMatches(text, positions[0], lock)) return undefined;
    return { start: positions[0], end: positions[0] + lock.quote.length };
  }
  if (lock.startOffset >= 0 && text.slice(lock.startOffset, lock.endOffset) === lock.quote
    && contextMatches(text, lock.startOffset, lock)) {
    return { start: lock.startOffset, end: lock.endOffset };
  }
  const matched = positions.filter((start) => contextMatches(text, start, lock));
  if (matched.length !== 1) return undefined;
  return { start: matched[0], end: matched[0] + lock.quote.length };
}

function paragraphIndexAt(text: string, offset: number): number {
  const starts = [0];
  for (const match of text.matchAll(/\n+/g)) {
    const at = match.index ?? 0;
    starts.push(at + match[0].length);
  }
  let index = 0;
  for (const start of starts) {
    if (start > offset) break;
    index = starts.indexOf(start);
  }
  return index;
}

/** 只读展示位置：第几次出现 + 第几段；不修改锁。 */
export function lockPosition(
  text: string,
  lock: Pick<ChapterLock, "quote" | "prefix" | "suffix" | "ambiguous" | "startOffset" | "endOffset">,
): { occurrenceIndex: number; paragraphIndex: number } | undefined {
  const at = locateLockedInstance(text, lock, lock.ambiguous);
  if (!at) return undefined;
  const occurrenceIndex = Math.max(0, occurrences(text, lock.quote).indexOf(at.start));
  return { occurrenceIndex, paragraphIndex: paragraphIndexAt(text, at.start) };
}

function violation(before: string, lock: ChapterLock, reason: LockViolation["reason"]): LockViolation {
  const position = lockPosition(before, lock);
  return {
    lockId: lock.id,
    quote: lock.quote,
    reason,
    occurrenceIndex: position?.occurrenceIndex ?? 0,
    paragraphIndex: position?.paragraphIndex ?? -1,
  };
}

function classifyChange(after: string, lock: ChapterLock): LockViolation["reason"] {
  if (!lock.prefix || !lock.suffix) return "missing";
  const start = after.indexOf(lock.prefix);
  if (start < 0) return "missing";
  const contentStart = start + lock.prefix.length;
  const end = after.indexOf(lock.suffix, contentStart);
  if (end < 0) return "missing";
  const between = after.slice(contentStart, end);
  // 原句被删时 prefix 与 suffix 会相邻；被改写时中间通常仍留有一段等长文字。
  return between.length > 0 && Math.abs(between.length - lock.quote.length) <= 2 ? "changed" : "missing";
}

/** 锁定句在 before 中存在、但在 after 中消失，即违约。 */
export function findLockViolations(
  beforeHtml: string,
  afterHtml: string,
  locks: ChapterLock[],
): LockViolation[] {
  if (!locks.length) return [];
  const before = textOf(beforeHtml);
  const after = textOf(afterHtml);
  return locks.flatMap((lock) => {
    if (lock.status !== "active" || !lock.quote) return [];
    const beforePositions = occurrences(before, lock.quote);
    if (!beforePositions.length) return [];
    // 同句多处出现时，必须能定位到作者锁的那一处；定位失败说明锁已漂移，按跳过处理。
    if (!locateLockedInstance(before, lock, lock.ambiguous)) return [];
    if (!after.includes(lock.quote)) {
      return [violation(before, lock, classifyChange(after, lock))];
    }
    // 原章只有一处且创建时无歧义：候选里仍存在该文本，视为保留（位置移动不拦）。
    if (beforePositions.length === 1 && !lock.ambiguous) return [];
    // 原章有多处：候选里必须仍有“锚点匹配的那一处”，否则可能是另一处顶替。
    return locateLockedInstance(after, lock, lock.ambiguous)
      ? []
      : [violation(before, lock, classifyChange(after, lock))];
  });
}

/** 选区落在锁定句内部，或完整包住锁定句时，视为触碰。 */
export function selectionTouchesLock(
  selection: string,
  locks: ChapterLock[],
): ChapterLock | undefined {
  const text = selection.trim();
  if (!text) return undefined;
  return locks.find((lock) => {
    if (lock.status !== "active" || !lock.quote) return false;
    return text.includes(lock.quote) || lock.quote.includes(text);
  });
}

/** 按当前正文计算展示状态；不修改数据库。 */
export function resolveLockStatus(lock: ChapterLock, chapterHtml: string): ChapterLock["status"] {
  if (!lock.quote) return "stale";
  return locateLockedInstance(textOf(chapterHtml), lock, lock.ambiguous) ? "active" : "stale";
}

/** 给写手提示词用的锁定句清单；没有锁时返回空串。 */
export function lockPromptText(locks: ChapterLock[]): string {
  const active = locks.filter((lock) => lock.status === "active" && lock.quote.trim());
  if (!active.length) return "";
  return [
    "【锁定金句（必须逐字保留）】",
    ...active.map((lock, index) => `${index + 1}. ${lock.quote}`),
    "无论任务要求润色、去 AI 味、续写还是整章重写，以上句子必须原样出现在结果中；不得改写、拆分、合并或删除。若无法同时满足任务与锁定句，拒绝改写并说明原因。",
  ].join("\n");
}
