import { materialTask } from "./material-task"
import { z } from "zod"
import { agentTools, appendSchema, cardKinds, describeTool, itemSchema, materialWriteTool, outlineKinds, proseSchema, selectionSchema, toolInfo, writeSchema } from "./tools"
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
  quick: readOnly,
  research: readOnly, review: readOnly, draft: prose(false), revise: prose(true),
  materials: notes(cardKinds), plan: notes(outlineKinds),
}

const standard = { rounds: 24, calls: 60, requests: 48 }
const limits = {
  quick: { rounds: 1, calls: 0, requests: 1 },
  auto: standard, draft: standard, revise: standard, review: standard,
  research: { rounds: 16, calls: 40, requests: 16 },
  materials: { rounds: 20, calls: 50, requests: 20 },
  plan: { rounds: 20, calls: 50, requests: 20 },
}

function taskGrant(request: AgentRequest, mode: TaskMode): Grant | undefined {
  const base = mode === "auto" ? undefined : grants[mode]
  // Limit editor actions to their prose scope, even after a failed edit.
  // In particular, structural tools must not bypass append or selection.
  if (request.chapterOperation) return base
  const continuation = request.writingPreset === "continue" && (mode === "auto" || mode === "draft")
  const selection = request.selection?.trim() && request.context?.includeSelection && !request.context.outlineOnly &&
    request.writingPreset !== "continue" && !request.continuesCandidate && (mode === "auto" || mode === "revise")
  if (!continuation && !selection) return base
  const extra = { organizeNotes: true, reviseDependentNotes: true } as const
  const materials = mode === "auto" ? notes([...cardKinds, ...outlineKinds]) : undefined
  return {
    kinds: ["chapter", ...(materials?.kinds ?? [])],
    schemas: {
      ...materials?.schemas,
      edit_prose: mode === "auto" ? (continuation ? appendSchema : selectionSchema)
        : continuation ? appendSchema.omit(extra) : selectionSchema.omit(extra),
    },
  }
}

export function executionPolicy(request: AgentRequest) {
  const mode = request.taskMode ?? "auto"
  const grant = taskGrant(request, mode)
  const materials = materialTask(request)
  const restricted = request.retryFailed || request.context?.outlineOnly
  const tools = agentTools.flatMap(tool => {
    if (mode === "quick") return []
    const { name } = tool
    const role = toolInfo(name)?.role
    if (role === "lookup") return [tool]
    if (materials && role === "write") {
      return name === "write" ? [materialWriteTool] : []
    }
    if (restricted && name !== "write" && name !== "edit_prose") return []
    if (!restricted && request.chapterOperation && name !== request.chapterOperation) return []
    if (!grant || role === "helper") return [tool]
    const schema = grant.schemas[name]
    return schema ? [describeTool(name, schema)] : []
  })
  const names = new Set<string>(tools.map(tool => tool.name))
  return {
    mode, tools, materials, limits: limits[mode],
    historyShare: grant === readOnly ? 0.15 : 0.25,
    acceptsGoal(kind: EntityKind) {
      return materials ? kind !== "chapter" : !grant || grant.kinds.includes(kind)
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
