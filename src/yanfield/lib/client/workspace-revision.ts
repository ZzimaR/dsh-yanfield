"use client";

import { useEffect, useSyncExternalStore } from "react";
import type { SystemInfo } from "@/lib/types";
import { apiUrl, BACKUP_RESTORED_EVENT, useApi } from "./api";

let currentRevision = "";
const listeners = new Set<() => void>();

export function setWorkspaceRevision(revision: string | undefined): void {
  const next = typeof revision === "string" ? revision : "";
  if (next === currentRevision) return;
  currentRevision = next;
  for (const listener of listeners) listener();
}

export function getWorkspaceRevision(): string {
  return currentRevision;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useWorkspaceRevision(): string {
  return useSyncExternalStore(subscribe, getWorkspaceRevision, () => "");
}

export function assetUrl(id: string, revision: string): string {
  const base = apiUrl(`/api/assets/${encodeURIComponent(id)}`);
  return revision ? `${base}?v=${encodeURIComponent(revision)}` : base;
}

/** Keep asset URLs and all open panels aligned with the active database. */
export function WorkspaceRevisionSync(): null {
  const system = useApi<Pick<SystemInfo, "workspaceRevision">>("/api/system");
  useEffect(() => {
    setWorkspaceRevision(system.data?.workspaceRevision);
  }, [system.data?.workspaceRevision]);

  useEffect(() => {
    const refresh = () => { void system.refresh(); };
    const onStorage = (event: StorageEvent) => {
      if (event.key === BACKUP_RESTORED_EVENT) refresh();
    };
    window.addEventListener(BACKUP_RESTORED_EVENT, refresh);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(BACKUP_RESTORED_EVENT, refresh);
      window.removeEventListener("storage", onStorage);
    };
  }, [system.refresh]);

  return null;
}
