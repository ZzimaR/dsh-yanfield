import { ApiError } from "@/lib/api-utils"
import * as repo from "@/lib/repo"
import { insertionDraftOffset, parseChapterSequence } from "@/lib/editor/chapter-label"
import type { AgentChange, AgentRun, ChapterInsertion } from "./types"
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

type RequestedPlacement = {
  anchorId?: string | null
  placement: ChapterInsertion["placement"]
  equivalentAfter?: string
}

const chineseRange = /第\s*([0-9零〇一二三四五六七八九十百千两]+)\s*章\s*(?:和|与|、)\s*第\s*([0-9零〇一二三四五六七八九十百千两]+)\s*章\s*(?:之)?间/g
const englishRange = /\bbetween\s+chapters?\s+(\d+)\s+and\s+(?:chapter\s+)?(\d+)\b/gi
const chinesePosition = /(?:第\s*([0-9零〇一二三四五六七八九十百千两]+)\s*卷\s*(?:里的?|内的?|中的?|的)?\s*)?(?:本章|当前章(?:节)?|第\s*([0-9零〇一二三四五六七八九十百千两]+)\s*章)\s*(?:之|的)?([前后])(?:面|方)?(?!续|半|期)/g
const englishPosition = /\b(before|after)\s+(?:chapter\s+(\d+)\b(?:\s+in\s+volume\s+(\d+)\b)?|(this|the current)\s+chapter\b)/gi
const chineseInsertAfterPosition = /^\s*,?\s*(?:(?:请|再|还|另外|然后|分别|各自|各|帮我)\s*)*(?:插入?|加(?:写|入)?|新增|补(?:写|上)?|安排|新建|起草|写)\s*(?:个|些|一点|点|一段|(?:[一二两三四五六七八九十\d]+\s*)?(?:个\s*)?(?:新?章|小节|插曲))/u
const englishInsertBeforePosition = /\b(?:insert|add|write|draft|create|place)\s+[^,.;!?]*\b(?:chapters?|interludes?)\s*$/i
const englishInsertAfterPosition = /^\s*,?\s*(?:please\s+|then\s+)?(?:insert|add|write|draft|create|place)\s+[^,.;!?]*\b(?:chapters?|interludes?)\b/i

function isEnglishInsertion(text: string, match: RegExpMatchArray) {
  const start = match.index!
  return englishInsertBeforePosition.test(text.slice(0, start)) ||
    englishInsertAfterPosition.test(text.slice(start + match[0].length))
}

export function placementsFromRequest(message: string, chapterId: string | null, directory: readonly {
  id: string; chapterInVolume: number | null; volumeNumber: number | null
}[]) {
  const text = message.normalize("NFKC")
  const anchor = (chapter: string | undefined, volume: string | undefined) => {
    if (!chapter) return chapterId
    const number = directoryNumber(chapter)
    if (!volume) return directory[number - 1]?.id
    const volumeNumber = directoryNumber(volume)
    return directory.find(entry => entry.volumeNumber === volumeNumber && entry.chapterInVolume === number)?.id
  }
  const positions: RequestedPlacement[] = []
  const ranges = [
    ...[...text.matchAll(chineseRange)].filter(match => chineseInsertAfterPosition.test(text.slice(match.index! + match[0].length))),
    ...[...text.matchAll(englishRange)].filter(match => isEnglishInsertion(text, match)),
  ]
  for (const [, left, right] of ranges) {
    const first = directoryNumber(left)
    const second = directoryNumber(right)
    positions.push({
      anchorId: second === first + 1 ? directory[second - 1]?.id : undefined,
      placement: "before",
      equivalentAfter: directory[first - 1]?.id,
    })
  }
  for (const match of text.matchAll(chinesePosition)) {
    // A chapter reference must govern a writing action, not describe existing material.
    if (!chineseInsertAfterPosition.test(text.slice(match.index! + match[0].length))) continue
    const [, volume, chapter, side] = match
    positions.push({ anchorId: anchor(chapter, volume), placement: side === "前" ? "before" : "after" })
  }
  for (const match of text.matchAll(englishPosition)) {
    if (!isEnglishInsertion(text, match)) continue
    const [, side, chapter, volume] = match
    positions.push({ anchorId: anchor(chapter, volume), placement: side.toLowerCase() === "before" ? "before" : "after" })
  }
  const distinct = [...new Map(positions.map(position => [JSON.stringify(position), position])).values()]
  return {
    positions: distinct,
    required: distinct.length > 0 || /插入.{0,12}(?:一章|新章|章节)|插一章|(?:章|章节)(?:之)?间.{0,12}(?:加|插|写)|\binsert\b[^.!?]{0,55}\bchapter\b/i.test(text),
  }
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

export function placeInsertedChapter(run: AgentRun, change: AgentChange, chapterId: string) {
  const { siblings, index } = insertionPosition(run.novelId, change.chapterInsertion!, chapterId)
  const offset = insertionDraftOffset(run.changes, change, orderedAppliedInsertion)
  siblings.splice(index + offset, 0, { id: chapterId, volumeId: change.chapterInsertion!.volumeId, orderIndex: index + offset })
  reindexChapters(run.novelId, siblings)
}

function orderedAppliedInsertion(change: AgentChange) {
  return change.state === "applied" && change.orderedInsertion === true
}

export function checkInsertionUndo(run: AgentRun, change: AgentChange) {
  const { siblings, index } = insertionPosition(run.novelId, change.chapterInsertion!, change.appliedId)
  const offset = change.orderedInsertion ? insertionDraftOffset(run.changes, change, orderedAppliedInsertion) : 0
  const ordered = chapterPositions(run.novelId, new Set([change.chapterInsertion!.volumeId]))
  if (ordered[index + offset]?.id !== change.appliedId) {
    throw new ApiError("章节或目录已有后续修改，不能覆盖撤回", 409)
  }
  return siblings
}
