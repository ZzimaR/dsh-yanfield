import { ApiError } from "@/lib/api-utils"
import * as repo from "@/lib/repo"
import { parseChapterSequence } from "@/lib/editor/chapter-label"
import type { AgentChange, ChapterInsertion } from "./types"
import { chapterPositions, reindexChapters } from "./chapter-directory"

const digits = "零一二三四五六七八九"
const units: Record<string, number> = { 十: 10, 百: 100, 千: 1000 }

function directoryNumber(value: string): number {
  if (/^[0-9]+$/.test(value)) return Number(value)
  const numeral = (char: string) => char === "两" ? 2 : char === "〇" ? 0 : digits.indexOf(char)
  if (!/[十百千]/.test(value)) return Number([...value].map(numeral).join(""))
  let total = 0
  let digit = 0
  for (const char of value) {
    if (units[char]) {
      total += (digit || 1) * units[char]
      digit = 0
    } else {
      digit = numeral(char)
    }
  }
  return total + digit
}

const localChinese = /第\s*([0-9零〇一二三四五六七八九十百千两]+)\s*卷\s*(?:里的?|内的?|中的?)\s*第\s*([0-9零〇一二三四五六七八九十百千两]+)\s*章/
const localEnglish = /\bchapter\s+(\d+)\s+in\s+volume\s+(\d+)\b/i

export function directoryNumberQuery(query: string): { chapter?: number; volume?: number; scope?: "book" | "volume" | "either" } | undefined {
  const sequence = parseChapterSequence(query)
  if (sequence !== undefined) return { chapter: sequence, scope: "book" }
  const value = query.normalize("NFKC").trim()
  const local = localChapterReference(value)
  if (local?.text === value) return { chapter: local.chapter, volume: local.volume, scope: "volume" }
  const chinese = /^(?:第\s*([0-9零〇一二三四五六七八九十百千两]+)\s*卷)?\s*(?:(?:的|[:·,])?\s*(全书)?\s*第\s*([0-9零〇一二三四五六七八九十百千两]+)\s*章)?$/.exec(value)
  if (chinese?.[1] || chinese?.[3]) {
    return { volume: chinese[1] ? directoryNumber(chinese[1]) : undefined, chapter: chinese[3] ? directoryNumber(chinese[3]) : undefined,
      scope: chinese[1] && !chinese[2] ? "either" : "book" }
  }
  const english = /^(?:volume\s+(\d+))?(?:\s*[,·:–-]?\s*(?:(global|local)\s+)?chapter\s+(\d+))?$/i.exec(value)
  if (english?.[1] || english?.[3]) {
    const scope = english[2]?.toLowerCase()
    return { volume: english[1] === undefined ? undefined : Number(english[1]), chapter: english[3] === undefined ? undefined : Number(english[3]),
      scope: english[1] ? scope === "local" ? "volume" : scope === "global" ? "book" : "either" : "book" }
  }
}

export function localChapterReference(message: string) {
  const text = message.normalize("NFKC")
  const chinese = localChinese.exec(text)
  if (chinese) return { text: chinese[0], volume: directoryNumber(chinese[1]), chapter: directoryNumber(chinese[2]) }
  const english = localEnglish.exec(text)
  if (english) return { text: english[0], volume: Number(english[2]), chapter: Number(english[1]) }
}

export function placementFromRequest(message: string, chapterId: string | null, chapterIds: string[]) {
  const text = message.normalize("NFKC")
  const between = /(?:在|于)\s*第\s*([0-9零〇一二三四五六七八九十百千两]+)\s*章\s*(?:和|与|、)\s*第\s*([0-9零〇一二三四五六七八九十百千两]+)\s*章\s*(?:之)?间/.exec(text)
  const betweenEnglish = /\bbetween\s+chapters?\s+(\d+)\s+and\s+(?:chapter\s+)?(\d+)\b/i.exec(text)
  const range = between ?? betweenEnglish
  if (range) {
    const first = directoryNumber(range[1])
    const second = directoryNumber(range[2])
    return { required: true, anchorId: second === first + 1 ? chapterIds[second - 1] : undefined,
      placement: "before" as const, equivalentAfter: chapterIds[first - 1] }
  }
  const chinese = /(?:在|于)\s*(本章|当前章(?:节)?|第\s*([0-9零〇一二三四五六七八九十百千两]+)\s*章)\s*(?:之|的)?([前后])/.exec(text)
  const english = /\b(before|after)\s+(?:chapter\s+(\d+)\b|(this|the current)\s+chapter\b)/i.exec(text)
  if (chinese) {
    return { required: true, anchorId: chinese[2] ? chapterIds[directoryNumber(chinese[2]) - 1] : chapterId, placement: chinese[3] === "前" ? "before" as const : "after" as const }
  }
  if (english) {
    return { required: true, anchorId: english[2] ? chapterIds[Number(english[2]) - 1] : chapterId, placement: english[1].toLowerCase() === "before" ? "before" as const : "after" as const }
  }
  return { required: /插入.{0,12}(?:一章|新章|章节)|插一章|(?:章|章节)(?:之)?间.{0,12}(?:加|插|写)|\binsert\b[^.!?]{0,55}\bchapter\b/i.test(text) }
}

export function insertionTitle(title: string | undefined, fallback: string): string {
  return title?.replace(/^(?:第[\s0-9零〇一二三四五六七八九十百千两]+[章回节]|chapter\s+[0-9]+\b)[\s·、,，.。:：\-—]*/i, "").trim() || fallback
}

export function insertionPosition(novelId: string, insertion: ChapterInsertion, excludingId?: string) {
  const anchor = repo.getChapter(insertion.anchorId)
  if (!anchor || anchor.novelId !== novelId || anchor.volumeId !== insertion.volumeId || anchor.title !== insertion.anchorTitle) {
    throw new ApiError("插入位置的章节已发生变化，请重新准备候选", 409)
  }
  const siblings = chapterPositions(novelId, new Set([anchor.volumeId])).filter(entry => entry.id !== excludingId)
  const index = siblings.findIndex(entry => entry.id === anchor.id) + Number(insertion.placement === "after")
  return { siblings, index }
}

export function placeInsertedChapter(novelId: string, chapterId: string, insertion: ChapterInsertion) {
  const { siblings, index } = insertionPosition(novelId, insertion, chapterId)
  siblings.splice(index, 0, { id: chapterId, volumeId: insertion.volumeId, orderIndex: index })
  reindexChapters(novelId, siblings)
}

export function checkInsertionUndo(novelId: string, change: AgentChange) {
  const { siblings, index } = insertionPosition(novelId, change.chapterInsertion!, change.appliedId)
  const current = repo.getChapter(change.appliedId!)
  const ordered = chapterPositions(novelId, new Set([change.chapterInsertion!.volumeId]))
  if (ordered[index]?.id !== current?.id) throw new ApiError("章节或目录已有后续修改，不能覆盖撤回", 409)
  return siblings
}
