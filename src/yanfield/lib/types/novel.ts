/**
 * 作品 / 卷 / 章 / 三级大纲 基础领域类型
 */

export type ID = string;

/* ============================== 作品 / 卷 / 章 ============================== */

export type NovelStatus = "draft" | "serializing" | "completed" | "archived";

export interface Novel {
  id: ID;
  title: string;
  subtitle: string;
  author: string;
  genre: string;
  tags: string[];
  synopsis: string;
  /** 占位封面样式：预设渐变 key */
  coverKey: string;
  status: NovelStatus;
  /** 目标总字数 */
  wordGoal: number;
  targetChapters: number;
  /** 文风指南：叙述视角、语言风格、禁用词等，会进入 AI 上下文 */
  styleGuide: string;
  pov: string;
  forbiddenWords: string[];
  /** 主要角色速览（用于 AI 上文摘要，也可从 characters 生成） */
  createdAt: string;
  updatedAt: string;
  lastOpenedAt: string | null;
}

export interface Volume {
  id: ID;
  novelId: ID;
  title: string;
  summary: string;
  orderIndex: number;
  createdAt: string;
  updatedAt: string;
}

export type ChapterStatus = "draft" | "revising" | "done";

export interface Chapter {
  id: ID;
  novelId: ID;
  volumeId: ID | null;
  title: string;
  /** 正文 HTML（Tiptap 序列化） */
  content: string;
  /** 本章摘要（作者或 AI 生成，进入后文上下文） */
  summary: string;
  status: ChapterStatus;
  orderIndex: number;
  wordCount: number;
  /** 备注：本章要写什么、修改待办 */
  notes: string;
  createdAt: string;
  updatedAt: string;
}

export type ChapterSummary = Omit<Chapter, "content">;

/** 章节级不可变金句。与 settings.goldenSnippets（文风参考）分开。 */
export interface ChapterLock {
  id: ID;
  novelId: ID;
  chapterId: ID;
  /** 原文纯文本，不含 HTML。 */
  quote: string;
  /** sha256(normalize(quote))，用于章节内去重。 */
  quoteHash: string;
  /** 原句前 12 字，用于同句多次出现时消歧。 */
  prefix: string;
  /** 原句后 12 字，用于同句多次出现时消歧。 */
  suffix: string;
  /** 创建时原句在章内是否出现多次；true 时必须用 prefix/suffix 定位。 */
  ambiguous: boolean;
  /** 相对 normalizeManuscript(chapter.content) 的偏移。 */
  startOffset: number;
  endOffset: number;
  /** 锁定时的整章文本哈希；用于识别漂移。 */
  chapterHash: string;
  status: "active" | "stale";
  createdAt: string;
  updatedAt: string;
}

/** 锁列表/违约回执的只读展示字段；不落库，按当前正文实时计算。 */
export interface ChapterLockView extends ChapterLock {
  /** 同一句在章内的第几次出现，0 基。 */
  occurrenceIndex: number;
  /** 所在自然段，0 基；-1 表示无法定位。 */
  paragraphIndex: number;
}

/* ============================== 三级大纲 ============================== */

export interface NovelOutline {
  id: ID;
  novelId: ID;
  /** 一句话故事 */
  premise: string;
  theme: string;
  tone: string;
  /** 主线 */
  mainPlot: string;
  subplots: string[];
  characterArcs: { character: string; arc: string }[];
  worldRules: string[];
  /** 结局构想 */
  ending: string;
  /** 核心冲突 / 卖点 */
  hooks: string[];
  updatedAt: string;
}

export interface VolumeOutline {
  id: ID;
  volumeId: ID;
  novelId: ID;
  summary: string;
  arcGoal: string;
  keyEvents: string[];
  /** 本卷要收/埋的伏笔 */
  foreshadowPlan: string[];
  updatedAt: string;
}

export interface ScenePlan {
  id: string;
  title: string;
  summary: string;
  purpose: string;
  characters: string[];
  location: string;
  /** 情绪走向，如「压抑 → 爆发 → 余韵」 */
  emotion: string;
}

/** 章纲的节奏标记：悬念与转折的强度，方便扫读整卷的起伏。 */
export type BlueprintTension = "low" | "medium" | "high";

export interface ChapterBlueprint {
  id: ID;
  chapterId: ID;
  novelId: ID;
  /** 本章目标 / 一句话简介 */
  goal: string;
  pov: string;
  /** 核心冲突 */
  conflict: string;
  /** 情绪曲线 */
  emotionalArc: string;
  /** 分场计划 */
  scenes: ScenePlan[];
  /** 关键情节节点 */
  plotPoints: string[];
  /** 章末钩子 */
  hooks: string[];
  /** 悬念强度：这一章留下的疑问有多强 */
  suspense: BlueprintTension;
  /** 转折强度：这一章推翻或反转的力度 */
  twist: BlueprintTension;
  targetWords: number;
  notes: string;
  updatedAt: string;
}
