import { isChapterOperation, type AgentChange, type AgentRun, type EntityKind, type TaskGoal, type FailedItem } from "./types"

const targets: [EntityKind, RegExp][] = [
  ["blueprint", /章纲|章节大纲|chapter (?:outlines?|blueprints?)/i],
  ["volume-outline", /卷纲|volume outlines?/i],
  ["outline", /总纲|全书大纲|(?:story|book|novel) outline/i],
  ["character", /角色卡|人物卡|角色档案|characters?\b/i],
  ["world", /世界观|设定卡|world (?:settings?|entries|cards?)/i],
  ["location", /地点卡|地点档案|locations?\b/i],
  ["foreshadow", /伏笔|foreshadowing/i],
]
const action = /^(?:请|帮我|再|同时|然后|并且|并|顺便|\s|please\b|then\b|also\b)*(?:新建|新增|更新|补充|整理|生成|起草|创建|修改|同步|写出|添加|写|draft\b|create\b|add\b|update\b|write\b|revise\b)/i
const prose = /^(?:请|帮我|再|同时|然后|并且|并|\s|please\b|then\b|also\b)*(?:续写|扩写|改写|润色|重写|撰写正文|写正文|continue\b|rewrite\b|polish\b|expand\b)/i
const numbers: Record<string, number> = {
  一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
}

const chapterRange = /(?:第\s*|chapters?\s+)(\d{1,4})\s*章?\s*(?:[-–—~至到]|to|through)\s*第?\s*(\d{1,4})(?:章|\b)/i

function quantity(text: string, kind: EntityKind) {
  // A length ("200 characters", "约 180 个汉字") isn't a chapter count.
  const chapter = kind === "chapter" || kind === "blueprint"
  const number = (chapter
    ? /([一两二三四五六七八九十]|\d+)\s*(?:[个份]\s*)?章|\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:new\s+)?chapters?\b/i
    : /([一两二三四五六七八九十]|\d+)\s*(?:张|个(?!\s*(?:汉?字|单?词))|条|份)|\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:new\s+)?(?:characters?|locations?|world|foreshadowing)\b/i
  ).exec(text)
  if (!number || /第\s*$/.test(text.slice(0, number.index))) return 1
  const token = (number[1] ?? number[2]).toLowerCase()
  return numbers[token] ?? Math.min(1000, Math.max(1, Number(token)))
}

// Only concrete deliverables are counted. Analysis and open questions have no mechanical acceptance test.
export function planTask(request: string, chapters: { chapter: { id: string } }[]): TaskGoal[] {
  const goals: TaskGoal[] = []
  const parts = request.split(/[\n;；。]+|[,，]\s*|并且?|以及|\band\b/i)
  for (const part of parts) {
    const label = part.trim().replace(/^(?:[-*]|\d+[.)、])\s*/, "")
    if (!label || label.length > 160 || /不要|不用|无需|禁止|不必|别改|[?？]|do not|don't|without/i.test(label)) continue
    const deliverable = action.test(label) && targets.find(([, pattern]) => pattern.test(label))
    const kind = deliverable ? deliverable[0] : prose.test(label) || /^(?:请)?写.{0,6}章|^(?:draft|write) (?:\w+ )?chapters?\b/i.test(label) ? "chapter" : undefined
    if (!kind) continue
    const range = (kind === "chapter" || kind === "blueprint") && chapterRange.exec(label)
    if (range && +range[1] > 0 && +range[2] >= +range[1]) {
      const expected = +range[2] - +range[1] + 1
      const existing = chapters.slice(+range[1] - 1, +range[2])
      const targets = expected <= 10 && existing.length === expected
        ? existing.map(({ chapter }) => ({ chapterId: chapter.id })) : undefined
      goals.push({ kind, label, expected, targets, done: 0 })
    } else {
      goals.push({ kind, label, expected: quantity(label, kind), done: 0 })
    }
    if (goals.length === 20) break
  }
  return goals.length > 1 || goals.some(goal => goal.expected > 1) ? goals : []
}

export function verifyPlan(run: AgentRun) {
  const pool = run.changes.filter(c => c.state !== "rejected" && c.state !== "reverted" && !c.op && !isChapterOperation(c))
  for (const goal of run.plan ?? []) {
    goal.done = 0
    const named = pool.filter(c => c.kind === goal.kind && c.title && goal.label.includes(c.title))
    for (const candidate of [...named, ...pool.filter(c => !named.includes(c))]) {
      if (candidate.kind !== goal.kind || goal.done === goal.expected) continue
      if (goal.targets && !goal.targets.some(t => t.chapterId === candidate.targetId)) continue
      if (candidate.kind === "chapter" && !candidate.after.content) continue
      pool.splice(pool.indexOf(candidate), 1)
      goal.done++
    }
  }
  return run.plan?.reduce((n, goal) => n + goal.expected - goal.done, 0) ?? 0
}

export function sameItem(a: FailedItem, b: FailedItem) {
  return a.kind === b.kind && a.mode === b.mode && (a.targetId || b.targetId
    ? a.targetId === b.targetId
    : a.title.trim().normalize("NFKC").toLowerCase() === b.title.trim().normalize("NFKC").toLowerCase())
}

export function matchesChange(item: FailedItem, change: AgentChange) {
  return sameItem(item, { kind: change.kind, mode: item.mode, targetId: change.targetId ?? undefined, title: change.title })
}

export function taskMemory(run: AgentRun) {
  return {
    requirements: [...run.requirements ?? [], run.request.slice(0, 500)].slice(-3),
    work: run.plan?.map(({ kind, expected, done }) => ({ kind, expected, done })),
    proposals: run.changes.filter(c => c.state === "pending").slice(-10)
      .map(c => ({ id: c.id, kind: c.kind, title: c.title.slice(0, 80), fields: Object.keys(c.after) })),
  }
}
