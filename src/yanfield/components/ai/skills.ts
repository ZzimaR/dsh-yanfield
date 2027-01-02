"use client";

/**
 * 面板内的「技能」定义（空状态欢迎区与输入框 `/` 快捷菜单共用）。
 *
 * 每个技能对应一个内置预设（lib/defaults.ts 的 BUILTIN_PRESETS），
 * 这里只描述「点击后填入输入框的示例指令」，不是另一套假能力：
 * - imitate → 爆款仿写（开书）
 * - continue → 承接续写（续写并同步）
 * - deai → 去 AI 味
 * - diagnose → 章节体检
 */
import type { ChapterOperation } from "@/lib/ai/agent/chapter-tool";
import type { PromptPreset } from "@/lib/types";

export interface SkillCard {
  feature: PromptPreset["feature"];
  label: string;
  description: string;
  prompt: string;
}

export const SKILL_CARDS: SkillCard[] = [
  {
    feature: "imitate",
    label: "开书（融合仿写）",
    description: "借鉴目标作品的节奏与卖点，先搭一版能用的开篇",
    prompt: "帮我开书：先提炼一个可复用的开篇结构，再按这个结构写一段 300 字左右的开篇。",
  },
  {
    feature: "continue",
    label: "续写并同步",
    description: "接着末段写下去，并把新剧情要点同步给我",
    prompt:
      "接着本章最后一段续写 300 字左右，保持视角与语气一致，结尾留一个钩子；写完后把新增剧情要点同步给我，方便我更新档案。",
  },
  {
    feature: "deai",
    label: "去 AI 味",
    description: "识别套路情绪、对称排比与总结句，保事实与声口做最小改写",
    prompt: "帮我给当前章节去 AI 味：先指出至多三处确实生硬的表达（如情绪贴标签、机械排比或段尾点题），再按最小改动改写，严格保留原事件、数字、人物口吻与自然句子。",
  },
  {
    feature: "diagnose",
    label: "章节诊断",
    description: "从钩子、信息密度、冲突到章末悬念逐项打分",
    prompt:
      "给当前章节做一次体检：开头钩子、信息密度、冲突推进、章末悬念各打分，并列出三处最值得改的地方。",
  },
];

/** 输入框 `/` 快捷菜单的选项（选中后填入 prompt，由作者确认发送） */
export interface SkillOption {
  label: string;
  hint?: string;
  prompt?: string;
  chapterOperation?: ChapterOperation;
  feature?: SkillCard["feature"]
}

export const SKILL_OPTIONS: SkillOption[] = [
  { label: "跨章审稿", hint: "按全书章序只读审稿，每次最多 10 章", prompt: "/review 1-3 检查人物状态与时间线是否一致" },
  { label: "拆章", chapterOperation: "split_chapter", hint: "指定要拆的章节，以及新章从哪段开始" },
  { label: "移动章节", chapterOperation: "move_chapter", hint: "指定要移动的章节，以及放在哪一章的前面或后面" },
  { label: "重命名章节", chapterOperation: "rename_chapter", hint: "指定原章节名和新标题" },
  { label: "删除章节", chapterOperation: "delete_chapter", hint: "指定要删除的整章，审阅后再确认" },
  { label: "合并章节", chapterOperation: "merge_chapters", hint: "指定同一卷中相邻的两章" },
  { label: "跨章移动段落", chapterOperation: "move_chapter_blocks", hint: "指定源章节、要移走的段落和插入位置" },
  { label: "批量整理章节", chapterOperation: "organize_chapters", hint: "一次整理目录、标题、摘要或已拆章的重复章尾" },
  ...SKILL_CARDS.map((skill) => ({ feature: skill.feature, label: skill.label, hint: skill.description, prompt: skill.prompt })),
];
