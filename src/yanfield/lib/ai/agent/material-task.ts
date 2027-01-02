import type { AgentRequest, AgentRun, AgentStep, EntityKind, Fields } from "./types"
import type { Workspace } from "./workspace"
import { cardKinds } from "./tools"
import { estimateTokens, uid } from "@/lib/ui/cn"

type MaterialKind = Exclude<EntityKind, "chapter">
const kinds: Record<MaterialKind, RegExp> = {
  outline: /总纲|全书大纲|\b(?:novel|book|story) outline/i,
  "volume-outline": /卷纲|分卷大纲|\bvolume outline/i,
  blueprint: /章纲|章节大纲|\bchapter (?:outline|plan|blueprint)/i,
  character: /人物卡|角色卡|人物档案|角色档案|\bcharacter (?:card|profile)/i,
  world: /世界观|设定卡|制度卡|规则卡|\bworld (?:card|setting|rule|entry)/i,
  location: /地点卡|地点档案|场景卡|\blocation (?:card|profile|entry)/i,
  foreshadow: /伏笔|\bforeshadow/i,
}

// Narrow the catalog only for an explicit notes-only request. Mixed tasks,
// pasted excerpts and ambiguous follow-ups keep the general tool loop.
export function materialTask(request: AgentRequest) {
  if ((request.taskMode ?? "auto") !== "auto" || request.chapterOperation || request.revision || request.audit ||
    request.continuesCandidate || request.retryFailed || request.writingPreset || request.context?.outlineOnly ||
    request.selection || request.snapshot || request.mentions?.length) return
  const text = request.message.trim()
  if (text.length > 1200 || /[“”「」"`]|标题|章名|章题|章节?摘要|目录|插入|挪到|换卷|新开|续写|扩写|改写|润色|重写|试写|拆章|分章|并章|合并|重命名|改名|移动|调序|排序|删|移除|新建.{0,4}章(?!纲)|写.{0,3}新章|\b(?:title|summary|rearrange|insert|rewrite|draft|continue|append|reorder|generate prose|merge|move|split|rename|delete|remove|polish|expand)\b/i.test(text)) return
  const notesOnly = /(?:不(?:要|用|得|需)?|别|无需)(?:修改|改动|改|动|写入|写|碰|更改|调整)(?:任何|原有|已有)?正文(?=$|[，。；、！\s,.])|\b(?:without (?:editing|changing|modifying|touching)|(?:do not|don't) (?:edit|change|modify|touch)) (?:the )?(?:prose|manuscript|chapter text)\b/i
  if (!notesOnly.test(text) || !/整理|建|更新|生成|修改|补充|\b(?:create|add|update|organize|revise)\b/i.test(text.replace(notesOnly, ""))) return
  const requested = (Object.keys(kinds) as MaterialKind[]).filter(kind => kinds[kind].test(text))
  if (requested.length < 2) return
  const allowReads = !/(?:不|别|勿|无需|禁止).{0,5}(?:读|看|查|用|取|参考|引用)|(?:只|仅|限).{0,4}(?:读|看|查|参考|引用)|部分|节选|片段|开头|结尾|读到|(?:前|后|第|仅|限|只)\s*[一二三四五六七八九十百千万两几\d]+\s*(?:段|行|句|字|页|节)|\b(?:only|except|just|until|up to|paragraph|excerpt|lines?|(?:avoid|skip|don't|do not|without) (?:read|search|us|consult)\w*)\b/i.test(text)
  const current = allowReads && /^(?:请|帮我|先|请先)?(?:读|阅读|通读)(?:当前章(?:节)?|本章)(?=[，。；、\s])|^(?:please )?(?:first )?read (?:the )?(?:current|active) chapter\b/i.test(text)
  const previous = allowReads && /^(?:请|帮我|只|请只)?(?:修改|更新|补充)(?:刚才|上轮|上一轮|之前)(?:的)?(?:全部|所有|这|那)?(?:[一二三四五六七八九十两\d]+项)?(?:资料|卡片|设定)|^(?:please )?(?:update|revise) (?:all )?(?:the )?(?:previous|last) (?:notes|cards|materials)\b/i.test(text)
  const checkCards = allowReads && /创建|新建|建卡|\bcreate\b/i.test(text)
  return { requested, current, previous, checkCards }
}

export function primeMaterials(task: NonNullable<ReturnType<typeof materialTask>>, workspace: Workspace,
  run: AgentRun, previous: AgentRun | undefined, budget: number) {
  const active = workspace.activeChapter
  if (!active || budget < 1024 || (!task.current && !task.previous && !task.checkCards)) return
  const emptyCardKinds: string[] = []
  const reads: Fields[] = []
  const targets: NonNullable<AgentStep["targets"]> = []
  let room = Math.min(4000, Math.floor(budget / 3))
  const include = (kind: MaterialKind, id: string) => {
    const note = workspace.primeMaterial(kind, id, room)
    if (!note) return
    room -= estimateTokens(JSON.stringify(note)) + 4
    reads.push(note)
    targets.push({ kind, id, title: String(note.title || note.name || workspace.outlineTitle(kind, id)) })
  }
  if (task.previous && previous && run.sessionId && previous.sessionId === run.sessionId &&
      previous.chapterId === active.id && previous.changes.length <= 12 &&
      previous.changes.every(item => item.state === "applied" && !item.op && item.kind !== "chapter")) {
    // Re-read current visible rows, never replay an earlier saved snapshot.
    for (const item of previous.changes) {
      if (item.kind !== "chapter" && item.appliedId && task.requested.includes(item.kind)) include(item.kind, item.appliedId)
    }
  } else if (!task.previous) {
    // The book outline has a single owner even when the source spans several
    // chapters. Do not infer the volume or chapter from the open editor.
    if (task.requested.includes("outline")) include("outline", run.novelId)
    if (task.current && task.requested.includes("volume-outline") && active.volumeId) include("volume-outline", active.volumeId)
    if (task.current && task.requested.includes("blueprint")) include("blueprint", active.id)
  }
  if (task.checkCards && !task.previous) {
    for (const kind of cardKinds) {
      if (task.requested.includes(kind) && workspace.enabled(kind) && !workspace.cards(kind).length) emptyCardKinds.push(kind)
    }
  }
  if (!reads.length && !emptyCardKinds.length) return
  if (targets.length) run.steps.push({ id: uid("step"), tool: "read", label: "读取材料", status: "complete", detail: "", targets })
  return { reads, emptyCardKinds }
}
