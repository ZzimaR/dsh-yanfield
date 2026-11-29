import type { Translate } from "@/lib/i18n";
import type { ChapterLockView } from "@/lib/types";

export interface LockViolationDetail {
  lockId: string;
  reason?: string;
  occurrenceIndex?: number;
  paragraphIndex?: number;
}

function isViolation(value: unknown): value is LockViolationDetail {
  return Boolean(value && typeof value === "object" && typeof (value as { lockId?: unknown }).lockId === "string");
}

function quoteOf(value: string): string {
  return value.length > 42 ? `${value.slice(0, 42)}…` : value;
}

/**
 * 把 409 的结构化违约详情转成可读提示。
 * 本地锁列表过期、lockId 未命中时，仍用 occurrence/paragraph 降级，不渲染空白。
 */
export function describeLockViolations(details: unknown, locks: ChapterLockView[], tr: Translate): string | null {
  if (!details || typeof details !== "object") return null;
  const value = details as { code?: unknown; violations?: unknown };
  if (value.code !== "LOCK_VIOLATION" || !Array.isArray(value.violations) || !value.violations.length) return null;
  const messages = value.violations.filter(isViolation).map((violation) => {
    const lock = locks.find((item) => item.id === violation.lockId);
    if (lock) {
      const parts = [tr("锁定金句「{quote}」", { quote: quoteOf(lock.quote) })];
      if (lock.ambiguous) parts.push(tr("第 {count} 处", { count: lock.occurrenceIndex + 1 }));
      if (lock.paragraphIndex >= 0) parts.push(tr("第 {count} 段", { count: lock.paragraphIndex + 1 }));
      return parts.join(" · ");
    }
    const occurrence = Number.isInteger(violation.occurrenceIndex) ? violation.occurrenceIndex! + 1 : null;
    const paragraph = Number.isInteger(violation.paragraphIndex) && violation.paragraphIndex! >= 0 ? violation.paragraphIndex! + 1 : null;
    if (occurrence && paragraph) return tr("第 {paragraph} 段第 {occurrence} 处锁定金句", { paragraph, occurrence });
    if (occurrence) return tr("第 {count} 处锁定金句", { count: occurrence });
    if (paragraph) return tr("第 {count} 段锁定金句", { count: paragraph });
    return tr("锁定金句冲突");
  });
  return messages.length ? messages.join("；") : null;
}
