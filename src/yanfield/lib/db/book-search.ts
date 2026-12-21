import * as repo from "@/lib/repo"
import { flattenChapters } from "@/lib/ai/context"
import { excerpt, occurrences, passage, type OutlineTarget, type BookHit, type SearchKind } from "@/lib/editor/passage"
import { stripHtml } from "@/lib/ui/cn"

// Search author text, including nested scenes and archive entries, never internal IDs.
function* fields(value: unknown): Generator<string> {
  if (typeof value === "string") yield value
  else if (Array.isArray(value)) {
    for (const item of value) yield* fields(item)
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (!/^(id|createdAt|updatedAt|status|role|importance|generatedBy|model|kind|category)$|Id$/.test(key)) yield* fields(item)
    }
  }
}

export function searchBook(novelId: string, query: string, filter: {
  kind?: SearchKind; from?: number; to?: number; offset: number
}) {
  const chapters = flattenChapters(novelId, false).filter(({ index }) =>
    index >= (filter.from ?? 1) && index <= (filter.to ?? Infinity))
  const numbers = new Map(chapters.map(({ chapter, index }) => [chapter.id, index]))
  const items: BookHit[] = []
  let total = 0
  const take = () => total++ >= filter.offset && items.length < 50
  const wants = (kind: SearchKind) => !filter.kind || filter.kind === kind
  if (wants("chapter")) {
    for (let i = 0; i < chapters.length; i += 32) {
      const batch = chapters.slice(i, i + 32)
      const rows = new Map(repo.getChaptersByIds(batch.map(row => row.chapter.id)).map(c => [c.id, c]))
      for (const { chapter, index } of batch) {
        const row = rows.get(chapter.id)
        if (!row || row.novelId !== novelId) continue
        const text = stripHtml(row.content)
        for (const hit of occurrences(text, query)) {
          if (take()) items.push({ kind: "chapter", id: row.id, chapterId: row.id, title: row.title, number: index,
            ...excerpt(text, hit.at, query), source: passage(row, text, query, hit) })
        }
      }
    }
  }
  const note = (kind: SearchKind, id: string, title: string, data: unknown, chapterId?: string | null, outline?: OutlineTarget) => {
    if (chapterId && !numbers.has(chapterId)) return
    for (const text of fields(data)) {
      const at = text.indexOf(query)
      if (at < 0) continue
      if (take()) items.push({ kind, id, title, outline, chapterId: chapterId ?? undefined,
        number: chapterId ? numbers.get(chapterId) : undefined, ...excerpt(text, at, query) })
      break
    }
  }
  if (wants("character")) for (const row of repo.listCharacters(novelId)) note("character", row.id, row.name, row)
  if (wants("location")) for (const row of repo.listLocations(novelId)) note("location", row.id, row.name, row)
  if (wants("world")) for (const row of repo.listWorld(novelId)) note("world", row.id, row.title, row)
  if (wants("foreshadow")) for (const row of repo.listForeshadows(novelId)) note("foreshadow", row.id, row.title, row, row.plantedChapterId)
  if (wants("archive")) for (const row of repo.listArchives(novelId)) note("archive", row.id, row.chapterTitle, row, row.chapterId)
  if (wants("outline")) {
    note("outline", novelId, "", repo.getNovelOutline(novelId, false), null, { kind: "novel", id: novelId })
    const volumes = new Set(chapters.map(({ chapter }) => chapter.volumeId))
    for (const volume of repo.listVolumes(novelId)) {
      if (volumes.has(volume.id)) note("outline", volume.id, volume.title, repo.getVolumeOutline(volume.id, false), null, { kind: "volume", id: volume.id })
    }
    const titles = new Map(chapters.map(({ chapter }) => [chapter.id, chapter.title]))
    for (const row of repo.listBlueprints(novelId)) note("outline", row.chapterId, titles.get(row.chapterId) ?? "", row, row.chapterId, { kind: "blueprint", id: row.chapterId })
  }
  return { items, total }
}
