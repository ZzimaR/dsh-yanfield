import { occurrences, passage, type Passage } from "@/lib/editor/passage"
import type { Chapter, StoryArchive } from "@/lib/types"
import { stripHtml } from "@/lib/ui/cn"

export const traceKinds = {
  all: "全部",
  character: "人物变化",
  ledger: "物件与账目",
  timeline: "时间线",
  prose: "正文线索",
} as const
export type TraceKind = keyof typeof traceKinds

type RecordFields = {
  kind: "character" | "ledger" | "timeline"
  name: string
  change: string
  state: string
  note: string
}

export type TraceEntry = {
  chapter: Chapter
  source?: Passage
} & (
  | (RecordFields & { archive: StoryArchive; evidence: "verbatim" | "mention" | "missing" })
  | { kind: "prose"; source: Passage }
)

// Older manual archives may omit optional details or store a numeric balance.
function field(value: unknown) {
  return typeof value === "string" || typeof value === "number" ? String(value) : ""
}

function* records(archive: StoryArchive, filter: TraceKind): Generator<RecordFields> {
  if (filter === "all" || filter === "character") {
    for (const row of archive.characterStates) {
      yield { kind: "character", name: field(row?.name), change: field(row?.changes), state: field(row?.state), note: "" }
    }
  }
  if (filter === "all" || filter === "ledger") {
    for (const row of archive.ledger) {
      yield { kind: "ledger", name: field(row?.name), change: field(row?.delta), state: field(row?.balance), note: field(row?.note) }
    }
  }
  if (filter === "all" || filter === "timeline") {
    for (const row of archive.timeline) {
      yield { kind: "timeline", name: field(row?.storyTime), change: field(row?.event), state: "", note: "" }
    }
  }
}

// A matching name locates a lead, not proof of a handoff or a change of state.
function locate(chapter: Chapter, text: string, record: RecordFields, query: string) {
  const quote = (record.note || record.change).trim()
  const at = text.indexOf(quote)
  if (quote && at >= 0 && at === text.lastIndexOf(quote)) {
    return { evidence: "verbatim" as const, source: passage(chapter, text, quote, { at, occurrence: 0 }) }
  }
  for (const term of [record.name.trim(), query, quote]) {
    const hit = occurrences(text, term).next().value
    if (hit) return { evidence: "mention" as const, source: passage(chapter, text, term, hit) }
  }
  return { evidence: "missing" as const }
}

// Use current book order, not the chapter number stored on an old archive.
// Stop after one page plus a lookahead so common terms cannot flood the panel.
export function traceChapters(
  chapters: Chapter[],
  archives: ReadonlyMap<string, StoryArchive>,
  filter: TraceKind,
  search: string,
  limit: number,
) {
  const query = search.trim()
  const items: TraceEntry[] = []
  for (const chapter of chapters) {
    const archive = archives.get(chapter.id)
    let text: string | undefined
    if (archive && filter !== "prose") {
      for (const record of records(archive, filter)) {
        const fields = [record.name, record.change, record.state, record.note]
        if (!fields.some(value => value.trim() && value.includes(query))) continue
        if (items.length >= limit) return { items, more: true }
        text ??= stripHtml(chapter.content)
        items.push({ chapter, archive, ...record, ...locate(chapter, text, record, query) })
      }
    }
    if (query && (filter === "all" || filter === "prose")) {
      text ??= stripHtml(chapter.content)
      for (const hit of occurrences(text, query)) {
        if (items.length >= limit) return { items, more: true }
        items.push({ chapter, kind: "prose", source: passage(chapter, text, query, hit) })
      }
    }
  }
  return { items, more: false }
}
