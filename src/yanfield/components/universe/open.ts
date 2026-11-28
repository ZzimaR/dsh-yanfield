"use client"

export type UniverseView = "universes" | "map" | "items" | "moodboards"

export interface UniverseWorkbenchDetail {
  novelId: string
  view: UniverseView
}

const OPEN_UNIVERSE_EVENT = "yanfield:open-universe-workbench"
let pending: UniverseWorkbenchDetail | null = null

export function openUniverseWorkbench(detail: UniverseWorkbenchDetail): void {
  pending = detail
  if (typeof window === "undefined") return
  window.dispatchEvent(new CustomEvent<UniverseWorkbenchDetail>(OPEN_UNIVERSE_EVENT, { detail }))
}

export function takePendingUniverseWorkbench(): UniverseWorkbenchDetail | null {
  const detail = pending
  pending = null
  return detail
}

export function listenUniverseWorkbench(handler: (detail: UniverseWorkbenchDetail) => void): () => void {
  if (typeof window === "undefined") return () => undefined
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<UniverseWorkbenchDetail>).detail
    if (detail) handler(detail)
  }
  window.addEventListener(OPEN_UNIVERSE_EVENT, listener)
  return () => window.removeEventListener(OPEN_UNIVERSE_EVENT, listener)
}
