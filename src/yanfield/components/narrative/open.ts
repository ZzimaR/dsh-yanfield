"use client";

export type NarrativeView = "board" | "swimlane" | "pacing" | "scene" | "graph";

export interface NarrativeViewDetail {
  novelId: string;
  view: NarrativeView;
  chapterId?: string | null;
}

const OPEN_NARRATIVE_EVENT = "yanfield:open-narrative-view";

export function openNarrativeView(detail: NarrativeViewDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<NarrativeViewDetail>(OPEN_NARRATIVE_EVENT, { detail }));
}

export function listenNarrativeView(handler: (detail: NarrativeViewDetail) => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<NarrativeViewDetail>).detail;
    if (detail) handler(detail);
  };
  window.addEventListener(OPEN_NARRATIVE_EVENT, listener);
  return () => window.removeEventListener(OPEN_NARRATIVE_EVENT, listener);
}
