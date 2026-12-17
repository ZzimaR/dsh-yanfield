import { flattenChapters, isAiVisibleAtChapter } from "@/lib/ai/context"
import { listArchives, listCharacters, listForeshadows } from "@/lib/repo"
import type { ContextConfig } from "@/lib/types"
import { stripHtml } from "@/lib/ui/cn"
import { isChapterOperation, type AgentChange, type DraftCheck } from "./types"
import { sameFields } from "./schema"

// Ignore punctuation and paragraph breaks when comparing adjacent chapter boundaries.
export function repeatedOpening(previous: string, current: string) {
  const normalize = (text: string) => stripHtml(text).replace(/[\p{P}\s]/gu, "").toLowerCase()
  const tail = normalize(previous).slice(-600)
  const head = normalize(current).slice(0, 400)
  for (let i = 0; i + 14 <= head.length; i++) {
    const fragment = head.slice(i, i + 14)
    if (tail.includes(fragment)) return fragment
  }
}

export function checkDraft(source: string, content: string, request: string, forbidden: string[], generated: number, minimum?: number): DraftCheck {
  const before = stripHtml(source)
  const after = stripHtml(content)
  function paragraphs(text: string) {
    const counts = new Map<string, number>()
    for (const line of text.split("\n")) {
      const key = line.trim().replace(/\s+/g, " ")
      if (key.length >= 12) counts.set(key, 1 + (counts.get(key) ?? 0))
    }
    return counts
  }
  const old = paragraphs(before)
  const duplicate = [...paragraphs(after)].find(([line, n]) => n > Math.max(1, old.get(line) ?? 0))
  const required = [...request.matchAll(/(?:保留|必须包含|keep|include)\s*[“「"]([^”」"\n]{1,100})[”」"]/gi)]
  return {
    generated, minimum,
    duplicate: duplicate?.[0].slice(0, 60),
    forbidden: forbidden.filter(word => word && after.split(word).length > before.split(word).length).slice(0, 5),
    missing: required.map(match => match[1]).filter(phrase => !after.includes(phrase)).slice(0, 5),
  }
}

export function rememberDraft(next: AgentChange, old: AgentChange) {
  if (old.kind !== "chapter" || old.op || isChapterOperation(old) || isChapterOperation(next) ||
      typeof old.after.content !== "string" || !sameFields(old.before, next.before)) return
  const versions = [{ content: old.after.content, check: old.check }, ...old.drafts ?? []]
  next.drafts = versions.filter((v, i) => v.content !== next.after.content &&
    versions.findIndex(other => other.content === v.content) === i).slice(0, 3)
}

export function continuity(novelId: string, config: ContextConfig, chapterId: string, text: string, activeId?: string | null) {
  if (config.outlineOnly) return
  const chapters = flattenChapters(novelId, false)
  const positions = new Map(chapters.map(({ chapter, index }) => [chapter.id, index]))
  const at = positions.get(chapterId)
  const visibility = activeId ? positions.get(activeId) : undefined
  if (!at) return
  const characters = config.includeCharacters ? listCharacters(novelId).filter(c =>
    isAiVisibleAtChapter(c, visibility ? Math.min(at, visibility) : null) && text.includes(c.name)) : []
  const names = new Set(characters.map(c => c.name))
  const states = characters.filter(c => c.currentState).slice(0, 6).map(c => [c.name, c.currentState.slice(0, 120)])
  const archives = config.includeArchives && config.archiveDepth > 0 ? listArchives(novelId)
    .filter(a => a.status === "fresh" && a.chapterId && a.orderIndex < Math.min(at, visibility ?? at))
    .slice(-Math.min(3, config.archiveDepth)).map(a => ({
      chapter: a.orderIndex,
      states: a.characterStates.filter(c => names.has(c.name)).slice(0, 4).map(c => [c.name, c.state.slice(0, 100)]),
      timeline: a.timeline.slice(-2).map(t => [t.storyTime.slice(0, 40), t.event.slice(0, 100)]),
    })).filter(a => a.states.length || a.timeline.length) : []
  const threads = config.includeForeshadows ? listForeshadows(novelId).map(f => ({
    title: f.title.slice(0, 100), status: f.status,
    planted: positions.get(f.plantedChapterId ?? ""), payoff: positions.get(f.payoffChapterId ?? ""),
  })).filter(f => (!f.planted || f.planted <= Math.min(at, visibility ?? at)) && (text.includes(f.title) || f.payoff === at || f.planted === at))
    .slice(0, 6) : []
  if (states.length || archives.length || threads.length) return { at, states, archives, threads }
}
