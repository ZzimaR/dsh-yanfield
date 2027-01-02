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

interface EditAnchors {
  missingNumbers: string[]
  addedNumbers: string[]
  dialogueBefore: number
  dialogueAfter: number
  dialogueChanged: boolean
}

export interface PreservationReport extends EditAnchors {
  beforeSignals: number
  afterSignals: number
  reduced: boolean
}

// In single-quoted dialogue, the apostrophe in "don't" or "don’t" is not a delimiter.
const QUOTE_PATTERN = /“[^“”\n]*”|「[^「」\n]*」|『[^『』\n]*』|"[^"\n]*"|‘(?:[^‘’\n]|’(?=\p{Script=Latin}))*’(?!\p{Script=Latin})|(?<!\p{Script=Latin})'(?:[^'\n]|'(?=\p{Script=Latin}))*'(?!\p{Script=Latin})/gu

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
      /这一刻[，,]?\s*[他她它我][^。！？\n]{0,12}(?:终于明白|忽然明白|彻底明白|才明白|意识到)/gm,
      /命运的齿轮(?:悄然|开始|在这一刻)/g,
      /(?:在某种意义上|归根结底)[，,]/g,
      /不是不(?:想|愿|敢|肯)[^，。！？\n]{1,26}[，,]\s*而是(?:不愿|不敢|不想|害怕|怕)/g,
      /\bnot that (?:he|she|i|they) (?:didn['’]t|did not) want to\b[^.!?\n]{1,48}\b(?:afraid|scared|feared)\b/gi,
      /(?:这句(?:话)?|这(?:一)?(?:句话|举动|动作)|这个动作)(?:也|就|其实|已经|无声地|恰恰){0,2}(?:说明了|道出了|意味着|传达了|表明了)/g,
      /(?:一切|千言万语)(?:都)?尽在不言中/g,
      /\b(?:in that moment,\s+(?:he|she|they|i)\s+(?:finally\s+)?realized|perhaps that was what|a quiet testament to|at its core)\b/gi,
      /\b(?:that (?:simple |small )?gesture (?:said it all|spoke volumes)|those (?:few )?words (?:said it all|spoke volumes))\b/gi,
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
    "staged-emotion": "存在情绪贴标签或可互换的套路反应，优先删去多余解释，保留原有动作和物件细节，不另编反应",
    "symmetric-frame": "叙述句出现较整齐的对称/转折骨架，如非有意修辞可打散为自然口吻",
    "thematic-wrapup": "检查是否把刚才的动作或对白又解释一遍。只删重复解说，保留首次交代的事实、人物误解和反讽",
    translationese: "存在偏书面/翻译腔的动作外壳，可让具体动词直接落到对象上",
    "uniform-cadence": "连续多句叙事长度过于整齐，可按场景松紧自然拉出长短变化",
  },
  en: {
    "staged-emotion": "Stock emotion labels or interchangeable reactions appear in narration; cut filler and keep the existing actions without inventing reactions",
    "symmetric-frame": "Synthetic contrast or symmetrical framing appears in narration; loosen unless the cadence is deliberate",
    "thematic-wrapup": "Check for narration explaining a gesture or line a second time. Cut redundant commentary while keeping new facts, misunderstandings and irony.",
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

const NUMBER_PATTERN = /[+−-]?\p{Nd}+(?:,\p{Nd}{3})*(?:[:：.．]\p{Nd}+)*[%％]?/gu

/** Compare complete tokens and their multiplicity, including additions. */
export function compareEditAnchors(original: string, revised: string): EditAnchors {
  const counts = new Map<string, number>()
  for (const token of original.match(NUMBER_PATTERN) ?? []) counts.set(token, (counts.get(token) ?? 0) + 1)
  for (const token of revised.match(NUMBER_PATTERN) ?? []) counts.set(token, (counts.get(token) ?? 0) - 1)
  const missingNumbers: string[] = []
  const addedNumbers: string[] = []
  for (const [token, delta] of counts) {
    if (delta > 0) missingNumbers.push(token)
    if (delta < 0) addedNumbers.push(token)
  }
  const before = original.match(QUOTE_PATTERN) ?? []
  const after = revised.match(QUOTE_PATTERN) ?? []
  return {
    missingNumbers, addedNumbers,
    dialogueBefore: before.length,
    dialogueAfter: after.length,
    dialogueChanged: before.length !== after.length || before.some((quote, i) => quote !== after[i]),
  }
}

// Only the explicit selection shortcut uses this veto. Do not apply it to
// free-form edits where the author might actually ask to change a fact.
function concreteActions(text: string) {
  const narration = stripDialogue(text)
  // Restrict polarity checks to physical acts. Removing "不由自主地",
  // "couldn't help but", or a moral framed as a contrast is a valid edit.
  const zh = narration.match(/(?:没(?:有)?|未曾?|不(?:曾|肯)?)(?:再|敢|去|能)?(?:把[^，。！？；\n]{1,24}?)?(?=接|递|拿|交|给|还|收|付|送|碰|签|放|开|关(?!系)|走|进|出|动(?!声色)|答|说|看|听|抬|伸|握|推|拉|转身)/gu)
  const en = narration.match(/\b(?:never|(?:did|does|do|would|could|had|has|have)(?:n['’]t| not)|can(?:['’]t| ?not))\s+(?:\w+ly\s+)?(?:give|gave|take|took|accept|hand|pass|receive|touch|sign|pay|open|close|leave|left|enter|move|turn|say|said|answer|hear|see|look|hold|return|reach)\w*\b/gi)
  // Compare only explicit handoffs. The object may be shortened or replaced
  // with a pronoun without changing who gave it to whom.
  const handoffs = [...narration.matchAll(/([我你他她])[^，。！？；\n]{0,32}?(?:交给|递给|还给|送给|传给|塞给|留给)([我你他她])|\b(i|you|he|she|they|we)\s+(?:gave|handed|passed|returned|sent|offered)\s+(?:[^,.!?;\n]{1,60}?\s+to\s+)?(me|you|him|her|them|us)\b/giu)]
    .map(m => (m[1] ?? m[3]).toLowerCase() + ">" + (m[2] ?? m[4]).toLowerCase())
  const hands = narration.match(/[左右]手|\b(?:left|right) hand\b/gi)?.map(s => s.toLowerCase()) ?? []
  return { negatives: (zh?.length ?? 0) + (en?.length ?? 0), handoffs, hands }
}

function speakers(text: string) {
  return [...text.matchAll(QUOTE_PATTERN)].map(({ 0: quote, index }) => {
    const before = text.slice(Math.max(0, index - 32), index)
    const after = text.slice(index + quote.length, index + quote.length + 32)
    const tag = /(?:^|[，。！？；\s])([\p{Script=Han}]{1,4}?)(?:(?:轻|低|大|小|高)声|笑着|又|忙)?(?:说|问|答|道)[：，:]?\s*$/u.exec(before)
      ?? /^\s*([\p{Script=Han}]{1,4}?)(?:(?:轻|低|大|小|高)声|笑着|又|忙)?(?:说|问|答|道)(?=$|[，。！？；\s])/u.exec(after)
      ?? /\b([a-z]+) (?:[a-z]+ly )?(?:said|asked|replied)[,:]?\s*$/i.exec(before)
      ?? /^\s*([a-z]+) (?:[a-z]+ly )?(?:said|asked|replied)\b/i.exec(after)
    return tag?.[1].toLowerCase()
  })
}

// Written quantities often carry the only fact in a sentence of commentary.
// Match units, not standalone numerals in idioms such as “一时” or “万一”.
const WRITTEN_AMOUNT = /[零〇一二三四五六七八九十百千万两]{1,12}(?:年(?!轻|级)|个月|星期|小时|分钟|秒钟|岁|张|份|封|页|公里|公斤|元)|\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|(?:twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety)(?:[- ](?:one|two|three|four|five|six|seven|eight|nine))?)[ -](?:years?|months?|weeks?|days?|hours?|minutes?|seconds?|miles?|pounds?|dollars?)\b/giu

export function writtenAmounts(text: string) {
  return text.match(WRITTEN_AMOUNT) ?? []
}

// The narrator may comment on someone else's desire. Dropping the
// commentary must not make the narrator the new subject of that desire.
function changedSubject(original: string, revised: string) {
  const actors = (text: string) => [...text.matchAll(/([我你他她])(想要|希望|想找|要的|等的|找的|等了)|\b(i|you|he|she|we|they)\s+(wanted|needed|hoped|waited)\b/giu)]
    .map(m => [(m[1] ?? m[3]).toLowerCase(), (m[2] ?? m[4]).toLowerCase()])
  const before = actors(original)
  return before.length && actors(revised).some(([who, verb]) =>
    before.some(([actor, action]) => action === verb && actor !== who) &&
    !before.some(([actor, action]) => action === verb && actor === who))
}

export function deaiBoundaryChanged(original: string, revised: string): boolean {
  if (original === revised) return false
  const different = (a: string[], b: string[]) => a.length !== b.length || a.some((s, i) => s !== b[i])
  if (different(original.match(NUMBER_PATTERN) ?? [], revised.match(NUMBER_PATTERN) ?? [])) return true
  const quantities = writtenAmounts(original)
  if (different(quantities, writtenAmounts(revised))) return true
  if (quantities.length) {
    // A duration severed from its predicate no longer conveys the same fact.
    // Leave deliberately isolated beats in the original alone.
    const units = new Set(quantities)
    const isolated = (text: string) => text.split(/[。！？.!?\n]+/u).filter(s => {
      // A bare timing predicate can attach to the previous paragraph's
      // subject when the edit also removed the event that it qualifies.
      const rest = s.trim().replace(/^(?:已经|整整|足足)?(?:迟到|晚|耽误|推迟|延误|提前|拖延|相隔|耗时|持续)(?:了)?/u, "")
      return units.has(rest)
    }).length
    if (isolated(revised) > isolated(original)) return true
  }
  const quotes = original.match(QUOTE_PATTERN) ?? []
  if (different(quotes, revised.match(QUOTE_PATTERN) ?? [])) return true
  if (quotes.length) {
    const next = speakers(revised)
    if (speakers(original).some((who, i) => who && next[i] && who !== next[i])) return true
  }
  // "Not unwilling" is not the same as "eager". A redundant explanation
  // may be removed as a unit, but don't let an edit assert the opposite.
  if (revised && /不是不(?:愿|想|敢|肯)/.test(stripDialogue(original)) &&
      !/不是不(?:愿|想|敢|肯)/.test(stripDialogue(revised))) return true
  if (changedSubject(stripDialogue(original), stripDialogue(revised))) return true
  const a = concreteActions(original)
  const b = concreteActions(revised)
  return a.negatives !== b.negatives || different(a.handoffs, b.handoffs) || different(a.hands, b.hands)
}

export function checkEditPreservation(original: string, revised: string): PreservationReport {
  const before = analyzeProseCraft(original)
  const after = analyzeProseCraft(revised)
  const beforeCount = before.signals.reduce((sum, s) => sum + s.count, 0)
  const afterCount = after.signals.reduce((sum, s) => sum + s.count, 0)
  return {
    beforeSignals: beforeCount,
    afterSignals: afterCount,
    reduced: afterCount < beforeCount,
    ...compareEditAnchors(original, revised),
  }
}
