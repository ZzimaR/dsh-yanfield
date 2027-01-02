import { ZodError, type z } from "zod"
import { ApiError } from "@/lib/api-error"
import { isInvalidToolInputError, isOutputLimitError, type AiMessage, type NativeToolCall } from "@/lib/ai/provider"
import { stripHtml, uid } from "@/lib/ui/cn"
import type { AiStreamEvent } from "@/lib/types"
import { messageTokens, TaskBudgetError, type Complete } from "./complete"
import { matchesChange, sameItem, taskMemory, verifyPlan } from "./task"
import type { FailedItem } from "./types"
import { stageFields } from "./changes"
import { stateExceptions } from "./material-facts"
import { ProseEditError } from "./prose-edit"
import { proposalReceipt } from "./receipt"
import { createReceiptContext, receiptEvidence } from "./receipt-context"
import { CHAPTER_RECEIPT_LIMIT, fitsReceipt, TOOL_RECEIPT_LIMIT } from "./read-page"
import { proposeDelete } from "./store"
import { stageChapterSplit } from "./chapter-split"
import { stageChapterDirectoryAction } from "./chapter-directory"
import { stageChapterPair } from "./chapter-pair"
import { stageChapterBatch, suggestChapterTailRepair } from "./chapter-batch"
import { streamThoughts } from "./thoughts"
import { shiftTime } from "./clock"
import { cardKinds, outlineKinds, toolInfo, clockSchema, quotesSchema, deleteChapterSchema, deleteSchema, itemSchema, mergeChaptersSchema, moveChapterBlocksSchema, moveChapterSchema, organizeChaptersSchema, proseSchema, readSchema, renameChapterSchema, searchSchema, splitChapterSchema, writeSchema } from "./tools"
import { ENTITY_LABEL, isChapterOperation, type AgentChange, type AgentRequest, type AgentRun, type AgentStep, type Fields } from "./types"
import type { Workspace } from "./workspace"
import type { ExecutionPolicy } from "./policy"

const receiptLimit = TOOL_RECEIPT_LIMIT + 3000
const writableKinds = new Set<string>([...cardKinds, ...outlineKinds])
const REPLY_LANGUAGE_RULE =
  "Reply in the language of the author's instruction in current.request. Follow any explicit reply language in that full request. authorRequest is a reminder excerpt. Quoted titles, names, reference material, and tool results do not change the reply language. Preserve names as written."
const CHANGE_REPLY_RULE =
  "For an operation recap, use up to three short bullets by default. Lead with what is ready for review, then name any blocked item and its verified reason. Candidates are unsaved. Leave tool names, schema keys, diagnostic flags, IDs, intermediate retries and detailed diffs in the execution record. Use plain terms in the reply language. Expand when the author asks for analysis or detail."

// Repeat the author's own words next to the reply so the model judges the language itself;
// a long tool exchange in another language otherwise pulls the final reply away from it.
function replyLanguage(request: string) {
  const authorRequest = request.length <= 400 ? request : request.slice(0, 200) + "\n…\n" + request.slice(-200)
  const instruction = request.replace(/「[^」]*」|『[^』]*』|《[^》]*》|“[^”]*”|"[^"]*"|`[^`]*`/g, " ")
  const englishWords = instruction.match(/\b(?:the|this|that|it|with|from|what|please|could|would|should|write|read|summarize|explain|describe|shorten|draft|chapter)\b/gi)
  const english = !/\p{Script=Han}/u.test(instruction) && (englishWords?.length ?? 0) >= 2
  const rule = english ? "Reply in English. An explicit reply language in current.request takes precedence. Preserve names as written." : REPLY_LANGUAGE_RULE
  return { rule, authorRequest }
}

function target(change: AgentChange) {
  return { kind: change.kind, id: change.targetId ?? change.id, title: change.title, changeId: change.id }
}

export function toolError(error: unknown) {
  if (error instanceof ZodError) {
    return { code: "INVALID_ARGUMENTS", message: "参数不合法，请按工具定义修正。",
      fields: error.issues.slice(0, 4).map(issue => ({ path: issue.path.join("."), message: issue.message })) }
  }
  if (error instanceof ProseEditError) return { code: error.code, message: error.message }
  if (error instanceof SyntaxError) return { code: "INVALID_JSON", message: "工具参数必须是合法的 JSON 对象。" }
  if (error instanceof ApiError) return { code: error.status === 409 ? "CONFLICT" : "INVALID_TARGET", message: error.message }
  return { code: "TOOL_FAILED", message: error instanceof Error ? error.message : "工具执行失败" }
}

type Operation = ReturnType<typeof toolError>
type Failure = {
  tool: string
  title: string
  error: Operation
  attempts?: number
  creation?: { kind: string; retryId: string; name?: string }
}
const MAX_ITEM_ATTEMPTS = 3
type Edit = (input: ReturnType<typeof proseSchema.parse>) => AsyncGenerator<AiStreamEvent, Fields>

export async function* runTools(input: {
  run: AgentRun; request: AgentRequest; prior?: AgentRun; workspace: Workspace; complete: Complete;
  syncAfterWriting?: boolean
  messages: AiMessage[]; budget: number; checkpoint: () => void; edit: Edit; organize: (id: string) => AsyncGenerator<AiStreamEvent, Fields>;
  signal?: AbortSignal
  toolTokens: number
  retire?: (ids: string[]) => void
  policy: ExecutionPolicy
  emptyCardKinds?: readonly string[]
}): AsyncGenerator<AiStreamEvent> {
  const { run, request, prior, workspace, complete, messages, budget, checkpoint, edit, organize, signal, toolTokens, policy, retire } = input
  const initial = messages.length
  const replyInstruction = replyLanguage(request.message)
  const failures = new Map<string, Failure>()
  const unavailableArchives = new Map<string, Fields>()
  const tailRecovery = new Map<string, string>()
  const completedDrafts = new Map<string, Fields>()
  const draftReads = new Set<string>()
  const retryOnly = request.retryFailed
  const rememberFailure = (item: FailedItem) => {
    if (!item.targetId && !item.title.trim()) return
    const original = prior?.changes.find(c => c.id === item.targetId)
    if (run.changes.some(c => c.id === item.targetId || matchesChange(item, c) ||
        (original && c.kind === original.kind && c.targetId === original.targetId && (c.targetId || c.title === original.title)) ||
        c.chapterBatch?.entries.some(entry => entry.before.id === item.targetId))) return
    if (run.failedItems?.some(old => sameItem(item, old))) return
    const observed = workspace.observed.get(`${item.kind}:${item.targetId}`)
    if (typeof observed?.updatedAt === "string") item.updatedAt = observed.updatedAt
    run.failedItems ??= []
    run.failedItems.push(item)
  }
  const permitted = (item: FailedItem) => !retryOnly || Boolean(run.failedItems?.some(old => sameItem(item, old)))
  const resolved = (item: FailedItem, staged?: AgentChange) => {
    if (run.failedItems) run.failedItems = run.failedItems.filter(old => !sameItem(item, old) && !(staged && matchesChange(old, staged)))
  }
  let pageLimit = Number.POSITIVE_INFINITY
  let callsMade = run.metrics?.toolCalls ?? 0
  let outputRetry = false
  let redundantRounds = 0
  let lastReadBatch = ""
  const receipts = createReceiptContext()
  let repeatedReads = 0
  const failedLookups = new Set<string>()
  // Only enforce unambiguous requests for full chapters starting at the beginning.
  const chinese = /^(?:请|帮我|请帮我)?(?:通读|阅读|逐章检查|检查|审阅|审查)(?:前|全部|所有)\s*(\d{1,4})\s*章(?:节)?(?=$|[，。、：\s])/
  const english = /^(?:please\s+)?(?:read|review|check)\s+(?:the\s+)?(?:first|all)\s+(\d{1,4})\s+chapters\b/i
  const required = Number((chinese.exec(request.message) ?? english.exec(request.message))?.[1] ?? 0)
  const finishedReads = new Set<string>()
  if (run.chapterId && workspace.chapterPages.has(run.chapterId) && workspace.reviewedChapterBody(run.chapterId) !== undefined) {
    finishedReads.add(run.chapterId)
  }
  const unread = () => required - workspace.chapters.slice(0, required).filter(({ chapter }) => finishedReads.has(chapter.id)).length

  const failure = (key: string, tool: string, title: string, error: Operation, newKind?: string, name?: string) => {
    const previous = failures.get(key)
    const attempts = (previous?.attempts ?? 0) + 1
    const retryable = error.code !== "CONFLICT" && attempts < MAX_ITEM_ATTEMPTS
    const creation = newKind ? { kind: newKind, retryId: previous?.creation?.retryId ?? uid("retry"), name } : undefined
    failures.set(key, { tool, title, error, attempts, creation })
    return { ok: false as const, error, retryable, retryId: retryable ? creation?.retryId : undefined }
  }
  // A refused retry should report the original cause, never count as new work.
  function blockedRetry(key: string, step?: AgentStep) {
    const previous = failures.get(key)
    if (!previous || (previous.attempts ?? 0) < MAX_ITEM_ATTEMPTS) return
    if (step) {
      step.status = "error"
      step.detail = previous.error.message
    }
    return { ok: false as const, error: previous.error, retryable: false, exhausted: true }
  }
  const recovered = (key: string) => failures.delete(key)
  const titleOf = (item: unknown) => {
    if (!item || typeof item !== "object") return ""
    const { fields } = item as Fields
    const value = fields && typeof fields === "object" ? fields as Fields : {}
    return String(value.name ?? value.title ?? "")
  }

  async function* execute(call: NativeToolCall, step: AgentStep): AsyncGenerator<AiStreamEvent, Fields> {
    let key = `${call.name}:arguments`
    let title = ""
    let proseItem: FailedItem | undefined
    let archiveId: string | undefined
    let patch: Extract<z.infer<typeof proseSchema>, { mode: "patch" }> | undefined
    try {
      const raw: unknown = JSON.parse(call.input)
      if (!policy.allows(call.name, raw)) {
        step.status = "error"
        step.detail = request.chapterOperation ? "本轮只能使用所选章节操作" : "当前任务模式不允许此操作"
        const error = { code: "TOOL_NOT_ALLOWED", message: step.detail }
        if (!run.changes.length) failures.set("chapter-tool", { tool: call.name, title, error })
        return { ok: false, error, availableTools: policy.tools.map(tool => tool.name) }
      }
      if (call.name === "calculate_time") {
        const { times, minutes } = clockSchema.parse(raw)
        return { ok: true, times: times.map(t => shiftTime(t, minutes)) }
      }
      if (call.name === "verify_quotes") {
        const matches = workspace.verifyQuotes(quotesSchema.parse(raw).quotes)
        const verified = matches.filter(match => match.chapters.length).length
        if (verified < matches.length) {
          step.status = verified ? "partial" : "error"
          step.detail = "有引文未在已读正文中精确匹配"
        }
        return { ok: verified === matches.length, matches }
      }
      if (call.name === "search") {
        const args = searchSchema.parse(raw)
        const result = workspace.search(args)
        // A row limit alone cannot bound a directory with long titles or previews.
        // Keep the total and resume at the first row not returned.
        const rows = "items" in result ? result.items : "hits" in result ? result.hits : result.volumes
        while (rows.length > 1 && !fitsReceipt({ ok: true, ...result }, receiptLimit, pageLimit)) {
          rows.length = Math.ceil(rows.length / 2)
          result.nextOffset = args.offset + rows.length
        }
        if ("hits" in result && result.hits) {
          if (result.match === "content" || result.match === "chapters") {
            const ids = new Set(result.hits.map(hit => hit.id))
            step.targets = workspace.chapters.filter(({ chapter }) => ids.has(chapter.id)).slice(0, 6)
              .map(({ chapter }) => ({ kind: "chapter", id: chapter.id, title: chapter.title }))
          }
        } else if ("items" in result && result.items) {
          step.targets = result.items.slice(0, 6).map(({ kind, id, title }) => ({ kind, id, title }))
          step.detail = args.query ? "{kind} · 搜索「{query}」 · {count} 项目录结果" : "{kind} · {count} 项目录结果"
          step.detailValues = { kind: args.kind ? ENTITY_LABEL[args.kind] : "全部", query: args.query ?? "", count: result.total }
        } else step.detail = "已查看作品信息与资料目录，尚未读取各卡片正文。"
        return { ok: true, ...result }
      }
      if (call.name === "read") {
        const args = readSchema.parse(raw)
        if (args.kind === "archive") {
          archiveId = args.id
          step.label = "读取故事档案"
          const previousError = unavailableArchives.get(archiveId)
          if (previousError) {
            step.status = "error"
            step.detail = "已跳过重复的档案查询失败"
            return { ...previousError, reused: true }
          }
        }
        // Leave room for the receipt so a small context can continue at nextOffset.
        // Invalid archive references can be corrected by choosing a valid directory entry.
        if (args.kind !== "archive") key = `read:${args.kind}:${args.id}`
        const result = workspace.readPage(args, pageLimit)
        if (args.kind === "chapter" && workspace.reviewedChapterBody(args.id) !== undefined) finishedReads.add(args.id)
        // A later read of a different chapter cannot recover this one.
        failedLookups.delete("read:arguments")
        if (result.missing && !result.canWrite && !result.chapterId) failedLookups.add(key)
        else failedLookups.delete(key)
        const draft = run.changes.find(change => change.id === args.id && completedDrafts.has(change.id))
        const signature = JSON.stringify(args)
        const repeatedDraftRead = Boolean(draft && draftReads.has(signature));
        if (draft) draftReads.add(signature)
        const kind = args.kind === "archive" ? "chapter" : args.kind
        if (result.missing) {
          step.detail = args.kind === "archive" ? "该章尚无故事档案" : "未找到此资料"
          if (args.kind === "archive") step.targets = [{ kind, id: String(result.chapterId), title: String(result.title) }]
        } else {
          if (args.kind !== "archive" || result.chapterId) {
            step.targets = [{ kind, id: String(result.chapterId ?? args.id), title: String(result.title ?? result.name ?? ENTITY_LABEL[kind]) }]
          }
          if (result.manuscriptOmitted) {
            step.detail = result.empty ? "已核对目标为空章" : "已核对章节信息，未返回正文"
          } else if ("contentOffset" in result && String(result.content).length > 0) {
            const start = Number(result.contentOffset)
            const total = Number(result.contentTotal)
            step.detail = result.truncated
              ? Number(result.nextOffset) < start
                ? "已读取第 {start}–{end} 字符，共 {total} 字符，前面还有未读内容"
                : "已读取第 {start}–{end} 字符，共 {total} 字符，后续尚未读取"
              : "已读取第 {start}–{end} 字符，共 {total} 字符"
            step.detailValues = { start: start + 1, end: Number(result.contentEnd), total }
            if (args.kind === "chapter" && (!args.field || args.field === "content") && stripHtml(String(result.content))) step.manuscriptChars = Number(result.contentEnd) - start
          } else if (args.kind === "chapter" && result.contentTotal === 0) {
            step.detail = "已核对目标为空章"
          } else if (Array.isArray(result.fields) && !("contentOffset" in result)) {
            step.detail = "仅返回资料字段目录"
          } else if (args.kind === "archive" && !("contentOffset" in result)) {
            step.detail = result.chapterId ? "已读取该章故事档案" : "已读取故事档案"
          }
        }
        if (args.kind === "chapter" && args.id === run.chapterId && result.contentOffset === 0 &&
            !request.selection && !request.chapterOperation && (policy.mode === "auto" || policy.mode === "draft")) {
          const background = workspace.background()
          if (background.length && fitsReceipt({ ...result, background }, CHAPTER_RECEIPT_LIMIT, pageLimit)) {
            result.background = background
          }
        }
        if (policy.materials && args.kind === "chapter" && step.manuscriptChars && step.manuscriptChars > 1200) {
          const exceptions = stateExceptions(stripHtml(String(result.content)))
          if (exceptions.length && fitsReceipt({ ...result, exceptions }, CHAPTER_RECEIPT_LIMIT, pageLimit)) {
            result.exceptions = exceptions
          }
        }
        return repeatedDraftRead ? { ...result, repeatedDraftRead: true } : result
      }
      if (call.name === "write") {
        const args = writeSchema.parse(raw)
        recovered(key)
        const items = args.items.map((value, index) => {
          const rawItem = (value && typeof value === "object" ? value : {}) as Fields
          const { kind } = rawItem
          // New cards have no saved ID. A receipt can identify the same
          // creation across title edits, but never authorize a saved edit.
          const retry = typeof rawItem.id === "string" ? [...failures.values()].find(f =>
            f.creation?.retryId === rawItem.id && f.creation?.kind === kind) : undefined
          const id = retry ? undefined : rawItem.id
          const itemTitle = retry ? retry.title : titleOf(value)
          const nameKey = kind === "character" || kind === "location" ? "name" : "title"
          const fields = rawItem.fields && typeof rawItem.fields === "object" && !Array.isArray(rawItem.fields)
            ? rawItem.fields as Fields : undefined
          const name = fields && Object.hasOwn(fields, nameKey) ? fields[nameKey] : retry?.creation?.name
          const targetId = id ?? (kind === "blueprint" ? run.chapterId : kind === "outline" ? run.novelId : undefined)
          const identity = (String(targetId ?? "").trim() || itemTitle).normalize("NFKC").trim().toLowerCase()
          const knownKind = typeof kind === "string" && writableKinds.has(kind)
          const itemKey = `write:${knownKind ? kind : ""}:${identity || index + 1}`
          const targetItem = { kind: kind as FailedItem["kind"], targetId: typeof targetId === "string" ? targetId : undefined, title: itemTitle }
          let sourceChapterId: string | undefined
          try {
            if (!permitted(targetItem)) return { index: index + 1, kind, title: itemTitle, ok: false as const, error: toolError(new Error("只允许重试尚未完成的目标")), retryable: false }
            const blocked = blockedRetry(itemKey)
            if (blocked) return { index: index + 1, kind, title: itemTitle, ...blocked }
            // A read of the book outline already established its only owner.
            // Keep explicit IDs and all other validation (including stale reads).
            const bookOutline = policy.materials?.requested.includes("outline") && kind === "outline" &&
              rawItem.id === undefined && workspace.observed.has(`outline:${run.novelId}`)
            // Keep the original failure identity across renames. Restore only the
            // missing label on an exact local retry, before all normal validation.
            const restore = retry && fields && !Object.hasOwn(fields, nameKey) && name
            const item = itemSchema.parse(retry ? { ...rawItem, id: undefined,
              fields: restore ? { ...fields, [nameKey]: restore } : rawItem.fields }
              : bookOutline ? { ...rawItem, id: run.novelId } : value)
            if (item.kind === "blueprint") sourceChapterId = item.sourceChapterId
            const change = stageFields(item, run, workspace, prior, retire)
            step.targets ??= []
            if (!step.targets.some(entry => entry.changeId === change.id)) step.targets.push(target(change))
            recovered(itemKey)
            // An invalid kind has no typed target. Only clear that argument
            // error after a successful write with the same ID or title.
            if (identity) recovered("write::" + identity)
            resolved(targetItem)
            // A source chapter ID is not a card ID. If the model corrected
            // that mistake, retire only the failed creation it just replaced.
            // Never reinterpret the original write or relax edit validation.
            if (!retryOnly && !item.id && !change.targetId && run.chapterId && itemTitle &&
                input.emptyCardKinds?.includes(item.kind)) {
              const key = `write:${item.kind}:${run.chapterId.normalize("NFKC").trim().toLowerCase()}`
              const failed = failures.get(key)
              if (failed?.title === itemTitle && run.failedItems?.some(old =>
                old.kind === item.kind && old.targetId === run.chapterId && old.title === itemTitle)) {
                recovered(key)
                resolved({ ...targetItem, targetId: run.chapterId })
              }
            }
            const { changeId, changedFields, possiblyRemoved } = proposalReceipt(change)
            return { index: index + 1, kind: item.kind, title: change.title, ok: true as const, changeId, changedFields, evidence: receiptEvidence(change.evidence),
              ...(possiblyRemoved.length ? { possiblyRemoved: possiblyRemoved.slice(0, 3) } : {}) }
          } catch (error) {
            const issue = toolError(error)
            if (knownKind && permitted(targetItem)) rememberFailure(targetItem)
            if (sourceChapterId && issue.message === "请按 nextOffset 读完当前章正文，再生成章纲") {
              failures.set(itemKey, { tool: call.name, title: itemTitle, error: issue })
              return { index: index + 1, kind, title: itemTitle, ok: false as const, error: issue, retryable: true,
                nextRead: { kind: "chapter", id: sourceChapterId, offset: workspace.chapterPages.get(sourceChapterId) ?? 0 } }
            }
            return { index: index + 1, kind, title: itemTitle,
              ...failure(itemKey, call.name, itemTitle, issue,
                !retryOnly && knownKind && id === undefined && itemTitle && cardKinds.some(card => card === kind) ? kind : undefined,
                typeof name === "string" ? name : undefined) }
          }
        })
        const failed = items.filter(item => !item.ok)
        const accepted = items.length - failed.length
        if (failed.length) {
          step.status = accepted ? "partial" : "error"
          step.detail = "{accepted} 项候选已准备，{failed} 项未完成"
          step.detailValues = { accepted, failed: failed.length }
          step.issues = failed.map(item => ({ title: item.title, message: item.error.message, fields: item.error.fields }))
        } else step.detail = "候选已准备，等待确认"
        const exhausted = failed.length === items.length && failed.every(item => "exhausted" in item && item.exhausted)
        return { ok: !failed.length, accepted, items, exhausted: exhausted || undefined,
          hint: failed.length ? "Retry only retryable items. For new cards use retryId as id and resend all corrected fields including name or title." : undefined }
      }
      if (call.name === "delete") {
        const args = deleteSchema.parse(raw)
        key = `delete:${args.kind}:${args.id}`
        workspace.permitted(args.kind, args.id)
        const row = workspace.observed.get(`${args.kind}:${args.id}`)
        if (!row || workspace.candidate(args.kind, args.id)) throw new Error("删除前请先读取目标对象")
        title = String(row.title ?? row.name ?? "")
        const change = proposeDelete(run, args.kind, args.id,
          { chapterIndex: workspace.chapterIndex, explicitlyReferenced: workspace.mentioned(args.kind, args.id) })
        step.targets = [target(change)]
        step.detail = "候选已准备，等待确认"
        recovered(key)
        recovered("delete:arguments")
        return { ok: true, changeId: change.id, title: change.title, state: "pending" }
      }
      if (call.name === "split_chapter") {
        const args = splitChapterSchema.parse(raw)
        key = `split_chapter:${args.id}`
        const blocked = blockedRetry(key, step)
        if (blocked) return blocked
        const change = stageChapterSplit(run, args, workspace.observed)
        step.targets = [target(change)]
        step.detail = "候选已准备，等待确认"
        recovered(key)
        recovered("split_chapter:arguments")
        recovered("chapter-tool")
        const split = change.chapterSplit!
        return { ok: true, changeId: change.id, title: change.title, destination: split.title,
          destinationEffect: split.existing ? "keep_existing_text_and_position_after_source" : "insert_new_chapter_after_source", state: "pending" }
      }
      if (call.name === "organize_chapters") {
        const args = organizeChaptersSchema.parse(raw)
        key = `organize_chapters:${[...new Set([...args.changes, ...args.moves].map(item => item.id))].sort().join(",")}`
        const blocked = blockedRetry(key, step)
        if (blocked) return blocked
        const previousContent = new Map(run.changes.flatMap(change => change.state === "pending"
          ? (change.chapterBatch?.entries ?? []).map(entry => [entry.before.id, entry.after.content] as const) : []))
        const change = stageChapterBatch(run, args, workspace.observed, workspace.chapterPages)
        const batch = change.chapterBatch!
        for (const entry of batch.entries) {
          if (entry.after.content !== previousContent.get(entry.before.id)) workspace.chapterPages.delete(entry.before.id)
          const failed = `edit_prose:${entry.before.id}`
          if (entry.duplicateIn && entry.duplicateIn.id === tailRecovery.get(failed)) {
            recovered(failed)
            resolved({ kind: "chapter", mode: "patch", targetId: entry.before.id, title: "" })
            tailRecovery.delete(failed)
          }
        }
        step.targets = [target(change)]
        step.detail = "候选已准备，等待确认"
        recovered(key)
        recovered("organize_chapters:arguments")
        recovered("chapter-tool")
        return { ok: true, changeId: change.id, state: "pending", chapterCount: batch.entries.length,
          updates: batch.entries.map(entry => ({
            id: entry.before.id, title: entry.after.title ?? entry.before.title, summary: entry.after.summary !== undefined,
            transition: Object.keys(entry.transitions ?? {}),
          })),
          orderChanged: batch.orderBefore.some((entry, index) => entry.id !== batch.orderAfter[index].id),
          trimmed: batch.entries.filter(entry => entry.removedBlocks).map(entry => ({
            title: entry.before.title, duplicateIn: entry.duplicateIn?.title, paragraphs: entry.removedBlocks,
          })) }
      }
      if (call.name === "merge_chapters" || call.name === "move_chapter_blocks") {
        const args = call.name === "merge_chapters" ? { ...mergeChaptersSchema.parse(raw), kind: "merge" as const }
          : { ...moveChapterBlocksSchema.parse(raw), kind: "transfer" as const }
        key = `${call.name}:${args.id}:${args.secondId}`
        const blocked = blockedRetry(key, step)
        if (blocked) return blocked
        const change = stageChapterPair(run, args, workspace.observed)
        const pair = change.chapterPair!
        step.targets = [target(change)]
        recovered("chapter-tool")
        if (pair.kind === "merge" && pair.blockers.length) {
          step.status = "partial"
          step.detail = "后章仍有关联资料或会话，请先处理关联后再合并"
          failures.set(key, { tool: call.name, title: pair.second.title, error: { code: "LINKED_CHAPTER", message: step.detail } })
          return { ok: true, changeId: change.id, state: "blocked", chapter: pair.second.title, dependencies: pair.blockers }
        }
        step.detail = "候选已准备，等待确认"
        recovered(key)
        recovered(`${call.name}:arguments`)
        return { ok: true, changeId: change.id, state: "pending", first: change.title, second: pair.second.title,
          result: pair.kind === "merge" ? "first_keeps_both_texts_second_removed" : "both_chapters_kept_with_adjusted_text" }
      }
      if (call.name === "move_chapter" || call.name === "rename_chapter" || call.name === "delete_chapter") {
        const args = call.name === "move_chapter" ? { ...moveChapterSchema.parse(raw), kind: "move" as const }
          : call.name === "rename_chapter" ? { ...renameChapterSchema.parse(raw), kind: "rename" as const }
          : { ...deleteChapterSchema.parse(raw), kind: "delete" as const }
        key = `${call.name}:${args.id}`
        const blocked = blockedRetry(key, step)
        if (blocked) return blocked
        title = String(workspace.observed.get(`chapter:${args.id}`)?.title ?? "")
        const change = stageChapterDirectoryAction(run, args, workspace.observed)
        step.targets = [target(change)]
        const action = change.chapterDirectory
        recovered("chapter-tool")
        step.detail = "候选已准备，等待确认"
        recovered(key)
        recovered(`${call.name}:arguments`)
        if (action?.kind === "delete" && action.impact) {
          const { blueprint, versions, archives, sessions, planted, payoff } = action.impact
          return { ok: true, changeId: change.id, title: change.title, state: "pending",
            deletes: { blueprint: Boolean(blueprint), versions: versions.length },
            unlinks: { archives: archives.length, conversations: sessions.length, foreshadows: new Set([...planted, ...payoff]).size } }
        }
        return { ok: true, changeId: change.id, title: change.title, state: "pending" }
      }
      if (call.name === "edit_prose") {
        const parsed = proseSchema.safeParse(raw)
        if (!parsed.success) {
          // Keep validation strict. Show the active branch rather than all union properties.
          const value = raw as Record<string, unknown> | null
          const branch = proseSchema.options.find(option => option.shape.mode.value === value?.mode)
          if (branch) {
            const targetId = typeof value?.id === "string" ? value.id : run.chapterId
            parsed.error.issues.push({ code: "custom", path: ["mode"],
              message: JSON.stringify({ mode: value?.mode, targetId, allowedKeys: Object.keys(branch.shape) }) })
          }
          throw parsed.error
        }
        const args = parsed.data
        if (args.mode === "patch") patch = args
        const requestedTitle = args.mode === "rewrite" ? args.title : undefined
        key = `edit_prose:${args.id ?? requestedTitle ?? run.chapterId ?? ""}`
        const item: FailedItem = { kind: "chapter", mode: args.mode, title: requestedTitle ?? "", targetId: args.id }
        if (!permitted(item) || (retryOnly && (args.organizeNotes || args.reviseDependentNotes))) {
          throw new Error("只允许重试尚未完成的目标")
        }
        proseItem = item
        const staged = run.changes.find(change => change.kind === "chapter" && change.state === "pending" &&
          !isChapterOperation(change) && (args.id ? change.id === args.id || change.targetId === args.id
            : !change.targetId && change.title === requestedTitle))
        const completed = staged && completedDrafts.get(staged.id)
        // Replaying a generation request must not replace a finished draft. A read-back permits revision.
        if (completed && !(args.id && workspace.chapterPages.has(args.id))) {
          step.targets = [target(staged)]
          step.detail = "已有待审稿件，已保留该版本"
          return { ok: true, ...completed, alreadyPrepared: true }
        }
        const blocked = blockedRetry(key, step)
        if (blocked) return blocked
        title = requestedTitle ?? String(args.id && workspace.observed.get(`chapter:${args.id}`)?.title || "")
        if (args.mode === "patch" && !request.writingPreset && !args.organizeNotes &&
            run.changes.some(change => change.state === "pending" && change.chapterBatch?.entries.some(entry =>
              entry.before.id === args.id || entry.duplicateIn?.id === args.id))) {
          const change = stageChapterBatch(run, {
            changes: [{ id: args.id, inlineEdits: args.edits }], moves: [],
          }, workspace.observed, workspace.chapterPages)
          workspace.chapterPages.delete(args.id)
          step.targets = [target(change)]
          step.detail = "候选已准备，等待确认"
          recovered(key)
          return { ok: true, changeId: change.id, title, state: "pending", groupedWithChapterBatch: true }
        }
        const result = yield* edit(args)
        if (result.unchanged) {
          resolved(item)
          step.detail = "内容已符合要求，无需修改"
          recovered(key)
          recovered("edit_prose:arguments")
          return { ok: true, ...result }
        }
        const change = run.changes.find(change => change.id === result.changeId)!
        // The model can correct its edit mode on retry. Match the staged chapter
        // by the same identity used to avoid duplicate failures in rememberFailure.
        resolved(item, change)
        if (args.mode === "append" || (args.mode === "rewrite" && !stripHtml(String(change.before?.content ?? "")))) {
          change.syncOnApply = Boolean(input.syncAfterWriting && args.organizeNotes)
        }
        completedDrafts.delete(change.id)
        if (result.usedManuscriptTail) step.usedManuscriptTail = true
        step.targets = [target(change)]
        step.detail = result.reviewStatus === "suggested" ? "有复核建议，默认保留初稿"
          : result.reviewStatus === "checked" ? "已复核新稿，等待确认"
          : result.reviewStatus === "rejected" ? "复核建议未通过校验，已保留初稿"
          : result.reviewStatus === "skipped" ? "未完成复核，已保留初稿"
          : "候选已准备，等待确认"
        recovered(key)
        recovered("edit_prose:arguments")
        recovered(`edit_prose:${change.id}`)
        if (change.targetId) recovered(`edit_prose:${change.targetId}`)
        recovered(`edit_prose:${change.title}`)
        if (result.lengthViolation) {
          const message = "候选未达到指定字数要求，已保留供审阅。"
          failures.set("edit_prose:" + change.id, { tool: call.name, title: change.title, error: { code: "OUTSIDE_RANGE", message } })
          result.notice = message
          if (args.mode === "append" || args.mode === "rewrite") {
            result.retry = { mode: args.mode, id: change.id, words: result.targetWords,
              minimumWords: change.check?.lengthBounds?.minimum, maximumWords: change.check?.lengthBounds?.maximum }
          }
        } else if ((args.mode === "append" || args.mode === "rewrite") && (args.words || !stripHtml(String(change.before?.content ?? "")))) {
          completedDrafts.set(change.id, result)
        }
        if (!args.organizeNotes || change.syncOnApply) return { ok: true, ...result }
        const notes = yield* organize(change.id)
        if (notes.ok === false) {
          failures.set(`notes:${change.id}`, { tool: "organize_materials", title: change.title, error: { code: "NOTES_INCOMPLETE", message: String(notes.error) } })
          step.status = "partial"
        } else recovered(`notes:${change.id}`)
        return { ok: notes.ok, ...result, notes }
      }
      throw new ApiError("工具不存在，请使用本轮提供的工具", 400)
    } catch (error) {
      if (proseItem && !(error instanceof Error && error.message === "每次最多生成 10 章正文，请先审阅已有候选")) rememberFailure(proseItem)
      if (error instanceof TaskBudgetError || signal?.aborted || (error instanceof Error && error.name === "AbortError")) throw error
      if (call.name === "read") failedLookups.add(key)
      const issue = toolError(error)
      step.status = "error"
      step.detail = issue.message
      if (archiveId && error instanceof ApiError) {
        const result = { ok: false, error: issue, id: archiveId, retryable: false }
        unavailableArchives.set(archiveId, result)
        return result
      }
      if (issue.fields?.length) step.issues = [{ title, message: issue.message, fields: issue.fields }]
      if (patch && error instanceof ProseEditError && patch.edits.every(edit => !edit.replacement.trim())) {
        const hint = suggestChapterTailRepair(run.novelId, patch.id)
        if (!hint) return failure(key, call.name, title, issue)
        step.detail = "局部修改未匹配，已找到可核对的重复章尾"
        const result = failure(key, call.name, title, { code: "PATCH_NOT_LOCATED", message: step.detail })
        const tail = stripHtml(hint.removedText)
        if (patch.edits.every(edit => tail.includes(edit.original.trim().slice(0, 24)))) {
          tailRecovery.set(key, hint.duplicateTailIn)
        }
        return { ...result,
          forDuplicatedTail: { tool: "organize_chapters", changes: [{ id: patch.id, duplicateTailIn: hint.duplicateTailIn }],
            retainedIn: hint.title, matchingParagraphs: hint.paragraphs } }
      }
      return toolInfo(call.name)?.role === "write" ? failure(key, call.name, title, issue) : { ok: false, error: issue }
    }
  }

  for (let round = 0; round < policy.limits.rounds; round++) {
    signal?.throwIfAborted()
    const makeReminder = (): AiMessage => ({
      role: "user",
      content: JSON.stringify({
        taskBudget: {
          roundsLeft: policy.limits.rounds - round, callsLeft: policy.limits.calls - callsMade,
          readInFull: [...finishedReads].slice(-10),
          guidance: "围绕交付目标分配步数。只查影响下一步决定的缺失事实，优先复用已读原文。材料足够即执行，为每项操作和最终答复留出轮次。",
        },
        pendingGoals: run.plan?.filter(goal => goal.done < goal.expected),
        retryOnly: retryOnly ? run.failedItems : undefined,
        memory: run.shortenedContext && run.changes.length ? taskMemory(run).proposals : undefined,
        remainingChapterReads: required ? unread() : undefined,
        repeatedLookup: repeatedReads ? "连续两轮读取结果相同，再重复将停止。可利用已有证据继续任务，或调整检索范围。" : undefined,
        unresolvedTools: failures.size ? [...failures.values()].slice(0, 20) : undefined,
        replyInstruction: run.changes.length ? { ...replyInstruction, operationRecap: CHANGE_REPLY_RULE } : replyInstruction,
      }),
    })
    let reminder = makeReminder()
    receipts.compact(messages)
    if (budget > 0) {
      while (messages.reduce((sum, message) => sum + messageTokens(message, request.locale), toolTokens + messageTokens(reminder)) > budget) {
        // Remove an old tool exchange as a unit. Keep its reads near the most recent turn.
        const next = messages.findIndex((message, index) => index > initial && message.role === "assistant")
        if (next < 0) throw new Error("任务材料超过上下文预算，请提高预算或缩小任务范围")
        if (!run.shortenedContext) {
          run.shortenedContext = true
          reminder = makeReminder()
        }
        messages.splice(initial, next - initial)
        receipts.compact(messages)
      }
    }
    let text = ""
    let emitted = 0
    const quoting = run.steps.some(step => step.tool === "verify_quotes")
    let reasoning = ""
    let calls: NativeToolCall[] = []
    try {
      for await (const chunk of streamThoughts(run, complete([...messages, reminder], { tools: true }))) {
        if (chunk.type === "agent-thinking") yield chunk
        if (chunk.type === "delta") {
          text += chunk.text
          // Reference tokens may straddle chunks. Resolve complete lines before
          // showing them, while ordinary writing still streams token by token.
          if (quoting && !chunk.text.includes("\n")) continue
          const end = quoting ? text.lastIndexOf("\n") + 1 : text.length
          if (end > emitted) {
            yield { ...chunk, text: workspace.resolveQuotes(text.slice(emitted, end)) }
            emitted = end
          }
        }
        if (chunk.type === "reasoning") reasoning += chunk.text
        if (chunk.type === "tool-calls") calls = chunk.calls
      }
    } catch (error) {
      if (signal?.aborted || outputRetry || (!isInvalidToolInputError(error) && !isOutputLimitError(error))) throw error
      outputRetry = true
      messages.push({ role: "user", content: "上次模型输出被截断或工具参数不是有效 JSON，未执行那批调用。请分成较小的调用重试，每次先提交一至五项。" })
      continue
    }
    if (emitted < text.length) yield { type: "delta", text: workspace.resolveQuotes(text.slice(emitted)) }
    outputRetry = false
    const reply = workspace.resolveQuotes(text.trim())
    if (!calls.length) {
      const pending = run.changes.some(change => change.state === "pending")
      if (!reply && !pending && !failures.size) throw new Error("模型没有给出下一步操作")
      if (failures.size && !pending && !reply) run.summary = "本轮未生成可审阅的改动。可在执行记录里查看原因。"
      if (reply || pending) run.summary = reply
      const missing = unread()
      const outstanding = verifyPlan(run)
      run.incomplete = Math.max(failures.size, outstanding, run.failedItems?.length ?? 0) + Math.max(missing, failedLookups.size) || undefined
      if (missing) run.summary = "未能完整读取指定章节，请核对执行记录或使用跨章审稿。"
      else if (failedLookups.size) run.summary = "读取或检索失败，本轮结果可能不完整。"
      else if (outstanding || run.failedItems?.length) run.summary = "仍有清单项目未完成，请核对下方进度。"
      else if ([...failures.values()].some(item => item.error.code === "OUTSIDE_RANGE")) {
        run.summary = "候选未达到指定字数要求，已保留供审阅。"
      }
      run.answering = Boolean(reply)
      checkpoint()
      yield { type: "agent", run }
      return
    }

    if (callsMade + calls.length > policy.limits.calls) break
    messages.push({ role: "assistant", content: text, toolCalls: calls, ...(reasoning ? { reasoning_content: reasoning } : {}) })
    if (reply && run.progress?.at(-1)?.text !== reply) {
      run.progress ??= []
      run.progress.push({ id: uid("progress"), text: reply, stepIndex: run.steps.length })
    }
    if (budget) {
      const fixed = messages.slice(0, initial).reduce((sum, message) => sum + messageTokens(message, request.locale),
        toolTokens + messageTokens(reminder) + messageTokens(messages[messages.length - 1]))
      const allowance = Math.floor((budget - fixed) / calls.length) - 32
      pageLimit = Math.max(200, allowance)
    }
    let redundantCalls = 0
    const readBatch: string[] = []
    let exhaustedCalls = 0
    for (const call of calls) {
      signal?.throwIfAborted()
      callsMade++
      if (run.metrics) run.metrics.toolCalls = callsMade
      const info = toolInfo(call.name)
      const step: AgentStep = { id: uid("step"), tool: call.name, label: info?.label ?? call.name, detail: "", status: "running" }
      run.steps.push(step)
      checkpoint()
      yield { type: "agent", run }
      let result = yield* execute(call, step)
      if (result.alreadyPrepared || result.repeatedDraftRead) redundantCalls++
      if (result.exhausted) exhaustedCalls++
      if (step.status === "running") step.status = "complete"
      const cap = call.name === "read" ? CHAPTER_RECEIPT_LIMIT : receiptLimit
      if (result.ok !== false && info?.role !== "write" && JSON.stringify(result).length > cap) {
        result = { ok: false, error: { code: "RESULT_TOO_LARGE", message: "目录结果过长，请减少 limit 或缩小检索范围。" } }
        step.status = "error"
        step.detail = "目录结果过长，请减少 limit 或缩小检索范围。"
        if (call.name === "read") failedLookups.add("read:arguments")
      }
      checkpoint()
      yield { type: "agent", run }
      if (call.name === "search") {
        if (step.status === "error") failedLookups.add("search")
        else failedLookups.delete("search")
      }
      if (info && info.role !== "write") {
        readBatch.push(JSON.stringify([call.name, call.input, result]))
      }
      const content = JSON.stringify(result)
      const receipt: AiMessage = { role: "tool", toolCallId: call.id, toolError: step.status === "error", content }
      if ((call.name === "read" || call.name === "search") && step.status === "complete") {
        if (run.metrics && messages.some(m => m.role === "tool" && m.content === content)) run.metrics.repeatedReads++
        if (!result.missing && result.ok !== false) receipts.remember(receipt)
      }
      messages.push(receipt)
    }
    // The entire round retried work already refused by the per-item limit.
    if (exhaustedCalls === calls.length) {
      run.incomplete = Math.max(failures.size, verifyPlan(run), run.failedItems?.length ?? 0) + Math.max(unread(), failedLookups.size)
      run.summary = "仍有清单项目未完成，请核对下方进度。"
      return
    }
    const signature = readBatch.length === calls.length ? JSON.stringify(readBatch) : ""
    repeatedReads = signature && signature === lastReadBatch ? repeatedReads + 1 : 0
    lastReadBatch = signature
    if (repeatedReads >= 2) {
      run.incomplete = Math.max(1, failures.size, unread(), failedLookups.size)
      run.summary = "重复读取未取得进展，已停止本轮任务。"
      return
    }
    redundantRounds = redundantCalls === calls.length && !failures.size && !failedLookups.size ? redundantRounds + 1 : 0
    if (redundantRounds === 2) {
      run.summary = ""
      return
    }
  }

  run.incomplete = Math.max(1, failures.size)
  run.summary = "本轮已达到处理步数上限。"
}
