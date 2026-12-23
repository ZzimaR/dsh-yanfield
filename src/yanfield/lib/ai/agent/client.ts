"use client";
import { apiPatch, apiPost, notifyDataChanged } from "@/lib/client/api";
import type { EditorBridge } from "@/lib/editor/bridge";
import type { Chapter } from "@/lib/types";
import type { AgentRun } from "./types";
import { t } from "@/lib/i18n/core";

export const AGENT_UPDATED="yanfield:agent-updated";
export const AGENT_REVIEW_READY = "yanfield:agent-review-ready";
export const AGENT_COMMIT_CHANGED="yanfield:agent-commit-changed";
const committing = new Set<string>();
type ProseListener = (run: AgentRun, ids: Set<string>) => void
const listeners = new Set<ProseListener>()
export function onCommittedProse(listener: ProseListener) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
export function isAgentCommitting(id: string): boolean { return committing.has(id); }
export function broadcastRun(run: AgentRun): void {
  window.dispatchEvent(new CustomEvent(AGENT_UPDATED, { detail: run }));
  try {
    window.localStorage.setItem(AGENT_UPDATED, JSON.stringify({ id: run.id, stamp: Date.now() }));
  } catch {
    // The active page already received the update.
  }
}
export function agentUpdateId(event: StorageEvent): string | undefined {
  if (event.key !== AGENT_UPDATED || !event.newValue) return;
  try {
    const value = JSON.parse(event.newValue);
    return typeof value?.id === "string" ? value.id : undefined;
  } catch {
    return;
  }
}
export function requestAutoReview(run: AgentRun): void {
  window.dispatchEvent(new CustomEvent(AGENT_REVIEW_READY, { detail: run }));
}
export function openAgentReview(run:AgentRun,changeId:string):void {
  window.dispatchEvent(new CustomEvent("yanfield:agent-review",{detail:{run,changeId}}));
}
export async function updateCandidate(
  run: Pick<AgentRun, "id" | "novelId" | "updatedAt">,
  changeId: string,
  action: { op: "reject" } | { op: "restore-version"; index: number },
): Promise<AgentRun> {
  const saved = await apiPatch<AgentRun>("/api/ai/agent/" + run.id, {
    ...action, changeId, novelId: run.novelId, expectedUpdatedAt: run.updatedAt,
  })
  broadcastRun(saved)
  if (saved.changes.some(c => c.id === changeId && c.kind === "blueprint")) notifyDataChanged("blueprint-review")
  return saved
}

export async function commitAgent(run:Pick<AgentRun,"id"|"novelId"> & { updatedAt?: string },body:Record<string,unknown>,bridge:EditorBridge|null):Promise<AgentRun> {
  if (committing.has(run.id)) throw new Error(t("正在保存本轮改动"));
  committing.add(run.id);
  window.dispatchEvent(new CustomEvent(AGENT_COMMIT_CHANGED,{detail:run.id}));
  // Stop editor input before flushing so no keystroke can be overwritten by a concurrent commit.
  try {
    bridge?.setReadOnly?.(true);
    await bridge?.flush?.();
    const saved=await apiPost<AgentRun>(`/api/ai/agent/${run.id}/apply`,{...body,novelId:run.novelId,expectedUpdatedAt:run.updatedAt});
    broadcastRun(saved);notifyDataChanged("agent");
    const current=bridge?.getChapterId?.();
    const changed = saved.changes.find(c => c.kind === "chapter" && (c.state === "applied" || c.state === "reverted") &&
      (c.appliedId === current || c.chapterPair?.second.id === current || c.chapterBatch?.entries.some(entry => entry.before.id === current)));
    if(changed && !(changed.state==="reverted"&&!changed.before)) {
      // Undo returns the old snapshot; fetch it because IDs/wordCount remain server-owned.
      const {apiGet}=await import("@/lib/client/api");
      const chapter=await apiGet<Chapter>(`/api/chapters/${current}`).catch(()=>undefined);
      if(chapter) bridge?.syncSaved?.(chapter);
    }
    if (Array.isArray(body.selections)) {
      const ids = new Set<string>(body.selections.map(item => item.id))
      for (const listener of listeners) listener(saved, ids)
    }
    return saved;
  } finally {
    committing.delete(run.id);
    window.dispatchEvent(new CustomEvent(AGENT_COMMIT_CHANGED,{detail:run.id}));
    bridge?.setReadOnly?.(false);
  }
}
