/** Global lightweight entry for the spark inbox, usable from shell, editor, and command palette. */
export const OPEN_SPARK_EVENT = "yanfield:open-spark";

export interface OpenSparkDetail {
  novelId?: string | null;
  chapterId?: string | null;
}

let queued: OpenSparkDetail | undefined;
let ready = false;

export function openSparkInbox(detail: OpenSparkDetail = {}): void {
  if (typeof window === "undefined") return;
  if (!ready) { queued = detail; return }
  window.dispatchEvent(new CustomEvent<OpenSparkDetail>(OPEN_SPARK_EVENT, { detail }));
}

export function markSparkHostReady(): void { ready = true }
export function markSparkHostUnready(): void { ready = false }
export function takeQueuedSpark(): OpenSparkDetail | undefined {
  const next = queued;
  queued = undefined;
  return next;
}
