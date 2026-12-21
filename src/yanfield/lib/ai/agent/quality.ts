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
