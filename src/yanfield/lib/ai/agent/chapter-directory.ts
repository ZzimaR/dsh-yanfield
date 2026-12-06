import { ApiError } from "@/lib/api-utils"
import { get } from "@/lib/db"
import { deleteChapterWithLinks, readChapterDeletionImpact, readDeletedChapterData, restoreDeletedChapterData } from "@/lib/db/chapter-deletion"
import { hasChapterVersions } from "@/lib/db/chapter-versions"
import * as repo from "@/lib/repo"
import type { Chapter } from "@/lib/types"
import { uid } from "@/lib/ui/cn"
import { sameFields } from "./schema"
import { isChapterOperation } from "./types"
import type { AgentChange, AgentRun, ChapterDirectoryAction, ChapterPosition, Fields } from "./types"

type DirectoryRequest = { id: string; reason: string } & (
  | { kind: "move"; anchorId: string; placement: "before" | "after"; title?: string }
  | { kind: "rename"; title: string }
  | { kind: "delete" }
)

export function chapterPositions(novelId: string, volumes: Set<string | null>): ChapterPosition[] {
  return repo.listChapters(novelId, false)
    .filter(chapter => volumes.has(chapter.volumeId))
    .map(({ id, volumeId, orderIndex }) => ({ id, volumeId, orderIndex }))
}

export function assertChapterTitle(novelId: string, volumeId: string | null, title: string, exceptId?: string) {
  if (repo.listChapters(novelId, false).some(chapter => chapter.id !== exceptId && chapter.volumeId === volumeId && chapter.title === title)) {
    throw new ApiError("章节标题或序号已被占用", 409)
  }
}

export function chapterDependencies(id: string): string[] {
  const labels: string[] = []
  if (hasChapterVersions(id)) labels.push("章节版本历史")
  if (repo.hasChapterBlueprintContent(id)) labels.push("章纲")
  if (repo.hasArchiveByChapter(id)) labels.push("故事档案")
  if (get("SELECT id FROM foreshadows WHERE planted_chapter_id = ? OR payoff_chapter_id = ?", [id, id])) labels.push("伏笔")
  if (get("SELECT id FROM chat_sessions WHERE chapter_id = ?", [id])) labels.push("会话")
  return labels
}

export function reindexChapters(novelId: string, positions: ChapterPosition[]) {
  repo.setChapterPositions(novelId, positions.map((entry, orderIndex) => ({ ...entry, orderIndex })))
}

export function hasChapterConflict(run: AgentRun, ids: readonly string[], volumes: Set<string | null>, except: readonly AgentChange[] = []) {
  return run.changes.some(change => {
    if (except.includes(change) || change.state !== "pending" || change.kind !== "chapter") return false
    const action = change.chapterDirectory
    const order = change.chapterBatch?.orderBefore ?? change.chapterSplit?.orderBefore ?? (change.chapterPair?.kind === "merge" ? change.chapterPair.orderBefore : undefined)
      ?? (action && "orderBefore" in action ? action.orderBefore : [])
    const linkedId = change.chapterSplit?.existing?.id ?? change.chapterPair?.second.id ?? (action?.kind === "move" ? action.anchorId : undefined)
    return (change.targetId !== null && ids.includes(change.targetId)) ||
      (linkedId !== undefined && ids.includes(linkedId)) ||
      Boolean(change.chapterBatch?.entries.some(entry => ids.includes(entry.before.id) || Boolean(entry.duplicateIn && ids.includes(entry.duplicateIn.id)))) ||
      order.some(entry => volumes.has(entry.volumeId))
  })
}

export function readSavedChapter(run: AgentRun, id: string, observed: ReadonlyMap<string, Fields | null>): Chapter {
  const chapter = repo.getChapter(id)
  if (chapter?.novelId !== run.novelId) throw new ApiError("章节不属于该作品", 400)
  if (!sameFields(chapter, observed.get(`chapter:${id}`))) throw new ApiError("请先读取最新保存的章节", 409)
  return chapter
}

export function stageChapterDirectoryAction(
  run: AgentRun, input: DirectoryRequest, observed: ReadonlyMap<string, Fields | null>,
): AgentChange {
  const source = readSavedChapter(run, input.id, observed)
  const anchor = input.kind === "move" ? readSavedChapter(run, input.anchorId, observed) : undefined
  if (anchor?.id === source.id) throw new ApiError("请选择另一章作为移动位置", 400)
  const volumes = new Set([source.volumeId])
  if (anchor) volumes.add(anchor.volumeId)
  const involvedIds = anchor ? [source.id, anchor.id] : [source.id]
  const compatible = run.changes.filter(change => input.kind === "delete"
    ? change.chapterDirectory?.kind === "delete" && change.targetId !== source.id
    : input.kind === "rename" && !isChapterOperation(change) && !Object.hasOwn(change.after, "title"))
  if (hasChapterConflict(run, involvedIds, input.kind === "rename" ? new Set() : volumes, compatible)) {
    throw new ApiError("这些章节已有待审改动，请先处理后再继续", 409)
  }

  const title = "title" in input ? input.title : undefined
  if (title) assertChapterTitle(run.novelId, anchor ? anchor.volumeId : source.volumeId, title, source.id)
  if (input.kind === "rename" && title === source.title) throw new ApiError("内容没有变化", 400)
  let action: ChapterDirectoryAction = { kind: "rename" }
  if (input.kind === "move" && anchor) {
    assertChapterTitle(run.novelId, anchor.volumeId, title ?? source.title, source.id)
    const orderBefore = chapterPositions(run.novelId, volumes)
    const siblings = orderBefore.filter(entry => entry.volumeId === source.volumeId)
    const offset = input.placement === "after" ? 1 : -1
    if (source.volumeId === anchor.volumeId &&
      siblings.findIndex(entry => entry.id === source.id) === siblings.findIndex(entry => entry.id === anchor.id) + offset &&
      (!title || title === source.title)) throw new ApiError("内容没有变化", 400)
    action = { kind: "move", anchorId: anchor.id, anchorTitle: anchor.title, volumeId: anchor.volumeId, placement: input.placement, orderBefore }
  } else if (input.kind === "delete") {
    action = { kind: "delete", orderBefore: chapterPositions(run.novelId, volumes), impact: readChapterDeletionImpact(source) }
  }

  const change: AgentChange = {
    id: uid("change"), kind: "chapter", targetId: source.id, title: source.title, reason: input.reason,
    before: { ...source }, after: title ? { title } : {}, state: "pending", chapterDirectory: action,
    ...(input.kind === "delete" ? { op: "delete" } : {}),
  }
  run.changes.push(change)
  return change
}

function actionVolumes(action: Exclude<ChapterDirectoryAction, { kind: "rename" }>) {
  return new Set(action.orderBefore.map(entry => entry.volumeId))
}

function updatePendingDeletePositions(run: AgentRun, from: ChapterPosition[], to: ChapterPosition[], applied: AgentChange) {
  for (const change of run.changes) {
    const action = change.chapterDirectory
    if (change === applied || change.state !== "pending" || action?.kind !== "delete" ||
        !change.before || !sameFields(action.orderBefore, from)) continue
    const position = to.find(entry => entry.id === change.targetId)
    if (!position) continue
    action.orderBefore = to
    change.before = { ...change.before, orderIndex: position.orderIndex }
  }
}

export function applyChapterDirectoryAction(run: AgentRun, change: AgentChange) {
  const action = change.chapterDirectory!
  const source = repo.getChapter(change.targetId!)
  if (source?.novelId !== run.novelId ||
      (action.kind === "rename" ? source.title !== change.before?.title : !sameFields(source, change.before))) {
    throw new ApiError("章节在候选生成后发生变化，请重新准备候选", 409)
  }
  if (action.kind !== "rename" &&
      !sameFields(chapterPositions(run.novelId, actionVolumes(action)), action.orderBefore)) {
    throw new ApiError("目录在候选生成后发生变化，请重新准备候选", 409)
  }

  const title = typeof change.after.title === "string" ? change.after.title : source.title
  if (action.kind === "delete") {
    const impact = readChapterDeletionImpact(source)
    if (action.impact ? !sameFields(action.impact, impact) : chapterDependencies(source.id).length > 0) {
      throw new ApiError("章节的删除影响已有变化，请重新准备候选", 409)
    }
    action.impact = impact
    action.deletedData = readDeletedChapterData(source)
    deleteChapterWithLinks(source)
    reindexChapters(run.novelId, action.orderBefore.filter(entry => entry.id !== source.id))
  } else {
    assertChapterTitle(run.novelId, action.kind === "move" ? action.volumeId : source.volumeId, title, source.id)
    if (action.kind === "move") {
      if (repo.getChapter(action.anchorId)?.title !== action.anchorTitle) {
        throw new ApiError("目录在候选生成后发生变化，请重新准备候选", 409)
      }
      const siblings = action.orderBefore.filter(entry => entry.volumeId === action.volumeId && entry.id !== source.id)
      const index = siblings.findIndex(entry => entry.id === action.anchorId)
      siblings.splice(index + Number(action.placement === "after"), 0, { id: source.id, volumeId: action.volumeId, orderIndex: 0 })
      reindexChapters(run.novelId, siblings)
      if (source.volumeId !== action.volumeId) {
        reindexChapters(run.novelId, action.orderBefore.filter(entry => entry.volumeId === source.volumeId && entry.id !== source.id))
      }
    }
    if (title !== source.title) repo.updateChapter(source.id, { title })
  }
  const saved = repo.getChapter(source.id)
  if (saved) change.saved = { ...saved }
  if (action.kind !== "rename") {
    action.orderAfter = chapterPositions(run.novelId, actionVolumes(action))
    if (action.kind === "delete") {
      updatePendingDeletePositions(run, action.orderBefore, action.orderAfter, change)
    }
    repo.markArchivesStaleAfter(run.novelId)
  } else {
    repo.markArchiveStale(source.id)
  }
  change.appliedId = source.id
  change.state = "applied"
}

export function undoChapterDirectoryAction(run: AgentRun, change: AgentChange) {
  const action = change.chapterDirectory!
  const before = change.before as unknown as Chapter
  const current = repo.getChapter(change.appliedId!)
  if (before.novelId !== run.novelId || (current && current.novelId !== run.novelId) ||
      (action.kind === "rename" ? !current || current.title !== change.saved?.title : !sameFields(current, change.saved)) ||
      (action.kind !== "rename" && !sameFields(chapterPositions(run.novelId, actionVolumes(action)), action.orderAfter))) {
    throw new ApiError("章节或目录已有后续修改，不能覆盖撤回", 409)
  }
  const volumeId = action.kind === "rename" && current ? current.volumeId : before.volumeId
  if (volumeId !== null && repo.getVolume(volumeId)?.novelId !== run.novelId) {
    throw new ApiError("所属卷无效", 409)
  }
  assertChapterTitle(run.novelId, volumeId, before.title, before.id)
  if (action.kind === "delete") {
    repo.restoreChapter(before)
    if (action.impact && action.deletedData) restoreDeletedChapterData(before, action.impact, action.deletedData)
  }
  if (action.kind !== "rename") {
    repo.setChapterPositions(run.novelId, action.orderBefore)
    if (action.kind === "delete" && action.orderAfter) {
      updatePendingDeletePositions(run, action.orderAfter, action.orderBefore, change)
    }
    repo.markArchivesStaleAfter(run.novelId)
  }
  if (current && current.title !== before.title) {
    repo.updateChapter(before.id, { title: before.title })
    repo.markArchiveStale(before.id)
  }
  change.state = "reverted"
}
