/**
 * Local fiction craft signals and edit-boundary verification.
 *
 * Pure helpers (safe for both host and browser bundles). Separates narrative
 * prose from quoted dialogue so character speech quirks, colloquialisms, and
 * intentional repetition are never misread as mechanical AI narration.
 */
import { styleSample } from "./style-sample"

export type CraftSignalKind =
  | "staged-emotion"
  | "symmetric-frame"
  | "thematic-wrapup"
  | "translationese"
  | "uniform-cadence"

export interface CraftSignal {
  kind: CraftSignalKind
  count: number
  examples: string[]
}

export interface ProseCraftReport {
  signals: CraftSignal[]
  narrationSentences: number
  dialogueShare: number
  sentenceSpread: number | null
}

export interface CraftGuidance {
  signals: Array<{ kind: CraftSignalKind; count: number; note: string; examples: string[] }>
  boundaries: string
}

export interface PreservationReport {
  beforeSignals: number
  afterSignals: number
  reduced: boolean
  missingNumbers: string[]
  dialogueBefore: number
  dialogueAfter: number
}

const QUOTE_PATTERN = /“[^”\n]*”|「[^」\n]*」|『[^』\n]*』|"[^"\n]*"/g

interface RuleSpec {
  kind: Exclude<CraftSignalKind, "uniform-cadence">
  patterns: RegExp[]
  minHits: number
}

const RULES: RuleSpec[] = [
  {
    kind: "staged-emotion",
    minHits: 1,
    patterns: [
      /空气(?:仿佛|似乎)?凝固/g,
      /(?:心中|心里|心头)(?:五味杂陈|百感交集|涌起一阵|泛起一阵|一震|猛地一沉)/g,
      /(?:眼中|眼底|眸中)(?:闪过|掠过)(?:一丝|一抹|一道)[^，。！？\n]{1,10}/g,
      /一丝(?:不易察觉|难以言喻|莫名|复杂)的/g,
      /不由自主地(?:攥紧|握紧|颤抖|停下|陷入)/g,
      /难以言喻的(?:情绪|感觉|氛围|压抑)/g,
      /\b(?:a wave of|a flicker of|couldn['’]t help but|hung heavy in the air|sent a shiver down|an unspoken (?:tension|weight|understanding))\b/gi,
    ],
  },
  {
    kind: "symmetric-frame",
    minHits: 1,
    patterns: [
      /不仅[^，。！？\n]{2,24}[，,]\s*(?:更|而且|还)/g,
      /不是[^，。！？\n]{2,20}[，,]\s*而是/g,
      /表面(?:上)?(?:看|显得)?[^，。！？\n]{2,18}[，,]\s*(?:实则|背后|其实)/g,
      /看似[^，。！？\n]{2,18}[，,]\s*(?:实则|却|其实)/g,
      /\bnot only\b[^.!?\n]{3,60}\bbut (?:also\b)?/gi,
      /\bit wasn['’]t just\b[^.!?\n]{3,60}\bit was\b/gi,
    ],
  },
  {
    kind: "thematic-wrapup",
    minHits: 1,
    patterns: [
      /(?:或许|也许)[，,]?\s*这就是[^。！？\n]{2,28}[。！]?$/gm,
      /这一刻[，,]?\s*[他她它我][^。！？\n]{0,12}(?:终于明白|忽然明白|彻底明白|意识到)/gm,
      /命运的齿轮(?:悄然|开始|在这一刻)/g,
      /(?:在某种意义上|归根结底)[，,]/g,
      /\b(?:in that moment,\s+(?:he|she|they|i)\s+(?:finally\s+)?realized|perhaps that was what|a quiet testament to|at its core)\b/gi,
    ],
  },
  {
    kind: "translationese",
    minHits: 2,
    patterns: [
      /进行(?:了)?(?:一番|一次|深入|仔细)/g,
      /给予(?:了)?[^，。！？\n]{1,10}(?:回应|支持|肯定|一击)/g,
      /令[他她我][^，。！？\n]{0,4}感到(?:一阵|十分|格外|无比)/g,
      /显得格外(?:安静|冷清|刺眼|沉重|突兀)/g,
      /\b(?:it is worth noting|served as a (?:stark )?reminder|in a manner that)\b/gi,
    ],
  },
]

function stripDialogue(text: string): string {
  return text.replace(QUOTE_PATTERN, " ")
}

function unitLength(sentence: string): number {
  return sentence.match(/\p{Script=Han}|[\p{Script=Latin}\p{N}]+|[\p{L}]/gu)?.length ?? 0
}

function splitNarrationSentences(narration: string): string[] {
  return narration
    .split(/[\n。！？.!?…]+/)
    .map(part => part.trim())
    .filter(part => unitLength(part) >= 2)
}

function collectRuleMatches(narration: string, rule: RuleSpec): CraftSignal | null {
  const examples: string[] = []
  let count = 0
  for (const pattern of rule.patterns) {
    pattern.lastIndex = 0
    for (const match of narration.matchAll(pattern)) {
      count++
      const snippet = match[0].trim().slice(0, 48)
      if (snippet && !examples.includes(snippet) && examples.length < 3) {
        examples.push(snippet)
      }
    }
  }
  if (count < rule.minHits) return null
  return { kind: rule.kind, count, examples }
}

export function analyzeProseCraft(text: string): ProseCraftReport {
  const cleaned = text.trim()
  if (!cleaned) {
    return { signals: [], narrationSentences: 0, dialogueShare: 0, sentenceSpread: null }
  }
  const sample = styleSample(cleaned)
  const narration = stripDialogue(cleaned)
  const sentences = splitNarrationSentences(narration)
  const signals: CraftSignal[] = []

  for (const rule of RULES) {
    const found = collectRuleMatches(narration, rule)
    if (found) signals.push(found)
  }

  let sentenceSpread: number | null = null
  if (sentences.length >= 6) {
    const lengths = sentences.map(unitLength).sort((a, b) => a - b)
    const q1 = lengths[Math.floor(lengths.length / 4)]
    const q3 = lengths[Math.floor((lengths.length * 3) / 4)]
    const mean = lengths.reduce((sum, n) => sum + n, 0) / lengths.length
    sentenceSpread = q3 - q1
    const isMostlyCjk = (narration.match(/\p{Script=Han}/gu)?.length ?? 0) > narration.length * 0.25
    const flatLimit = isMostlyCjk ? 3 : 2
    const minMean = isMostlyCjk ? 12 : 9
    if (sentenceSpread <= flatLimit && mean >= minMean) {
      signals.push({
        kind: "uniform-cadence",
        count: sentences.length,
        examples: [`IQR ${q1}-${q3} (avg ${Math.round(mean)})`],
      })
    }
  }

  return {
    signals,
    narrationSentences: sentences.length,
    dialogueShare: sample?.dialogue ?? 0,
    sentenceSpread,
  }
}

const SIGNAL_NOTES: Record<"zh" | "en", Record<CraftSignalKind, string>> = {
  zh: {
    "staged-emotion": "存在情绪贴标签或可互换的套路反应，可改为贴合人物处境的具体动作、停顿或物件细节",
    "symmetric-frame": "叙述句出现较整齐的对称/转折骨架，如非有意修辞可打散为自然口吻",
    "thematic-wrapup": "段尾出现替读者点题或总结升华的句子，若删去不影响事件与语气可直接裁掉",
    translationese: "存在偏书面/翻译腔的动作外壳，可让具体动词直接落到对象上",
    "uniform-cadence": "连续多句叙事长度过于整齐，可按场景松紧自然拉出长短变化",
  },
  en: {
    "staged-emotion": "Stock emotion labels or interchangeable reactions appear in narration; ground them in character-specific action or cut filler",
    "symmetric-frame": "Synthetic contrast or symmetrical framing appears in narration; loosen unless the cadence is deliberate",
    "thematic-wrapup": "Paragraph-end moralizing or summary lines appear; cut if events and subtext already carry the point",
    translationese: "Padded passive or nominalized syntax hides concrete verbs; tighten to direct action",
    "uniform-cadence": "Narration sentences march at a uniform length; vary beat length naturally with the scene",
  },
}

const BOUNDARIES: Record<"zh" | "en", string> = {
  zh: "只调整确实生硬的叙述句，自然句子保持原样。严守事实边界：不新增情节、背景或因果拔高；保持人物动作对象、数字/物件、时序与否定关系不变；保留对话口癖、口语、幽默与有意重复。",
  en: "Only rework genuinely stiff narration; leave natural lines intact. Keep every fact, actor/target, number, sequence, and negation unchanged; invent no new events or backstory; preserve dialogue voice, colloquialisms, irony, and purposeful repetition.",
}

export function formatCraftGuidance(report: ProseCraftReport, locale: "zh" | "en" = "zh"): CraftGuidance | undefined {
  if (!report.signals.length) return undefined
  const notes = SIGNAL_NOTES[locale]
  return {
    signals: report.signals.map(signal => ({
      kind: signal.kind,
      count: signal.count,
      note: notes[signal.kind],
      examples: signal.examples,
    })),
    boundaries: BOUNDARIES[locale],
  }
}

function extractAnchors(text: string): string[] {
  const found = text.match(/\d+(?:[:：.]\d+)?/g) ?? []
  return [...new Set(found)]
}

export function checkEditPreservation(original: string, revised: string): PreservationReport {
  const before = analyzeProseCraft(original)
  const after = analyzeProseCraft(revised)
  const beforeCount = before.signals.reduce((sum, s) => sum + s.count, 0)
  const afterCount = after.signals.reduce((sum, s) => sum + s.count, 0)
  const missingNumbers = extractAnchors(original).filter(token => !revised.includes(token))
  const dialogueBefore = original.match(QUOTE_PATTERN)?.length ?? 0
  const dialogueAfter = revised.match(QUOTE_PATTERN)?.length ?? 0
  return {
    beforeSignals: beforeCount,
    afterSignals: afterCount,
    reduced: afterCount < beforeCount,
    missingNumbers,
    dialogueBefore,
    dialogueAfter,
  }
}
