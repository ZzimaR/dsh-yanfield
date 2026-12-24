import { diffBlocks, splitBlocks } from "@/lib/diff/blocks";
import { isChapterOperation, type AgentChange, type AgentRun } from "@/lib/ai/agent/types";

export interface AgentReviewState { run: AgentRun; changeId: string; editorChapterId: string | null }
export interface ReviewTarget { changeId: string; chapterId: string | null; title: string; insertion?: AgentChange["chapterInsertion"] }
export function chapterReviewSections(change: AgentChange) {
  if (change.kind !== "chapter") return []
  if (change.chapterBatch) {
    return change.chapterBatch.entries.flatMap(entry => {
      const after = (change.state === "applied" ? entry.saved?.content : undefined) ?? entry.after.content
      return after === undefined || after === entry.before.content ? [] : [{
        chapterId: entry.before.id, title: entry.after.title ?? entry.before.title, before: entry.before.content, after,
      }]
    })
  }
  if (isChapterOperation(change)) return []
  const after = (change.state === "applied" ? change.saved?.content : undefined) ?? change.after.content
  return typeof after === "string" ? [{
    chapterId: change.appliedId ?? change.targetId, title: change.title, insertion: change.chapterInsertion,
    before: String(change.before?.content ?? ""), after,
  }] : []
}

/** Stable identity for one review candidate: `${run.id}:${change.id}`. */
export function reviewKey(runId: string, changeId: string): string {
  return `${runId}:${changeId}`;
}

/**
 * Pick the pending 正文 change that should open in the central editor without a click.
 *
 * Pure: no side effects. `seen` holds review keys already auto-opened or dismissed, so a
 * change never pops twice. Only a `ready` run can auto-open. When several chapter changes
 * are pending, prefer the one already targeting the open chapter, else the first one.
 */
export function autoReviewChange(
  run: AgentRun,
  seen: ReadonlySet<string>,
  currentChapterId?: string | null,
): AgentChange | null {
  if (run.status !== "ready") return null;
  const pending = run.changes.filter(
    change => change.kind === "chapter" && !isChapterOperation(change) && change.state === "pending" && !seen.has(reviewKey(run.id, change.id)),
  );
  if (!pending.length) return null;
  if (currentChapterId) {
    const current = pending.find(change => (change.appliedId || change.targetId) === currentChapterId);
    if (current) return current;
  }
  return pending[0];
}

/** Pending reviews end once committed/discarded; explicit history stays in its drawer. */
export function updateAgentReview(current: AgentReviewState | null, run: AgentRun): AgentReviewState | null {
  if (!current || current.run.id !== run.id || current.run.updatedAt > run.updatedAt) return current;
  const wasPending = current.run.changes.find(c => c.id === current.changeId)?.state === "pending";
  const change = run.changes.find(c => c.id === current.changeId);
  if (wasPending && change?.state !== "pending") return null;
  return { ...current, run };
}

type ReviewSource = { key: string; before: string; after: string }
export type ReviewChoices = Record<string, { before: string; after: string; decisions: Record<string, boolean> }>

// IDs identify the original paragraph, so two different rewrites can share them.
export function retainReviewChoices(choices: ReviewChoices, scopes: ReviewSource[], runId?: string): ReviewChoices {
  let next = choices
  for (const [key, source] of Object.entries(choices)) {
    if (runId && !key.startsWith(runId + ":")) continue
    const scope = scopes.find(section => section.key === key)
    if (scope && scope.before === source.before && scope.after === source.after) continue
    if (next === choices) next = { ...choices }
    delete next[key]
  }
  return next
}

/** Empty/new chapters are one review unit, while commits keep the original diff IDs. */
export function reviewUnits(before: string, after: string) {
  const diff = diffBlocks(before, after);
  if (!splitBlocks(before).some(block => block.text.trim()) && diff.items.length) {
    return [{ id: "new-content", type: "added" as const, anchorId: null,
      afterText: splitBlocks(after).map(block => block.text).join("\n\n"),
      ids: diff.items.map(item => item.id) }];
  }
  return diff.items.map(item => ({ ...item, ids: [item.id] }));
}

// Undefined means untouched. An empty selection must never turn into a whole-chapter commit.
export function selectedReviewBlocks(choices: ReviewChoices, key: string, before: string, after: string) {
  const source = choices[key]
  if (!source || source.before !== before || source.after !== after) return undefined
  if (!Object.keys(source.decisions).length) return undefined
  return reviewUnits(before, after).filter(unit => source.decisions[unit.id]).flatMap(unit => unit.ids)
}
