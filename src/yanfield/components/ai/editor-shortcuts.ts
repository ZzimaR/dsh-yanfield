import type { TaskMode } from "@/lib/ai/agent/mode"
import type { HandOffDetail } from "@/lib/editor/hand-off"
import { t } from "@/lib/i18n/core"
import type { ContextConfig } from "@/lib/types"

export const shortcutLabels = {
  continue: "续写", expand: "扩写", polish: "润色", deai: "去 AI 味",
  diagnose: "诊断", plot: "剧情推演", outline: "章纲",
}

export type EditorShortcut = keyof typeof shortcutLabels

function instruction(key: EditorShortcut) {
  switch (key) {
    case "continue": return t("承接当前章末尾续写约600字，追加到本章，不新建下一章。")
    case "expand": return t("用原文语言扩写当前选中的段落，保持其余正文和人物事实不变。")
    case "polish": return t("用原文语言润色当前选中的段落，保持其余正文和人物事实不变。")
    case "deai": return t("给当前选中的段落去 AI 味，沿用原文语言，只删改生硬叙述，不添加动作或解释，保持其余正文和人物事实不变。")
    case "diagnose": return t("体检当前章节：节奏、冲突、人物一致性与伏笔")
    case "plot": return t("请基于本书总纲、当前卷纲、本章章纲、人物档案与最近正文，推演接下来 3–5 章的剧情走向。要求：每章给出核心冲突、关键转折、伏笔回收/埋设与情绪曲线；只输出规划，不要写正文散文。")
    case "outline": return t("为当前章节生成或补全章纲")
  }
}

export function editorShortcut(key: EditorShortcut, chapterId: string, selected: string): HandOffDetail {
  return {
    reference: { type: "chapter", id: chapterId, label: t("当前章节") },
    taskId: "shortcut-" + key,
    taskLabel: t(shortcutLabels[key]),
    prompt: instruction(key),
    selection: key === "expand" || key === "polish" || key === "deai" ? selected.trim() : undefined,
    autoSend: true,
  }
}

export function shortcutError(detail: Pick<HandOffDetail, "taskId" | "selection">, mode: TaskMode,
  context: Pick<ContextConfig, "includeSelection" | "outlineOnly">, busy: boolean) {
  if (busy) return t("任务仍在运行")
  if (detail.selection !== undefined) {
    if (!detail.selection) return t("先在正文中选中要处理的段落")
    if (context.outlineOnly) return t("请先在上下文中关闭「仅使用章纲」，再修改选中段落。")
    if (!context.includeSelection) return t("请先在上下文中启用选中文本，再修改选中段落。")
    if (mode !== "auto" && mode !== "revise") return t("请切换到「智能协作」或「修订已有正文」，再修改选中段落。")
  }
  if (detail.taskId === "shortcut-continue" && mode !== "auto" && mode !== "draft") {
    return t("请切换到「智能协作」或「续写与新章」，再续写本章。")
  }
}
