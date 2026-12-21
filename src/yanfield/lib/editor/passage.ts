import type { Chapter } from "@/lib/types"

export interface Passage {
  chapterId: string
  title: string
  updatedAt: string
  quote: string
  occurrence: number
  before: string
  after: string
}

export function* occurrences(text: string, query: string) {
  if (!query) return
  let occurrence = 0
  for (let at = text.indexOf(query); at >= 0; at = text.indexOf(query, at + query.length)) {
    yield { at, occurrence: occurrence++ }
  }
}

export function excerpt(text: string, at: number, quote: string) {
  const end = at + quote.length
  return { before: text.slice(Math.max(0, at - 48), at), quote, after: text.slice(end, end + 48) }
}

export function passage(chapter: Pick<Chapter, "id" | "title" | "updatedAt">, text: string, quote: string, hit: { at: number; occurrence: number }): Passage {
  return { chapterId: chapter.id, title: chapter.title, updatedAt: chapter.updatedAt,
    occurrence: hit.occurrence, ...excerpt(text, hit.at, quote) }
}

export const searchKinds = ["chapter", "character", "location", "world", "foreshadow", "outline", "archive"] as const
export type SearchKind = typeof searchKinds[number]
export const searchLabels: Record<SearchKind, string> = {
  chapter: "正文", character: "角色", location: "地点", world: "世界观", foreshadow: "伏笔", outline: "大纲", archive: "故事档案",
}
export type OutlineTarget = { kind: "novel" | "volume" | "blueprint"; id: string }
export interface BookHit extends ReturnType<typeof excerpt> {
  kind: SearchKind
  id: string
  title: string
  chapterId?: string
  number?: number
  outline?: OutlineTarget
  source?: Passage
}
export interface BookResults { items: BookHit[]; total: number }
