import { sameFields } from "./schema"
import type { AgentChange, Fields } from "./types"

// Highlight exceptions and what follows in long reads. These are sentences
// of the page the model can already see, never a separate source of facts.
export function stateExceptions(text: string) {
  const result: string[] = []
  const sentences = text.match(/[^。！？.!?\n]+[。！？.!?]?/gu) ?? []
  for (const [index, sentence] of sentences.entries()) {
    if (!/根本(?:没|不|未)|并(?:没|不|未)|从(?:没|未)|尚未|压根[没不]|\b(?:never|not yet|already|wasn['’]t|hadn['’]t)\b/iu.test(sentence)) continue
    const line = sentence.trim()
    if (line.length > 110 || result.some(s => s.split("\n")[0] === line)) continue
    const next = sentences[index + 1]?.trim()
    const span = next && line.length + next.length <= 110 ? line + "\n" + next : line
    result.push(span)
    if (result.length === 2) break
  }
  return result
}

type Citations = NonNullable<AgentChange["evidence"]>
const question = /[?？][”」』"’']?\s*(?:(?:[^。！？?!.\n]{0,15}问(?:道|了)?|(?:\w+\s+)?asked(?:\s+\w+)?)\s*[。.])?$/iu
const reportsQuestion = /[?？]|问|是否|疑|不详|未知|未明|\b(?:ask\w*|wonder\w*|whether|question\w*|unclear|unknown)\b/iu
const directSpeech = /(?:说|答|回应|表示|喊|问|道|said|replied|answered|asked)[,:，：\s]*[“「"『]([^”」"』\n]{2,800})[”」"』]/giu
const clock = /(?<!\d)(?:[01]?\d|2[0-3])[:：][0-5]\d(?!\d)/g
const times = (s: string) => (s.match(clock) ?? []).map(t => t.replace("：", ":").padStart(5, "0"))

const standaloneQuestion = (quote: string) => question.test(quote) &&
  !/[。！!.]\s*[^\n]*[?？]/u.test(quote) && !quote.includes("\n")
const reply = /回答|答道|答应|点头|摇头|承认|否认|肯定|证实|否定|\b(?:answered|replied|nodded|denied|confirmed)\b|(?:^|[“「"『])\s*(?:是的?|对|嗯+|没(?:有)?|不(?:是)?|是啊|对啊|yes|no|yeah|nope)[\s.,!，。！…”」"』]|^(?:是的?|对|嗯+|没有|不是|yes|no)$/iu

// A second quotation about something else must not turn a direct question
// into an assertion. Limit this to a literal echo of the entire proposition.
function unansweredEcho(value: string, quotes: string[]) {
  const answers = quotes.filter(q => !standaloneQuestion(q))
  if (!answers.length) return true
  if (answers.some(q => reply.test(q))) return false
  const statement = value.toLowerCase()
  return quotes.some(q => {
    if (!standaloneQuestion(q)) return false
    const body = q.match(/(?:^|[“「"『])([^“「"『?？\n]{4,120})[?？]/u)?.[1].trim()
    if (!body) return false
    const claim = body.replace(/[吗呢么吧的啊]$/u, "").toLowerCase()
    if (!/\p{Script=Han}{4}/u.test(claim) && !/\b\w+\s+\w+\s+\w+\b/u.test(claim)) return false
    return statement.includes(claim) && !answers.some(a => a.toLowerCase().includes(claim))
  })
}

// Check the supplied evidence for a single field. An unrelated field or
// another card must not silently supply the missing half of an exchange.
export function citationProblem(value: unknown, quotes: string[]) {
  if (typeof value !== "string" || !quotes.length) return
  if (!reportsQuestion.test(value) && quotes.some(standaloneQuestion) && unansweredEcho(value, quotes)) {
    return "问句不能单独证明结论，请补引回答或保留疑问"
  }
  for (const [, words] of value.matchAll(directSpeech)) {
    if (!quotes.some(q => q.includes(words))) return "直接引语与依据不符，请逐字引用或改用转述"
  }
  const citedTimes = quotes.flatMap(times)
  if (citedTimes.length && times(value).some(t => !citedTimes.includes(t))) {
    return "时刻与引文不符，请核对原文或补充依据"
  }
}

// Field values are replaced wholesale. Keep citations for untouched fields,
// including dependencies on pending prose. A bare rewrite cannot detach one.
export function retainedEvidence(previous: AgentChange, patch: Fields, citations: Citations) {
  return (previous.evidence ?? []).filter(item => {
    const field = item.field
    if (!field || !Object.hasOwn(patch, field)) return true
    const before = previous.after[field]
    const after = patch[field]
    // A new sentence does not invalidate a verbatim earlier sentence or
    // its dependency on a pending draft. Do not duplicate re-sent quotes.
    if (typeof before === "string" && typeof after === "string" && before.trim() &&
        after.length > before.length && after.startsWith(before) &&
        (/[。！？.!?；;\n]$/u.test(before) || /^[。！？.!?；;\n]/u.test(after.slice(before.length)))) {
      return !citations.some(c => c.field === field && c.sourceId === item.sourceId && c.quote === item.quote)
    }
    if (citations.some(c => c.field === field)) return false
    if (sameFields(before, after)) return true
    if (item.candidate) throw new Error("改动依赖待审正文的字段时，请重新引用依据")
    return false
  })
}

// For an explicit request to append information, a replacement that drops
// the entire note should go back to the model before it reaches review.
export function checkNoteAddition(request: string, old: unknown, next: unknown) {
  if (typeof old !== "string" || !old.trim() || typeof next !== "string" || next.includes(old.trim())) return
  if (!/(?:每项|各|逐项)(?:都|再)?(?:加|补|增)|(?:备注|笔记)(?:里|中)?(?:追加|补充|增补)|\b(?:append to|add to) (?:the )?notes?\b/iu.test(request)) return
  if (/替换|改为|改成|清空|删|覆盖|移除|重写|\b(?:replace|delete|clear|remove|rewrite)\b/iu.test(request)) return
  const sentences = old.split(/[。！？；.!?;\n]/u).map(s => s.trim()).filter(Boolean)
  if (sentences.length && !sentences.some(s => next.includes(s))) {
    throw new Error("补充备注时丢失了原有内容，请保留原备注并追加新信息")
  }
}
