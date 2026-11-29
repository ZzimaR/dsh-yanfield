"use client";

export type ReviewTab = "audit" | "provenance" | "reader";

export interface ReviewWorkbenchDetail {
  novelId: string;
  tab: ReviewTab;
}

const OPEN_REVIEW_EVENT = "yanfield:open-review-workbench";
let pending: ReviewWorkbenchDetail | null = null;

export function openReviewWorkbench(detail: ReviewWorkbenchDetail): void {
  pending = detail;
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<ReviewWorkbenchDetail>(OPEN_REVIEW_EVENT, { detail }));
}

export function takePendingReviewWorkbench(): ReviewWorkbenchDetail | null {
  const detail = pending;
  pending = null;
  return detail;
}

export function listenReviewWorkbench(
  handler: (detail: ReviewWorkbenchDetail) => void,
): () => void {
  if (typeof window === "undefined") return () => undefined;
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<ReviewWorkbenchDetail>).detail;
    if (detail) handler(detail);
  };
  window.addEventListener(OPEN_REVIEW_EVENT, listener);
  return () => window.removeEventListener(OPEN_REVIEW_EVENT, listener);
}
