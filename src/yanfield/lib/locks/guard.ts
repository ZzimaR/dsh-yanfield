import { stripHtml } from "@/lib/ui/cn";
import type { ChapterLock } from "@/lib/types";

/**
 * 锁金句的纯函数守卫。这里只依赖浏览器可用的 stripHtml，
 * 不引入 node:crypto，方便客户端审阅台与单元测试共用。
 */

export interface LockViolation {
  lockId: string;
  quote: string;
  /** P0 只判断“锁定句是否仍逐字存在”；格式/位置不在此列。 */
  reason: "missing";
}

function textOf(html: string): string {
  return stripHtml(html ?? "")
    .replace(/\r\n?/g, "\n")
    .normalize("NFC");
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
    if (!before.includes(lock.quote) || after.includes(lock.quote)) return [];
    return [{ lockId: lock.id, quote: lock.quote, reason: "missing" as const }];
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
  return textOf(chapterHtml).includes(lock.quote) ? "active" : "stale";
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
