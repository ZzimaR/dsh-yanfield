import { stripHtml } from "@/lib/ui/cn"
import { isChapterOperation, type AgentChange, type DraftCheck } from "./types"
import { sameFields } from "./schema"

// Approximate targets and hard floors are different contracts. An explicit
// minimum takes precedence over the tolerance on an approximate target.
export function explicitRange(request: string) {
  const match = request.match(/(\d{1,5})\s*(?:至|到|[-–—~]|to)\s*(\d{1,5})\s*(?:个?汉?字|words?|characters?)/i)
  if (match && +match[1] > 0 && +match[1] <= +match[2]) return { min: +match[1], max: +match[2] }
}

export function lengthGoal(target?: number, floor?: number, range?: ReturnType<typeof explicitRange>) {
  if (range) {
    floor = range.min
    target = Math.round((floor + range.max) / 2)
  }
  const minimum = floor ?? (target ? Math.ceil(target * 0.85) : undefined)
  const aim = target ? Math.max(target, floor ?? 0) : undefined
  const maximum = range?.max ?? (aim ? Math.floor(aim * 1.15) : undefined)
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
  const ending = request.match(/(?:最后一句(?:必须)?(?:是|为)|结尾(?:必须)?(?:是|为)|end with|last sentence must be)\s*[：:]?\s*[“「"]([^”」"\n]{1,160})[”」"]/i)?.[1]
  const exclusions = [...request.matchAll(/(?:不用|禁用|不要使用|不得出现|avoid|do not use)\s*((?:[“「"][^”」"\n]{1,60}[”」"][、,，\s]*)+)/gi)]
    .flatMap(group => [...group[1].matchAll(/[“「"]([^”」"\n]+)[”」"]/g)].map(match => match[1]))
  return {
    ending: ending && !after.trimEnd().endsWith(ending) ? ending : undefined,
    generated, minimum,
    duplicate: duplicate?.[0].slice(0, 60),
    forbidden: [...new Set([...forbidden, ...exclusions])].filter(word => word && after.split(word).length > before.split(word).length).slice(0, 5),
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
