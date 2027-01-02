import { stripHtml } from "@/lib/ui/cn"
import { isChapterOperation, type AgentChange, type DraftCheck } from "./types"
import { sameFields } from "./schema"

// Only infer the missing length from a direct, self-contained request.
export function continuationLength(request: string) {
  const value = /^(?:(?:请|帮我|\s)*(?:续写|接写|追加)\s*(?:大?约|大概)?\s*(\d{2,3})\s*(?:个\s*)?(?:汉字|字)(?=$|[，。！？；\s])|(?:please\s+)?continue\s+(?:for\s+|in\s+)?(?:about\s+|roughly\s+)?(\d{2,3})\s+(?:words|characters)\b)/i.exec(request.trim())
  if (!value || /\d+\s*(?:个\s*)?(?:汉?字|words?|characters?)/i.test(request.trim().slice(value[0].length))) return
  const n = Number(value[1] ?? value[2])
  return n >= 80 && n <= 800 ? n : undefined
}

// Approximate targets and hard floors are different contracts. An explicit
// minimum takes precedence over the tolerance on an approximate target.
export function lengthGoal(target?: number, floor?: number, ceiling?: number) {
  const goal = target ?? (floor && ceiling ? Math.round((floor + ceiling) / 2) : ceiling)
  const aim = goal === undefined ? undefined : Math.min(Math.max(goal, floor ?? 0), ceiling ?? Infinity)
  const minimum = floor ?? (target && aim ? Math.ceil(aim * 0.85) : undefined)
  const maximum = ceiling ?? (aim ? Math.floor(aim * 1.15) : undefined)
  function distance(n: number) {
    if (minimum && n < minimum) return minimum - n
    if (maximum && n > maximum) return n - maximum
    return 0
  }
  return {
    minimum, maximum, aim,
    accepts: (n: number) => distance(n) === 0,
    prefer(n: number, current: number) {
      if (!n || !current) return n > current
      if (floor && (n < floor) !== (current < floor)) return n >= floor
      return distance(n) < distance(current)
    },
  }
}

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
  const versions = [{ content: old.after.content, check: old.check }, ...old.drafts?.filter(draft => !draft.review) ?? []]
  next.drafts = versions.filter((v, i) => v.content !== next.after.content &&
    versions.findIndex(other => other.content === v.content) === i).slice(0, 3)
}
