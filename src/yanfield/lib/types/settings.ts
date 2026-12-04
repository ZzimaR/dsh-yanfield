/**
 * 应用设置与创作统计聚合类型
 */
import type { AgentId, AgentPersonaOverride, ContextConfig, ModelSetting, RagConfig, ThinkingEffort } from "./ai";
import type { Novel } from "./novel";
import type { AiPricing, GoldenSnippet, MemeConfig, StyleDnaConfig } from "./workspace";

export interface AppSettings {
  theme: "light" | "dark" | "system";
  /** 界面字号档位（正文字号见 editorFontSize） */
  uiFont: "standard" | "large" | "xlarge";
  editorFontSize: number;
  editorLineHeight: number;
  proseFont: "serif" | "sans";
  firstLineIndent: boolean;
  autoSave: boolean;
  autoSaveDelayMs: number;
  typewriterMode: boolean;
  focusMode: boolean;
  /** 编辑显示：底部状态栏 */
  showStatusBar: boolean;
  /** 正文内联提示（AI 建议、字数/节奏提示等） */
  showInlineHints: boolean;
  /** 界面动效（关闭后减少过渡/动画） */
  motionEnabled: boolean;
  /** 正文字重：300 / 400 / 500 / 600 */
  editorFontWeight: number;
  /** 正文字间距（em） */
  editorLetterSpacing: number;
  /** 段落间距（px） */
  paragraphSpacing: number;
  /** 正文左右页边距（px） */
  pagePaddingX: number;
  /** 正文上下页边距（px） */
  pagePaddingY: number;
  /** 正文最大行宽（px；0 = 自适应容器） */
  maxContentWidth: number;
  defaultContext: ContextConfig;
  dailyWordGoal: number;
  /** 双模型分工：对话/大纲模型 vs 正文模型 */
  models: ModelSetting;
  modelThinking?: Record<string, "default" | "off" | ThinkingEffort>;
  /** 自定义智能体人设（AGENTS 里 id=custom 时使用） */
  customAgent: { name: string; role: string; persona: string; greeting: string };
  /**
   * 设置「智能体」分组里对内置智能体人设的覆盖。
   * 缺省 / 空字符串字段沿用内置默认；自定义智能体只有 instructions 存这里。
   */
  agentOverrides: Partial<Record<AgentId, AgentPersonaOverride>>;
  /** 费用估算单价，人民币 / 百万 tokens。缓存单价缺失代表未知，不假设免费。 */
  aiPricing: AiPricing;
  /** 独立版/桌面版首次运行向导是否已完成（插件模式不使用）。 */
  standaloneSetupCompleted: boolean;
  /** 本地语义检索（独立 embedding 服务，索引时才会发送正文片段）。 */
  rag: RagConfig;
  /** 全局文风 DNA 与私有金句库。 */
  styleDna: StyleDnaConfig;
  goldenSnippets: GoldenSnippet[];
  /** 热梗模块（默认关闭）。 */
  memes: MemeConfig;
  /** 离章自动触发记忆抽取（默认 false；即使开启也受 150 字净改动阈值节流）。 */
  memoryAutoExtractOnLeave?: boolean;
  /** 记忆自动抽取最小净改动字符阈值（默认 150，范围 50..2000）。 */
  memoryAutoExtractMinCharDelta?: number;
}

export interface DashboardStats {
  totalWords: number;
  todayWords: number;
  weekWords: number;
  novelCount: number;
  chapterCount: number;
  doneChapters: number;
  aiCalls: number;
  aiTokens: number;
  aiPromptTokens: number;
  aiCompletionTokens: number;
  aiCachedInputTokens?: number;
  aiCacheReportedInputTokens?: number;
  todayCachedInputTokens?: number;
  todayCacheReportedInputTokens?: number;
  todayAiCalls: number;
  todayPromptTokens: number;
  todayCompletionTokens: number;
  /** 费用单价随统计一起下发，避免客户端设置未加载时「有 token 没有费用」。 */
  aiPricing: AiPricing;
  streakDays: number;
  recentNovels: Pick<Novel, "id" | "title" | "genre" | "coverKey" | "updatedAt" | "wordGoal">[];
  daily: { date: string; words: number; aiTokens: number }[];
}

export interface NovelWritingStats {
  novelId: string;
  generatedAt: string;
  timeZone: "UTC";
  range: { days: number; endDay: string };
  totalWords: number;
  todayWords: number;
  weekWords: number;
  monthWords: number;
  recordedWords: number;
  currentStreak: number;
  daily: { date: string; words: number }[];
  weekly: { start: string; end: string; words: number; activeDays: number }[];
  summary: {
    totalWords: number;
    activeDays: number;
    averagePerCalendarDay: number;
    averagePerActiveDay: number;
    longestStreak: number;
    bestDay: { date: string; words: number } | null;
  };
  chapters: Array<{ id: string; title: string; volumeTitle: string; order: number; wordCount: number; status: string }>;
  distribution: {
    count: number;
    totalWords: number;
    averageWords: number;
    medianWords: number;
    minWords: number;
    maxWords: number;
    shortCount: number;
    longCount: number;
    statusCounts: Record<string, number>;
  };
  goal: {
    targetWords: number;
    dailyTargetWords: number;
    todayWords: number;
    dailyPercent: number;
    totalPercent: number;
    remainingWords: number;
    estimatedDaysRemaining: number | null;
    estimatedCompletionDate: string | null;
  };
}
