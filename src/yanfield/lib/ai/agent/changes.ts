import { z } from "zod"
import { structured } from "./structured"
import { stripHtml, uid } from "@/lib/ui/cn"
import { materialResultSchema, MATERIAL_PROMPT, prepareMaterial, type ExistingMaterial, type MaterialSource } from "./materials"
import { propose, readEntity, validateLinks } from "./store"
import { sameFields } from "./schema"
import { checkNoteAddition, citationProblem, retainedEvidence } from "./material-facts"
import { cardKinds, itemSchema } from "./tools"
import type { AiMessage } from "@/lib/ai/provider"
import type { Complete } from "./complete"
import { messageTokens } from "./complete"
import type { AgentChange, AgentRequest, AgentRun, Fields } from "./types"
import type { Workspace } from "./workspace"

const normalize = (name: string) => name.normalize("NFKC").trim().toLowerCase()
const titleOf = (fields: Fields) => String(fields.name ?? fields.title ?? "")

export function stageFields(input: z.infer<typeof itemSchema>, run: AgentRun, workspace: Workspace, prior?: AgentRun, retire?: (ids: string[]) => void) {
  const { kind, id, fields } = input
  const key = `${kind}:${id}`
  workspace.permitted(kind, id)
  const draft = id ? workspace.candidate(kind, id) : undefined
  const fromPrior = draft && prior?.changes.includes(draft)
  const actualId = draft ? draft.targetId : id ?? null
  const isCard = kind === "character" || kind === "location" || kind === "world" || kind === "foreshadow"
  if (id && !workspace.observed.has(key) &&
      (kind !== "blueprint" || input.sourceChapterId !== id || draft || readEntity(kind, id, run.novelId))) {
    throw new Error("修改前请先读取目标对象")
  }
  if (draft?.op === "delete") throw new Error("这张资料已有待确认的删除；如需改为修改，请先丢弃删除候选")
  if (draft?.evidence?.some(evidence => evidence.candidate) && fromPrior) {
    throw new Error("这条资料依赖尚未确认的正文，请先审阅该正文")
  }
  if (id && "notes" in fields) checkNoteAddition(run.request, workspace.observed.get(key)?.notes, fields.notes)
  if (kind === "blueprint" && input.sourceChapterId) {
    const source = workspace.reviewedChapterBody(input.sourceChapterId)
    if (source === undefined) {
      throw new Error("请按 nextOffset 读完当前章正文，再生成章纲")
    }
    if (!stripHtml(source)) throw new Error("当前章节还没有可用于整理章纲的正文")
  }
  validateLinks(kind, fields, run.novelId, actualId)
  const cited = "evidence" in input ? input.evidence?.map(citation => {
    if (citation.basis && citation.basis !== "fact") throw new Error("仅保存有直接依据的事实，请移除推断或未知内容")
    const source = workspace.observed.get(`chapter:${citation.sourceId}`)
    if (!Object.hasOwn(fields, citation.field)) throw new Error("引文对应的字段不在本次改动中")
    if (!source || !workspace.readContains(citation.sourceId, citation.quote)) {
      throw new Error("引文未在已读范围内匹配。请先读取对应章节或候选，逐字复制引文并保留标点。")
    }
    // Reading a saved chapter by its ID can return the pending manuscript.
    // Bind new evidence to that proposal, while unchanged quotes can still
    // stand on their own if the author declines the prose change.
    const direct = workspace.candidate("chapter", citation.sourceId)
    const pending = direct ?? workspace.pendingProse(citation.sourceId)
    const text = pending?.after.content ?? source.content
    if (!stripHtml(String(text ?? "")).includes(citation.quote)) {
      throw new Error("引用来源已变化，请重新读取后再引用")
    }
    const candidate = direct ?? (stripHtml(String(source.content ?? "")).includes(citation.quote) ? undefined : pending)
    if (candidate && !run.changes.includes(candidate)) throw new Error("这条资料依赖尚未确认的正文，请先审阅该正文")
    return { ...citation, sourceId: candidate?.id ?? citation.sourceId, title: String(source.title ?? ""), candidate: Boolean(candidate) }
  }) : undefined
  const previous = draft ?? (actualId ? run.changes.find(c => c.kind === kind && c.targetId === actualId && c.state === "pending" && !c.op) : undefined)
  const retained = previous && retainedEvidence(previous, fields, cited ?? [])
  if (cited && !actualId) {
    for (const field of new Set(cited.map(e => e.field))) {
      const problem = citationProblem((fields as Fields)[field], cited.filter(e => e.field === field).map(e => e.quote))
      if (problem) throw new Error(problem)
    }
  }
  const name = titleOf(fields)
  if (isCard && name && (workspace.cards(kind).some(row => row.id !== actualId && normalize("name" in row ? row.name : row.title) === normalize(name)) ||
      run.changes.some(change => change !== draft && change.state === "pending" && change.kind === kind && change.targetId !== actualId && normalize(change.title) === normalize(name)))) {
    throw new Error("已存在同名资料，请先用 search 确认对象")
  }
  if (isCard && !id && run.changes.some(change => change.kind === kind && !change.targetId && change.state === "pending" && normalize(change.title) === normalize(name))) {
    const same = run.changes.find(change => change.kind === kind && !change.targetId && change.state === "pending" && normalize(change.title) === normalize(name))!
    if (sameFields(same.after, fields)) return same
    throw new Error("已有同名待审阅候选，请读取候选后使用其 ID 修改")
  }
  const inherited = fromPrior && draft ? { ...structuredClone(draft), id: uid("change"), state: "pending" as const, supersededBy: undefined } : undefined
  if (inherited) run.changes.push(inherited)
  try {
    const change = propose(run, kind, actualId, fields, undefined, draft?.title ?? (name || undefined), {
      chapterIndex: workspace.chapterIndex, explicitlyReferenced: Boolean(id && workspace.mentioned(kind, id)),
    }, false)
    if (id && !draft) change.before = workspace.observed.get(key) ?? null
    if (!change.title && actualId) change.title = workspace.outlineTitle(kind, actualId)
    if (name) change.title = name
    if (cited || change.evidence) {
      change.evidence = [...(retained ?? []), ...(cited ?? [])]
        .filter(item => !item.field || Object.hasOwn(change.after, item.field))
    }
    if (fromPrior && prior && draft) retire?.([draft.id])
    return change
  } catch (error) {
    if (inherited) run.changes = run.changes.filter(change => change.id !== inherited.id)
    throw error
  }
}

/** The evidence pass fills empty fields and keeps a verifiable link to the source text. */
export async function organizeNotes(run: AgentRun, workspace: Workspace, request: AgentRequest, complete: Complete,
  budget: number, changeIds: Set<string>, signal?: AbortSignal) {
  const sources: MaterialSource[] = run.changes.filter(change => changeIds.has(change.id) && change.state === "pending")
    .map(change => ({ id: change.id, title: change.title, text: stripHtml(String(change.after.content)), candidate: true }))
  const allowedKinds = cardKinds.filter(kind => {
    try { workspace.permitted(kind); return true } catch { return false }
  })
  if (!sources.length || !allowedKinds.length) throw new Error("没有可用于整理的正文或已启用的资料类型")
  const existing: ExistingMaterial[] = allowedKinds.flatMap(kind => workspace.cards(kind).map(row => ({
    kind, id: row.id, fields: { ...row },
  })))
  for (const change of run.changes) {
    const kind = allowedKinds.find(kind => kind === change.kind)
    if (!kind || change.state !== "pending") continue
    const row = existing.find(row => row.kind === kind && change.targetId && row.id === change.targetId)
    if (row) row.fields = { ...row.fields, ...change.after }
    else existing.push({ kind, id: null, fields: { ...change.before, ...change.after } })
  }
  const chapter = run.changes.find(change => changeIds.has(change.id) && change.syncOnApply)
  let chapterId = chapter?.targetId ?? chapter?.id
  if (chapterId) {
    try { workspace.permitted("blueprint", chapterId) } catch { chapterId = undefined }
  }
  const plan = chapterId && chapter?.targetId ? readEntity("blueprint", chapterId, run.novelId) : null
  const syncPlan = chapterId && !run.changes.some(item => item.kind === "blueprint" && item.targetId === chapterId)
  const input: AiMessage[] = [
    { role: "system", content: MATERIAL_PROMPT + (syncPlan
      ? '\n另在顶层给出 plotPoints:[{"text":"本章新增情节点","quote":"该情节点的逐字引文"}]，只列现有章纲未包含的内容，最多 8 项。' : "") },
    { role: "user", content: JSON.stringify({ authorRequest: request.message, sources, existing, allowedKinds, existingPlotPoints: syncPlan ? plan?.plotPoints : undefined }) },
  ]
  const parsed = await structured(materialResultSchema, async feedback => {
    signal?.throwIfAborted()
    const messages = feedback ? [...input, { role: "user" as const, content: feedback }] : input
    if (budget > 0 && messages.reduce((sum, message) => sum + messageTokens(message, request.locale), 0) > budget) {
      throw new Error("资料整理材料超过预算，本轮正文已保留，可引用单章继续整理")
    }
    let raw = ""
    for await (const chunk of complete(messages, { structured: true })) if (chunk.type === "delta") raw += chunk.text
    return raw
  }, "资料整理未返回有效结构，正文候选已保留")
  signal?.throwIfAborted()
  const changes: AgentChange[] = []
  let skipped = 0
  for (const item of parsed.cards) {
    try {
      workspace.permitted(item.kind)
      const prepared = prepareMaterial(item, sources, existing)
      if (!Object.keys(prepared.fields).length) continue
      if (prepared.kind === "foreshadow" && !prepared.targetId && chapter?.targetId) {
        prepared.fields.plantedChapterId = chapter.targetId
      }
      if (run.changes.some(change => change.kind === prepared.kind && change.state === "pending" &&
        (prepared.targetId ? change.targetId === prepared.targetId : change.title === prepared.title) && !changes.includes(change))) continue
      validateLinks(prepared.kind, prepared.fields, run.novelId, prepared.targetId)
      const change = propose(run, prepared.kind, prepared.targetId, prepared.fields, "依据正文整理，仅补充有依据的资料", prepared.title,
        { chapterIndex: workspace.chapterIndex, explicitlyReferenced: false }, false)
      change.evidence = [...(change.evidence ?? []), ...prepared.evidence]
      const row = existing.find(row => row.kind === prepared.kind && (prepared.targetId ? row.id === prepared.targetId : titleOf(row.fields) === prepared.title))
      if (row) row.fields = { ...row.fields, ...prepared.fields }
      else existing.push({ kind: prepared.kind, id: null, fields: prepared.fields })
      if (!changes.includes(change)) changes.push(change)
    } catch { skipped++ }
  }
  if (chapter && chapterId && syncPlan && parsed.plotPoints?.length) {
    const points = Array.isArray(plan?.plotPoints) ? plan.plotPoints : []
    const additions = parsed.plotPoints.filter(item => !points.includes(item.text) && sources[0].text.includes(item.quote))
    if (additions.length && points.length + additions.length <= 100) {
      // Retain the source snapshot if the author edited the outline during extraction.
      const next = propose(run, "blueprint", chapterId, {
        plotPoints: [...new Set([...points, ...additions.map(item => item.text)])],
      }, undefined, chapter.title, undefined, false)
      next.before = plan
      next.evidence = additions.map(({ quote }) => ({
        sourceId: chapter.id, title: chapter.title, candidate: true, field: "plotPoints", quote,
      }))
      changes.push(next)
    } else if (!additions.length && parsed.plotPoints.some(item => !points.includes(item.text))) skipped++
  }
  return { changes, skipped }
}
