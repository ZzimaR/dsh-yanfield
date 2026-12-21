import { flattenChapters, isAiVisibleAtChapter } from "@/lib/ai/context"
import { listArchives, listCharacters, listForeshadows } from "@/lib/repo"
import type { ContextConfig } from "@/lib/types"
import type { Fields } from "./types"

// One snapshot per writer invocation or review synthesis. Never persist an
// inferred state or reuse a snapshot across an asynchronous model request.
export function storyMemory(novelId: string, config: ContextConfig, activeId?: string | null) {
  const chapters = flattenChapters(novelId, false)
  const positions = new Map(chapters.map(({ chapter, index }) => [chapter.id, index]))
  const active = activeId ? positions.get(activeId) : undefined
  const cards = config.includeCharacters ? listCharacters(novelId) : []
  const threads = config.includeForeshadows ? listForeshadows(novelId) : []
  const archives = config.includeArchives && config.archiveDepth > 0
    ? listArchives(novelId).filter(a => a.chapterId && a.status === "fresh")
    : []

  // Undated card text may reflect a later event. Never substitute it for
  // missing history when the archives show a later state for that person.
  const dated = new Set(archives.flatMap(archive => archive.characterStates.map(item => item.name)))

  function scene(chapterId: string, after = false) {
    const index = positions.get(chapterId) ?? 0
    if (!index) return
    const at = index + Number(after)
    const horizon = Math.min(at, active ?? at)
    const past = archives.filter(a => a.orderIndex < horizon).slice(-config.archiveDepth)
    const visible = cards.filter(c => isAiVisibleAtChapter(c, active ? horizon : null))
    const states = new Map<string, { chapter: number; source: string; state: string }[]>()
    for (const archive of past) {
      for (const { name, state } of archive.characterStates) {
        if (typeof state !== "string" || !state.trim()) continue
        const history = states.get(name) ?? []
        history.push({ chapter: archive.orderIndex, source: archive.generatedBy, state: state.slice(0, 160) })
        states.set(name, history)
      }
    }

    function facts(text: string) {
      const people = visible.filter(c => text.includes(c.name)).slice(0, 6).map(c => {
        const history = states.get(c.name)?.slice(-3)
        return { name: c.name, history, cardState: dated.has(c.name) ? undefined : c.currentState.slice(0, 120) }
      }).filter(c => c.history || c.cardState)
      const recent = past.slice(-3).map(a => ({
        chapter: a.orderIndex, source: a.generatedBy, summary: a.chapterSummary.slice(0, 240),
        timeline: a.timeline.slice(-2).map(t => [t.storyTime.slice(0, 40), t.event.slice(0, 100)]),
      }))
      const relevant = threads.flatMap(f => {
        const planted = positions.get(f.plantedChapterId ?? "")
        const payoff = positions.get(f.payoffChapterId ?? "")
        if (planted && planted > horizon) return []
        if (!text.includes(f.title) && planted !== horizon && payoff !== horizon) return []
        const future = payoff && payoff > horizon
        return [{ title: f.title.slice(0, 100), planted, payoff: future ? undefined : payoff, status: future ? undefined : f.status }]
      }).slice(0, 6)
      if (people.length || recent.length || relevant.length) return { at, people, recent, threads: relevant }
    }

    // The planner may have inspected later chapters. Only carry them into
    // the writer when the author explicitly attached that material.
    function references(materials: Map<string, unknown>, mentioned: (kind: string, id: string) => boolean) {
      const result = new Map<string, unknown>()
      for (const [key, value] of materials) {
        const [kind, id] = key.split(":")
        const row = value as Fields
        if (!mentioned(kind, id)) {
          const position = positions.get(String(row.chapterId ?? id))
          if (position && (kind === "archive" ? position >= horizon : position > index)) continue
          if (kind === "archive" && row.status !== "fresh") continue
          if (typeof row.revealAtChapter === "number" && row.revealAtChapter > horizon) continue
          if (kind === "character" && dated.has(String(row.name))) {
            result.set(key, { ...row, currentState: undefined })
            continue
          }
        }
        result.set(key, value)
      }
      return result
    }
    return { facts, references }
  }
  return { scene }
}
