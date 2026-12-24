import { z } from "zod"
import { agentTools, appendSchema, cardKinds, describeTool, itemSchema, outlineKinds, proseSchema, selectionSchema, toolInfo, writeSchema } from "./tools"
import type { AgentRequest, EntityKind } from "./types"
import type { TaskMode } from "./mode"

// Use the same schemas for advertising and dispatch. Explicit modes grant only
// their own mutation, even when a provider emits a call outside the catalog.
function notes(kinds: readonly string[]) {
  const item = z.union(itemSchema.options.filter(option => kinds.includes(option.shape.kind.value)))
  return { kinds, schemas: { write: writeSchema.extend({ items: z.array(item).min(1).max(20) }) } }
}

function prose(existing: boolean) {
  const [patch, selection, append, rewrite] = proseSchema.options
  const extra = { organizeNotes: true, reviseDependentNotes: true } as const
  const variants = existing
    ? [patch.omit(extra), selection.omit(extra), rewrite.omit(extra).required({ id: true })] as const
    : [append.omit(extra), rewrite.omit({ ...extra, id: true })] as const
  return { kinds: ["chapter"], schemas: { edit_prose: z.discriminatedUnion("mode", variants) } }
}

interface Grant {
  kinds: readonly string[]
  schemas: Record<string, z.ZodType>
}

const readOnly = { kinds: [], schemas: {} }
const grants: Record<Exclude<TaskMode, "auto">, Grant> = {
  research: readOnly, review: readOnly, draft: prose(false), revise: prose(true),
  materials: notes(cardKinds), plan: notes(outlineKinds),
}

const standard = { rounds: 24, calls: 60, requests: 48 }
const limits = {
  auto: standard, draft: standard, revise: standard, review: standard,
  research: { rounds: 16, calls: 40, requests: 16 },
  materials: { rounds: 20, calls: 50, requests: 20 },
  plan: { rounds: 20, calls: 50, requests: 20 },
}

function taskGrant(request: AgentRequest, mode: TaskMode): Grant | undefined {
  const base = mode === "auto" ? undefined : grants[mode]
  // Explicit operations have their own target. Free-form revisions must stay
  // inside the selection even if the model switches tools after a failed edit.
  if (!request.selection?.trim() || !request.context?.includeSelection || request.context.outlineOnly || request.chapterOperation ||
      request.writingPreset === "continue" || request.continuesCandidate || (mode !== "auto" && mode !== "revise")) return base
  const materials = mode === "auto" ? notes([...cardKinds, ...outlineKinds]) : undefined
  return {
    kinds: ["chapter", ...(materials?.kinds ?? [])],
    schemas: {
      ...materials?.schemas,
      edit_prose: mode === "auto" ? selectionSchema : selectionSchema.omit({ organizeNotes: true, reviseDependentNotes: true }),
    },
  }
}

export function executionPolicy(request: AgentRequest) {
  const mode = request.taskMode ?? "auto"
  const grant = taskGrant(request, mode)
  const restricted = request.retryFailed || request.context?.outlineOnly
  const tools = agentTools.flatMap(tool => {
    const { name } = tool
    const role = toolInfo(name)?.role
    if (role === "lookup") return [tool]
    if (restricted && name !== "write" && name !== "edit_prose") return []
    if (!restricted && request.chapterOperation && name !== request.chapterOperation) return []
    // The editor preset already enforces this mode in proseEditor. Advertise
    // only that branch, without widening any task's permissions.
    if (name === "edit_prose" && request.writingPreset === "continue" && (mode === "auto" || mode === "draft")) {
      return [describeTool(name, mode === "draft" ? appendSchema.omit({ organizeNotes: true, reviseDependentNotes: true }) : appendSchema)]
    }
    if (!grant || role === "helper") return [tool]
    const schema = grant.schemas[name]
    return schema ? [describeTool(name, schema)] : []
  })
  const names = new Set<string>(tools.map(tool => tool.name))
  return {
    mode, tools, limits: limits[mode],
    historyShare: grant === readOnly ? 0.15 : 0.25,
    acceptsGoal(kind: EntityKind) {
      return !grant || grant.kinds.includes(kind)
    },
    allows(name: string, input: unknown) {
      if (!names.has(name)) return false
      const schema = grant?.schemas[name]
      if (!grant || !schema) return true
      // Malformed arguments belong to the normal per-item validation path.
      // Only reject a call here when the requested capability is out of scope.
      if (name === "write") {
        const batch = writeSchema.safeParse(input)
        return !batch.success || batch.data.items.every(item =>
          !item || typeof item !== "object" || !("kind" in item) || typeof item.kind !== "string" ||
          grant.kinds.includes(item.kind))
      }
      return schema.safeParse(input).success || !proseSchema.safeParse(input).success
    },
  }
}

export type ExecutionPolicy = ReturnType<typeof executionPolicy>
