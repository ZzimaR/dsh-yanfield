import type { AgentRun } from "@/lib/ai/agent/types"
import type { AiAction } from "@/lib/types"

type IdMap = ReadonlyMap<string, string>

export function remapId(value: string, ids: IdMap): string {
  return ids.get(value) ?? value
}

const referenceFields = new Set([
  "id", "novelId", "volumeId", "chapterId", "firstId", "lastId", "parentId", "targetId", "plantedChapterId", "payoffChapterId",
  "sessionId", "messageId", "runId", "previousRunId", "retryRunId", "sourceId", "appliedId", "changeId", "anchorId", "supersededBy",
])
const referenceObjects = new Set([
  "requestContext", "snapshot", "fields", "mentions", "before", "after", "saved", "relations", "changes",
  "audit", "findings", "citations", "reading", "evidence", "references", "replySources", "steps", "targets", "payload", "archive",
  "plan", "failedItems", "review", "chapters", "chapterInsertion", "chapterSplit", "chapterDirectory", "chapterPair", "chapterBatch", "entries", "duplicateIn", "second", "existing", "orderBefore", "orderAfter",
])

// Follow the structured links used by proposals and chat actions. Manuscript, chat and note text
// can contain the same strings as IDs and must be preserved exactly.
function remapLinks(value: unknown, ids: IdMap): unknown {
  if (Array.isArray(value)) return value.map(item => remapLinks(item, ids))
  if (!value || typeof value !== "object") return value
  return Object.fromEntries(Object.entries(value).map(([key, field]) => {
    if (referenceFields.has(key) && typeof field === "string") return [key, remapId(field, ids)]
    if (referenceObjects.has(key)) return [key, remapLinks(field, ids)]
    return [key, field]
  }))
}

export function restoreAgentRun(value: AgentRun, ids: IdMap): AgentRun {
  const run = remapLinks(value, ids) as AgentRun
  for (const { chapterBatch, chapterDirectory } of run.changes) {
    if (chapterBatch) chapterBatch.titles = Object.fromEntries(Object.entries(chapterBatch.titles)
      .map(([id, title]) => [remapId(id, ids), title]))
    if (chapterDirectory?.kind === "delete") {
      const { impact, deletedData } = chapterDirectory
      if (impact) {
        chapterDirectory.impact = {
          blueprint: impact.blueprint && { ...impact.blueprint, id: remapId(impact.blueprint.id, ids) },
          versions: impact.versions.map(id => remapId(id, ids)),
          archives: impact.archives.map(id => remapId(id, ids)),
          sessions: impact.sessions.map(id => remapId(id, ids)),
          planted: impact.planted.map(id => remapId(id, ids)),
          payoff: impact.payoff.map(id => remapId(id, ids)),
        }
      }
      if (deletedData) {
        const restoreRow = (row: typeof deletedData.versions[number]) => ({ ...row, id: remapId(row.id, ids) })
        chapterDirectory.deletedData = {
          blueprint: deletedData.blueprint && restoreRow(deletedData.blueprint),
          versions: deletedData.versions.map(restoreRow),
        }
      }
    }
  }
  if (run.linkTitles && ids.size) {
    run.linkTitles = Object.fromEntries(Object.entries(run.linkTitles).map(([key, title]) => {
      const colon = key.indexOf(":") + 1
      return [key.slice(0, colon) + remapId(key.slice(colon), ids), title]
    }))
  }
  // A saved checkpoint has no live model request on the destination. Retain its candidates.
  if (run.status === "running") {
    delete run.ownerPid
    run.status = "aborted"
    run.steps = run.steps.map(step => step.status === "running" ? { ...step, status: "partial" } : step)
  }
  return run
}

export function restoreActions(actions: AiAction[], ids: IdMap): AiAction[] {
  return remapLinks(actions, ids) as AiAction[]
}

export function restoreRelations(relations: unknown[], ids: IdMap): unknown[] {
  return remapLinks(relations, ids) as unknown[]
}
