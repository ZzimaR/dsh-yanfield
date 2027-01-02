export const taskModes = ["auto", "quick", "research", "review", "draft", "revise", "materials", "plan"] as const
export type TaskMode = typeof taskModes[number]

export const modeLabels: Record<TaskMode, string> = {
  auto: "自动选择工具",
  quick: "轻量聊天",
  research: "查证（只读）",
  review: "审稿（只读）",
  draft: "续写与新章",
  revise: "修订已有正文",
  materials: "整理设定卡",
  plan: "编写大纲与章纲",
}
