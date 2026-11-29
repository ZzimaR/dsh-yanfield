"use client";

export type SandboxTab = "sandbox" | "roundtable" | "arena";

export interface SandboxWorkbenchDetail {
  novelId: string;
  tab: SandboxTab;
}

const OPEN_SANDBOX_EVENT = "yanfield:open-sandbox-workbench";
let pending: SandboxWorkbenchDetail | null = null;

export function openSandboxWorkbench(detail: SandboxWorkbenchDetail): void {
  pending = detail;
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<SandboxWorkbenchDetail>(OPEN_SANDBOX_EVENT, { detail }));
}

export function takePendingSandboxWorkbench(): SandboxWorkbenchDetail | null {
  const detail = pending;
  pending = null;
  return detail;
}

export function listenSandboxWorkbench(
  handler: (detail: SandboxWorkbenchDetail) => void,
): () => void {
  if (typeof window === "undefined") return () => undefined;
  const listener = (event: Event) => {
    const detail = (event as CustomEvent<SandboxWorkbenchDetail>).detail;
    if (detail) handler(detail);
  };
  window.addEventListener(OPEN_SANDBOX_EVENT, listener);
  return () => window.removeEventListener(OPEN_SANDBOX_EVENT, listener);
}
