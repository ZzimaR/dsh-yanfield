import type { ChapterLock } from "@/lib/types";
import { locateLockedInstance } from "./guard";

export interface LockMask {
  text: string;
  slots: Array<{ token: string; quote: string }>;
}

/**
 * 生成前的纯文本占位符遮罩。只用于整章重写；选区/追加/补丁由更窄的
 * 拦截规则处理。模型即使不听话，落盘层仍会再做一次终审。
 */
export function maskLockedText(text: string, locks: ChapterLock[]): LockMask {
  const active = locks.filter((lock) => lock.status === "active" && lock.quote);
  const spans = active.flatMap((lock) => {
    const at = locateLockedInstance(text, lock, lock.ambiguous);
    return at ? [{ ...at, quote: lock.quote }] : [];
  }).sort((a, b) => b.start - a.start);
  if (!spans.length) return { text, slots: [] };

  const slots: LockMask["slots"] = [];
  let output = text;
  let lastStart = Number.POSITIVE_INFINITY;
  for (const span of spans) {
    if (span.end > lastStart) continue;
    let token = `[[YF_LOCK_${slots.length + 1}]]`;
    while (text.includes(token) || output.includes(token)) token += "_";
    output = output.slice(0, span.start) + token + output.slice(span.end);
    slots.push({ token, quote: span.quote });
    lastStart = span.start;
  }
  return { text: output, slots: slots.reverse() };
}

export function restoreLockedText(text: string, mask: LockMask): string {
  let output = text;
  for (const slot of mask.slots) output = output.replaceAll(slot.token, slot.quote);
  return output;
}

export function hasResidualLockToken(text: string): boolean {
  return /\[\[YF_LOCK_\d+\]\]/.test(text);
}
