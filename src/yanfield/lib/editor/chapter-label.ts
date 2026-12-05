import type { Translate } from "@/lib/i18n"
import type { AgentChange } from "@/lib/ai/agent/types"

export function parseChapterSequence(query: string): number | undefined {
  const value = query.trim().normalize("NFKC")
  return /^[0-9]+$/.test(value) ? Number(value) : undefined
}

export function chapterName(title: string): string {
  return title.trim().replace(
    /^(?:第[\s0-9０-９〇零一二三四五六七八九十百千万两]+[章回节]|chapter\s+[0-9]+)(?:[\s·、,，.。:：\-—]+|$)/i,
    "",
  ).trim()
}

export function suggestedChapterName(title: string): string | undefined {
  const name = chapterName(title)
  if (name !== title.trim()) return name || undefined
  // Connected text stays visible until the author chooses the suggested name.
  return /^第[0-9０-９〇零一二三四五六七八九十百千万两]+[章回节](\p{Script=Han}.*)$/u.exec(name)?.[1]
}

export function chapterLabel(title: string, position: number | undefined, tr: Translate): string {
  const name = title || tr("未命名章节")
  return position === undefined ? name : tr("全书第 {n} 章，{title}", { n: position, title: name })
}

/** Place siblings in draft order even when candidates are applied separately. */
export function insertionDraftOffset(changes: readonly AgentChange[], change: AgentChange, include: (peer: AgentChange) => boolean): number {
  const insertion = change.chapterInsertion
  if (!insertion) return 0
  const index = changes.indexOf(change)
  const after = insertion.placement === "after"
  const peers = after ? changes.slice(0, index) : changes.slice(index + 1)
  const count = peers.filter(peer => peer.chapterInsertion?.anchorId === insertion.anchorId &&
    peer.chapterInsertion.placement === insertion.placement && include(peer)).length
  return after ? count : -count
}

/** Preview the same anchored insertions in the same order as batch apply. */
export function reviewChapterOrder(chapterIds: readonly string[], changes: readonly AgentChange[]): string[] {
  const order = [...chapterIds]
  for (const change of changes) {
    const insertion = change.chapterInsertion
    if (change.state !== "pending" || !insertion || change.targetId) continue
    const anchor = order.indexOf(insertion.anchorId)
    if (anchor === -1) continue
    const offset = insertionDraftOffset(changes, change, peer => peer.state === "pending"
      ? order.includes(peer.id)
      : peer.orderedInsertion === true && peer.state === "applied" && Boolean(peer.appliedId && order.includes(peer.appliedId)))
    order.splice(anchor + Number(insertion.placement === "after") + offset, 0, change.id)
  }
  return order
}

export function chapterPosition(chapterIds: readonly string[], chapterId: string | null | undefined): number | undefined {
  const index = chapterId == null ? -1 : chapterIds.indexOf(chapterId)
  return index === -1 ? undefined : index + 1
}
