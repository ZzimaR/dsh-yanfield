/**
 * 砚田 Yanfield — 领域类型定义（前后端共享）
 *
 * 设计原则：
 * - 作品 > 卷 > 章 > 场景 四级结构；场景级规划放在章纲（ChapterBlueprint.scenes）里，
 *   正文本身仍以「章」为编辑单元，降低认知负担。
 * - 所有可被 AI 读取的资料都有 aiVisible / revealAtChapter 两个渐进披露开关。
 * - 故事档案（StoryArchive）是按章抽取的「事实账本」，不是摘要。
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

/* ============================== 角色 / 世界观 / 伏笔 ============================== */

export type CharacterRole =
  | "protagonist"
  | "antagonist"
  | "supporting"
  | "mentor"
  | "ensemble"
  | "other";

export interface CharacterRelation {
  targetId: ID;
  relation: string;
  note: string;
}

export interface Character {
  id: ID;
  novelId: ID;
  name: string;
  aliases: string[];
  role: CharacterRole;
  gender: string;
  age: string;
  identity: string;
  appearance: string;
  /** 性格与行事逻辑 */
  personality: string;
  goals: string;
  secrets: string;
  /** 人物弧光 */
  arc: string;
  /** 说话风格 / 口头禅 */
  speechStyle: string;
  relations: CharacterRelation[];
  /** 当前状态（动态，档案会更新） */
  currentState: string;
  /** 对 AI 可见 */
  aiVisible: boolean;
  /** 从第几章开始算「已揭示」（null = 不标注）；AI 仍然可见，只用于提醒它不要提前点破 */
  revealAtChapter: number | null;
  tags: string[];
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export type WorldCategory =
  | "power"
  | "faction"
  | "item"
  | "rule"
  | "history"
  | "custom";

export type WorldImportance = "high" | "medium" | "low";

export interface WorldSetting {
  id: ID;
  novelId: ID;
  parentId: ID | null;
  title: string;
  category: WorldCategory;
  /** 剧情重要程度：AI 组装上下文时优先保留高、先省略低。 */
  importance: WorldImportance;
  summary: string;
  content: string;
  tags: string[];
  aiVisible: boolean;
  revealAtChapter: number | null;
  orderIndex: number;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

/**
 * 地点卡的层级。大洲 → 国家 → 地区 → 城市 → 城镇 → 村庄 → 建筑 → 室内，
 * 另有道路、野外和其他。世界观仍放规则、势力、历史；地点卡只回答「人站在这里时是什么样」。
 */
export type LocationKind =
  | "continent"
  | "country"
  | "region"
  | "city"
  | "town"
  | "village"
  | "building"
  | "interior"
  | "route"
  | "wild"
  | "other";

export interface Location {
  id: ID;
  novelId: ID;
  parentId: ID | null;
  name: string;
  /** 旧名、俗称、角色嘴里的叫法 */
  aliases: string[];
  kind: LocationKind;
  importance: WorldImportance;
  /** 进门先看见的一两句，不是眼下被毁没被毁 */
  summary: string;
  /** 光、声音、气味、冷热、脚下 */
  sensory: string;
  /** 入口、分区、怎么走、哪里能躲 */
  layout: string;
  /** 平时谁在、谁说了算。可以是还没有角色卡的名字 */
  occupants: string;
  /** 进得去吗，什么不能做，哪里会出事 */
  rules: string;
  /** 这个地方在故事里通常用来发生什么 */
  storyRole: string;
  /** 眼下：完好、被毁、被占、封了、换了季 */
  currentState: string;
  tags: string[];
  aiVisible: boolean;
  revealAtChapter: number | null;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ForeshadowStatus = "planted" | "advanced" | "paid" | "dropped";

export interface Foreshadow {
  id: ID;
  novelId: ID;
  title: string;
  description: string;
  plantedChapterId: ID | null;
  payoffChapterId: ID | null;
  status: ForeshadowStatus;
  notes: string;
  createdAt: string;
  updatedAt: string;
}

/* ============================== 故事档案 ============================== */

export type ArchiveStatus = "fresh" | "stale" | "pending";

export interface CharacterState {
  name: string;
  /** 本章结束时的状态：位置/伤势/心态/关系变化等 */
  state: string;
  /** 本章发生的变化 */
  changes: string;
}

export interface LedgerEntry {
  name: string;
  /** 本章变化，如 +2 */
  delta: string;
  /** 结余，如 7 */
  balance: string;
  note: string;
}

export interface TimelineEntry {
  storyTime: string;
  event: string;
}

export interface ArchiveConflict {
  topic: string;
  detail: string;
  status: "pending";
}

export interface StoryArchive {
  id: ID;
  novelId: ID;
  chapterId: ID | null;
  chapterTitle: string;
  orderIndex: number;
  /** 本章档案（事实摘要） */
  chapterSummary: string;
  characterStates: CharacterState[];
  settingStates: { title: string; state: string }[];
  ledger: LedgerEntry[];
  timeline: TimelineEntry[];
  foreshadows: { title: string; status: string; note: string }[];
  /** 待确认的冲突 */
  conflicts: ArchiveConflict[];
  status: ArchiveStatus;
  sourceWordCount: number;
  generatedBy: "ai" | "manual";
  model: string;
  createdAt: string;
  updatedAt: string;
}

/* ============================== 智能体 / AI ============================== */

/**
 * 智能体 id。
 * 内置智能体已精简为 3 个（supervisor / writer / setting）；blueprint / archivist / critic /
 * consistency / structure 只保留在类型里兼容历史会话数据，UI 侧由 resolveAgent 统一回落主编。
 */
export type AgentId =
  | "supervisor"
  | "blueprint"
  | "writer"
  | "archivist"
  | "critic"
  | "setting"
  | "consistency"
  | "structure"
  | "custom";

export interface AgentDef {
  id: AgentId;
  name: string;
  englishName: string;
  /** 一句话职责 */
  role: string;
  description: string;
  /** 该智能体强项（用于 UI 展示） */
  skills: string[];
  /** 主题色关键字，供 UI 映射 */
  tint: "accent" | "jade" | "gold" | "ink";
  /** 默认使用的模型角色 */
  modelRole: "chat" | "prose";
  /** 建议开场白 */
  greeting: string;
  /**
   * 额外要求（来自设置「智能体」分组的覆盖，不写进 AGENTS 内置定义）。
   * 装配 system prompt 时作为「额外要求」附在人格前缀最后。
   */
  instructions?: string;
  /** 快捷指令 */
  quickActions: { label: string; prompt: string }[];
}

/**
 * 设置里对智能体人设的覆盖。
 * 只存字符串字段；空字符串或未提供表示沿用内置默认值。
 * 内置智能体写 AppSettings.agentOverrides[agentId]；自定义智能体的展示信息仍写 customAgent，
 * 只有额外要求（instructions）落在 agentOverrides.custom。
 */
export interface AgentPersonaOverride {
  name?: string;
  role?: string;
  description?: string;
  greeting?: string;
  instructions?: string;
}

export type AiFeature =
  | "chat"
  | "continue"
  | "expand"
  | "polish"
  | "rewrite"
  | "deai"
  | "diagnose"
  | "outline-novel"
  | "outline-volume"
  | "outline-chapter"
  | "character-card"
  | "world-card"
  | "foreshadow-card"
  | "archive-extract"
  | "chapter-summary"
  | "imitate"
  | "titles"
  | "synopsis"
  | "consistency-check"
  | "pacing"
  | "custom";

export interface AiUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  latencyMs: number;
  estimatedTokens?: boolean;
  cachedInputTokens?: number;
  cacheReportedInputTokens?: number;
  reportedCost?: {amount:number;currency:"USD"|"CNY";complete:boolean};
}

export type RagStatus = "ok" | "degraded" | "unavailable";
export interface RagWarning {
  code: string;
  message: string;
}

export type AiStreamEvent =
  | { type: "agent"; run: import("@/lib/ai/agent/types").AgentRun }
  | { type: "agent-preview"; runId: string; text: string }
  | { type: "agent-thinking"; thought: import("@/lib/ai/agent/types").AgentThought; phase: "start" | "delta" | "end" }
  | { type: "meta"; runId: string; feature: AiFeature; provider: string; model: string }
  | { type: "delta"; text: string }
  | { type: "reasoning"; text: string }
  | { type: "action"; action: AiAction }
  | { type: "done"; usage: AiUsage; messageId?: ID }
  | { type: "error"; message: string; code?: string };

export interface CompareTargetInput {
  slotId: string;
  providerId: string;
  model: string;
}

export interface CompareTargetInfo extends CompareTargetInput {
  providerName: string;
}

export type CompareStreamEvent =
  | { type: "compare-start"; runId: string; targets: CompareTargetInfo[]; ragStatus?: RagStatus; ragWarning?: RagWarning }
  | { type: "target-start"; slotId: string }
  | { type: "target-delta"; slotId: string; text: string }
  | { type: "target-reasoning"; slotId: string; text: string }
  | { type: "target-end"; slotId: string; status: "complete" | "error" | "aborted" | "timeout"; usage: AiUsage; error?: string }
  | { type: "compare-done"; status: "complete" | "partial" | "aborted"; usage: AiUsage }
  | { type: "error"; message: string; code?: string };

export interface CompareRequest {
  novelId: string;
  chapterId?: string | null;
  message: string;
  targets: CompareTargetInput[];
  context?: Partial<ContextConfig>;
  selection?: string;
  mentions?: Array<{ type: "character" | "world" | "location" | "chapter" | "archive" | "foreshadow"; id: string; label: string }>;
  locale?: "zh" | "en";
}

export interface AiAuditRequest {
  novelId: string;
  chapterId?: string | null;
  mode: "model" | "hybrid";
  locale?: "zh" | "en";
}

export type AiAuditStreamEvent =
  | { type: "audit-start"; reportId: string }
  | { type: "audit-progress"; text: string }
  | { type: "audit-done"; report: AuditReport }
  | { type: "error"; message: string; code?: string };

export type AiActionType =
  | "agent-run"
  | "selection-reference"
  | "insert"
  | "append"
  | "replace-selection"
  | "replace-chapter"
  | "save-archive"
  | "save-outline"
  | "save-entity"
  | "save-blueprint";

export interface AiAction {
  id: string;
  type: AiActionType;
  /** 供 UI 展示的说明 */
  label: string;
  payload: unknown;
  applied: boolean;
  appliedAt?: string;
}

export interface ContextConfig {
  includeNovelOutline: boolean;
  includeVolumeOutline: boolean;
  includeChapterBlueprint: boolean;
  includeChapterSummaries: number;
  chapterSummaryMode: "summary" | "tail";
  includeArchives: boolean;
  archiveDepth: number;
  includeCharacters: boolean;
  characterDetail: "brief" | "standard" | "full";
  includeWorld: boolean;
  includeForeshadows: boolean;
  includeStyleGuide: boolean;
  includeSelection: boolean;
  customInstruction: string;
  /**
   * 上下文预算（token）。装配器会把大纲/档案/角色/设定等块按优先级塞进这个预算：
   * 超出时先丢弃低优先级块，再截断最长的块。0 = 不限制（小心模型上下文窗口）。
   */
  contextBudget: number;
  /** 单次输出上限（token），0 = 用模型默认值 */
  maxTokens: number;
}

export interface ChatSession {
  id: ID;
  novelId: ID;
  chapterId: ID | null;
  title: string;
  agentId: AgentId;
  mode: "chat" | "collaborate";
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: ID;
  sessionId: ID;
  role: "user" | "assistant";
  content: string;
  actions: AiAction[];
  status: "complete" | "streaming" | "error" | "aborted";
  provider: string;
  model: string;
  usage: AiUsage | null;
  error: string;
  createdAt: string;
}

/* ============================== 模型 / 提示词 / 日志 ============================== */

export type ProviderKind = "deepseek" | "demo" | "harness";

export type ThinkingEffort = "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra";
export interface ModelThinkingCapability {
  supported: boolean;
  /** 仅包含接口明确声明的档位；缺失不代表不支持。 */
  levels?: ThinkingEffort[];
  defaultLevel?: ThinkingEffort;
  canDisable?: boolean;
  /** 能力声明的格式，不代表所有兼容网关都接受相同请求参数。 */
  format?: "deepseek";
}
export interface ModelRuntimeCapabilities {
  /** null = unknown; false = probed and unsupported. */
  tools: boolean | null;
  streaming: boolean | null;
  checkedAt?: string;
}

export interface ModelOption {
  id: string;
  label: string;
  /** 模型上下文窗口（token），用于在 UI 里提示预算上限 */
  contextWindow?: number;
  maxOutputTokens?: number;
  supportedParameters?: string[];
  thinking?: ModelThinkingCapability;
  /** Runtime probe for OpenAI-compatible local servers. */
  capabilities?: ModelRuntimeCapabilities;
}

export interface ProviderConfig {
  id: ID;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  /** API Key（本地存储；读取接口做掩码） */
  apiKey: string;
  models: ModelOption[];
  enabled: boolean;
  /** Live DSH route status, attached when listing providers. */
  available?: boolean;
  unavailableReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface ModelSetting {
  /** 对话/大纲用模型 */
  chat: { providerId: ID | null; model: string };
  /** 正文用模型 */
  prose: { providerId: ID | null; model: string };
}

export interface PromptPreset {
  id: ID;
  novelId: ID | null;
  feature: AiFeature;
  name: string;
  systemPrompt: string;
  userTemplate: string;
  temperature: number;
  modelRole: "chat" | "prose";
  isBuiltin: boolean;
  enabled: boolean;
  updatedAt: string;
}

export type AiLogStatus = "ok" | "error" | "aborted";

/* ============================== AI 请求载荷（前后端共享） ============================== */

export interface AiChatRequest {
  novelId: ID;
  chapterId?: ID | null;
  sessionId?: ID | null;
  agentId?: AgentId;
  /** 用户消息 */
  message: string;
  /** 会话模式：普通对话 / 多智能体协作 */
  mode?: "chat" | "collaborate";
  /** 覆盖默认上下文配置 */
  context?: Partial<ContextConfig>;
  /** 选中的正文片段（供改写/润色使用） */
  selection?: string;
  presetId?: ID | null;
  /** 界面语言（决定内置预设的提示词语言） */
  locale?: "zh" | "en";
  /** 引用资料（@ 到的角色/设定/章节） */
  mentions?: { type: "character" | "world" | "location" | "chapter" | "archive" | "foreshadow"; id: ID; label: string }[];
}

export interface AiTaskRequest {
  novelId: ID;
  chapterId?: ID | null;
  feature: AiFeature;
  /** 用户补充要求 */
  message?: string;
  /** 选中的正文片段 */
  selection?: string;
  context?: Partial<ContextConfig>;
  presetId?: ID | null;
  locale?: "zh" | "en";
  targetWords?: number;
  instruction?: string;
}

export interface AiLog {
  cachedInputTokens?:number;cacheReportedInputTokens?:number;
  id: ID;
  novelId: ID | null;
  chapterId: ID | null;
  feature: AiFeature;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  latencyMs: number;
  status: AiLogStatus;
  error: string;
  promptPreview: string;
  responsePreview: string;
  createdAt: string;
}

/* ============================== 设置 / 统计 / 导入导出 ============================== */

export interface RagConfig {
  enabled: boolean;
  providerId: string | null;
  model: string;
  topK: number;
}

export interface GoldenSnippet {
  id: string;
  tag: string;
  text: string;
  createdAt: string;
}

/* ============================== 热梗库 ============================== */

export type MemeIntensity = "light" | "medium" | "heavy";
export type MemeAdaptation = "auto" | "direct" | "adapted";

export interface MemeConfig {
  /** 热梗模块总开关；默认关闭，按需点亮。 */
  enabled: boolean;
  defaultIntensity: MemeIntensity;
  defaultAdaptation: MemeAdaptation;
  /** 未手动选梗时，是否允许按冷却窗口本地自动择梗。 */
  autoSelect: boolean;
  /** 默认冷却天数；单条梗可覆盖。 */
  cooldownDays: number;
  /** 注入提示词的最大字符预算。 */
  promptBudget: number;
}

export interface Meme {
  id: ID;
  /** NULL = 全局热梗库；非空 = 单书专属梗。 */
  novelId: ID | null;
  phrase: string;
  normalizedPhrase: string;
  category: string;
  tags: string[];
  tone: string;
  intensity: MemeIntensity;
  adaptation: MemeAdaptation;
  cooldownDays: number;
  enabled: boolean;
  /** 纯文本来源说明，严禁 URL。 */
  source: string;
  deletedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** 由 meme_usages 聚合，非表字段。 */
  lastUsedAt?: string | null;
  usageCount?: number;
}

export interface MemeSubscription {
  novelId: ID;
  category: string;
  enabled: boolean;
  updatedAt: string;
}

export interface MemeUsage {
  id: ID;
  novelId: ID;
  chapterId: ID | null;
  chapterNum: number;
  memeId: ID;
  source: "manual" | "ai";
  mode: "direct" | "adapted";
  phraseUsed: string;
  runId: string | null;
  changeId: string | null;
  createdAt: string;
}

/** 交给 AI 的结构化用梗指令。 */
export interface MemeInjection {
  ids: string[];
  intensity?: MemeIntensity;
  adaptation?: MemeAdaptation;
  characterId?: ID | null;
}


export interface StyleDnaConfig {
  summary: string;
  forbiddenWords: string[];
}

export interface SparkNote {
  id: string;
  novelId: string | null;
  chapterId: string | null;
  content: string;
  source: "manual" | "voice" | "import";
  status: "inbox" | "converted" | "done";
  createdAt: string;
  updatedAt: string;
}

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
}

export interface AiPricing {
  /** Undefined means not configured; zero explicitly permits free cached input. */
  cachedInputPerMillion?: number | null;
  inputPerMillion: number;
  outputPerMillion: number;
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
  aiCachedInputTokens?:number;
  aiCacheReportedInputTokens?:number;
  todayCachedInputTokens?:number;
  todayCacheReportedInputTokens?:number;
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

export interface ImportChapterDraft {
  title: string;
  content: string;
  volumeTitle?: string;
}

export interface ImportOptions {
  mode: "split" | "single";
  volumeTitle: string;
  stripMarkdown: boolean;
  generateSummary: boolean;
}

export interface GraphNode {
  id: string;
  kind: "character" | "world" | "location" | "foreshadow" | "chapter";
  entityId: string;
  label: string;
  subtitle?: string;
  chapterId?: string;
  orderIndex?: number;
  status?: string;
}

export interface GraphEdge {
  id: string;
  sourceId: string;
  targetId: string;
  kind: "character-relation" | "world-parent" | "location-parent" | "foreshadow-planted" | "foreshadow-payoff";
  label?: string;
  note?: string;
}

export interface GraphTimelineEntry {
  id: string;
  archiveId: string;
  chapterId: string | null;
  chapterTitle: string;
  chapterOrder: number;
  storyTime: string;
  event: string;
  archiveStatus: string;
}

export interface GraphIssue {
  code: "missing-target" | "orphan-archive" | "duplicate-archive";
  message: string;
  sourceId?: string;
  targetId?: string;
  sourceTitle?: string;
}

export interface NovelGraph {
  novelId: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  timeline: GraphTimelineEntry[];
  issues: GraphIssue[];
}

export type NarrativeIssueCode =
  | "missing-planted-chapter"
  | "missing-payoff-chapter"
  | "payoff-before-planted"
  | "paid-without-payoff"
  | "advanced-without-planted"
  | "orphan-archive"
  | "duplicate-archive";

export interface NarrativeIssue {
  code: NarrativeIssueCode;
  title: string;
  chapterId?: string;
  foreshadowId?: string;
}

export interface NarrativeChapter {
  id: string;
  title: string;
  volumeId: string | null;
  volumeTitle: string;
  /** Zero-based order across volumes, followed by unassigned chapters. */
  orderIndex: number;
  status: ChapterStatus;
  wordCount: number;
  targetWords: number;
  hasBlueprint: boolean;
  sceneCount: number;
  goal: string;
  hasConflict: boolean;
  suspense: "low" | "medium" | "high" | null;
  twist: "low" | "medium" | "high" | null;
  /** Archive continuity conflicts, not the chapter's dramatic conflict. */
  conflictCount: number;
  archiveStatus: ArchiveStatus | null;
  plantedCount: number;
  payoffCount: number;
  /** 0–10 estimate; null when no authored blueprint exists. */
  intensity: number | null;
}

export interface NarrativeForeshadow extends Foreshadow {
  plantedOrder: number | null;
  payoffOrder: number | null;
  plantedTitle: string | null;
  payoffTitle: string | null;
  span: number | null;
  hasValidEndpoints: boolean;
}

export interface NarrativeOverview {
  novelId: string;
  chapters: NarrativeChapter[];
  foreshadows: NarrativeForeshadow[];
  issues: NarrativeIssue[];
}

export interface ScenePackEntry {
  kind: "character" | "location" | "world" | "foreshadow" | "archive";
  id: string;
  title: string;
  summary: string;
}

export interface ScenePack {
  novelId: string;
  chapterId: string;
  chapterTitle: string;
  goal: string;
  conflict: string;
  emotionalArc: string;
  scenes: ScenePlan[];
  entries: ScenePackEntry[];
  unresolved: string[];
}

export interface Universe {
  id: string;
  name: string;
  description: string;
  rules: string[];
  createdAt: string;
  updatedAt: string;
}

export interface UniverseMember {
  id: string;
  universeId: string;
  novelId: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export type UniverseEntityKind = "character" | "location" | "world" | "item" | "event";

export interface UniverseEntity {
  id: string;
  universeId: string;
  kind: UniverseEntityKind;
  name: string;
  summary: string;
  details: Record<string, unknown>;
  sourceNovelId: string | null;
  sourceEntityId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MapLocation {
  id: string;
  novelId: string | null;
  universeId: string | null;
  parentId: string | null;
  sourceLocationId: string | null;
  name: string;
  summary: string;
  x: number;
  y: number;
  createdAt: string;
  updatedAt: string;
}

export interface MigrationEvent {
  id: string;
  novelId: string;
  characterId: string;
  chapterId: string | null;
  fromLocationId: string | null;
  toLocationId: string | null;
  storyTime: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface StoryItem {
  id: string;
  novelId: string;
  sourceWorldId: string | null;
  name: string;
  description: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
}

export type ItemLedgerAction = "acquired" | "transferred" | "lost" | "used" | "changed";

export interface ItemLedgerEntry {
  id: string;
  novelId: string;
  itemId: string;
  chapterId: string | null;
  actorCharacterId: string | null;
  holderCharacterId: string | null;
  action: ItemLedgerAction;
  state: string;
  storyTime: string;
  note: string;
  createdAt: string;
  updatedAt: string;
}

export interface Moodboard {
  id: string;
  novelId: string;
  title: string;
  description: string;
  createdAt: string;
  updatedAt: string;
}

export interface MoodboardCard {
  id: string;
  novelId: string;
  moodboardId: string;
  assetId: string | null;
  title: string;
  note: string;
  tags: string[];
  x: number;
  y: number;
  width: number;
  height: number;
  createdAt: string;
  updatedAt: string;
}

export interface AssetFile {
  id: string;
  novelId: string;
  name: string;
  relativePath: string;
  mime: string;
  size: number;
  sha256: string;
  width: number | null;
  height: number | null;
  createdAt: string;
}

export type AuditSeverity = "info" | "warning" | "critical";
export type AuditFindingStatus = "open" | "resolved" | "dismissed";
export type AuditFindingKind = "continuity" | "timeline" | "foreshadow" | "spoiler" | "setting" | "character";

export interface AuditEvidence {
  sourceId: string;
  sourceTitle: string;
  quote: string;
  chapterId?: string;
}

export interface AuditFinding {
  id: string;
  chapterId: string | null;
  kind: AuditFindingKind;
  code: string;
  params: Record<string, string | number>;
  severity: AuditSeverity;
  confidence: number;
  title: string;
  detail: string;
  suggestion: string;
  evidence: AuditEvidence[];
  status: AuditFindingStatus;
}

export interface AuditReport {
  id: string;
  novelId: string;
  chapterId: string | null;
  title: string;
  status: "running" | "complete" | "partial" | "aborted" | "error";
  source: "rules" | "model" | "mixed";
  summary: string;
  findings: AuditFinding[];
  provider: string;
  model: string;
  inputFingerprint: string;
  error: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProvenanceManifestData {
  version: 1;
  canonicalization: "yanfield-text-v1";
  hashAlgorithm: "SHA-256";
  novelId: string;
  chapterId: string;
  chapterTitle: string;
  versionId: string | null;
  sequence: number;
  contentHash: string;
  previousHash: string | null;
  createdAt: string;
  sourceUpdatedAt: string;
  wordCount: number;
}

export interface ProvenanceManifest {
  id: string;
  novelId: string;
  chapterId: string;
  versionId: string | null;
  sequence: number;
  contentHash: string;
  previousHash: string | null;
  manifestHash: string;
  manifest: ProvenanceManifestData;
  contentText: string;
  createdAt: string;
}

export type ReaderCommentStatus = "open" | "resolved";

export interface ReaderComment {
  id: string;
  novelId: string;
  chapterId: string;
  parentId: string | null;
  startOffset: number;
  endOffset: number;
  quote: string;
  body: string;
  authorName: string;
  externalId: string | null;
  contentHash: string;
  anchorState: "valid" | "stale";
  status: ReaderCommentStatus;
  createdAt: string;
  updatedAt: string;
}

export interface TrialParagraph {
  index: number;
  startOffset: number;
  endOffset: number;
  /** sha256(normalizeParagraph(text)) */
  hash: string;
}

export interface TrialChapter {
  id: string;
  title: string;
  contentHtml: string;
  contentText: string;
  contentHash: string;
  /** Trial protocol v2; v1 packs omit this field. */
  paragraphs?: TrialParagraph[];
}

export interface TrialComment {
  id: string;
  chapterId: string;
  parentId: string | null;
  startOffset: number;
  endOffset: number;
  quote: string;
  body: string;
  authorName: string;
  status: ReaderCommentStatus;
  createdAt: string;
  /** Trial protocol v2 relocation hints; v1 comments omit them. */
  paragraphIndex?: number;
  paragraphHash?: string;
  prefix?: string;
  suffix?: string;
}

export interface TrialCommentImport {
  format: "yanfield-comments";
  version: 1 | 2;
  novelId: string;
  exportedAt: string;
  comments: TrialComment[];
}

export interface TrialPack {
  format: "yanfield-trial";
  version: 1 | 2;
  novelId: string;
  title: string;
  exportedAt: string;
  chapters: TrialChapter[];
}

export interface StorySandbox {
  id: string;
  novelId: string;
  chapterId: string | null;
  title: string;
  prompt: string;
  status: "draft" | "running" | "complete" | "failed" | "aborted";
  error: string;
  inputFingerprint: string;
  contextSnapshot: string;
  createdAt: string;
  updatedAt: string;
}

export interface SandboxBranch {
  id: string;
  novelId: string;
  sandboxId: string;
  parentId: string | null;
  label: string;
  premise: string;
  consequences: string[];
  recommendation: string;
  status: "active" | "selected" | "discarded";
  source: "roundtable" | "model" | "manual";
  inputFingerprint: string;
  createdAt: string;
  updatedAt: string;
}

export interface RoundtableVoice {
  id: string;
  label: string;
  prompt: string;
}

export interface RoundtableResult {
  id: string;
  label: string;
  content: string;
  status: "complete" | "error" | "aborted" | "timeout";
  error?: string;
}

export interface StyleArenaResult {
  id: string;
  label: string;
  style: string;
  content: string;
  status: "complete" | "error" | "aborted" | "timeout";
  error?: string;
  provider: string;
  model: string;
  usage: AiUsage;
}

export type StyleArenaStreamEvent =
  | { type: "arena-start"; runId: string }
  | { type: "lane-start"; id: string }
  | { type: "lane-delta"; id: string; text: string }
  | { type: "lane-end"; result: StyleArenaResult }
  | { type: "arena-done"; results: StyleArenaResult[] }
  | { type: "error"; message: string };

export interface McpServerConfig {
  id: string;
  name: string;
  transport: "stdio";
  command: string;
  args: string[];
  enabled: boolean;
  trusted: boolean;
  allowManuscript: boolean;
  allowedTools: string[];
  timeoutMs: number;
  maxOutputBytes: number;
}

export interface McpServerStatus {
  id: string;
  state: "disabled" | "untrusted" | "stopped" | "starting" | "ready" | "error";
  tools: McpToolInfo[];
  error?: string;
}

export interface McpToolInfo {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; openWorldHint?: boolean };
}

export interface SandboxFailedParticipant {
  role: string;
  status: "failed" | "aborted";
  error: string;
  errorCode: string;
  retryable: boolean;
}

export type SandboxStreamEvent =
  | { type: "sandbox-start"; sandboxId: string }
  | { type: "sandbox-progress"; text: string }
  | {
      type: "sandbox-done";
      sandbox: StorySandbox;
      branches: SandboxBranch[];
      totalParticipants: number;
      succeededCount: number;
      failedParticipants: SandboxFailedParticipant[];
    }
  | { type: "error"; message: string };

export interface McpCallResult {
  serverId: string;
  toolName: string;
  content: string;
  isError: boolean;
  truncated: boolean;
  durationMs: number;
}

export interface SearchResult {
  type: "novel" | "chapter" | "character" | "world" | "location" | "archive" | "foreshadow";
  id: ID;
  novelId: ID;
  title: string;
  snippet: string;
  chapterId?: ID;
}

/* ============================== 常量 ============================== */

export const NOVEL_STATUS_LABEL: Record<NovelStatus, string> = {
  draft: "草稿",
  serializing: "连载中",
  completed: "已完结",
  archived: "已归档",
};

export const CHAPTER_STATUS_LABEL: Record<ChapterStatus, string> = {
  draft: "草稿",
  revising: "修改中",
  done: "定稿",
};

export const CHARACTER_ROLE_LABEL: Record<CharacterRole, string> = {
  protagonist: "主角",
  antagonist: "反派",
  supporting: "配角",
  mentor: "导师",
  ensemble: "群像",
  other: "其他",
};

export const WORLD_CATEGORY_LABEL: Record<WorldCategory, string> = {
  power: "力量体系",
  faction: "势力",
  item: "物品",
  rule: "规则",
  history: "历史",
  custom: "自定义",
};

export const BLUEPRINT_TENSIONS: BlueprintTension[] = ["low", "medium", "high"];

export const BLUEPRINT_TENSION_LABEL: Record<BlueprintTension, string> = {
  low: "弱",
  medium: "中",
  high: "强",
};

export const WORLD_IMPORTANCE_LABEL: Record<WorldImportance, string> = {
  high: "高",
  medium: "中",
  low: "低",
};

export const LOCATION_KINDS: LocationKind[] = [
  "continent",
  "country",
  "region",
  "city",
  "town",
  "village",
  "building",
  "interior",
  "route",
  "wild",
  "other",
];

export const LOCATION_KIND_LABEL: Record<LocationKind, string> = {
  continent: "大洲",
  country: "国家",
  region: "地区",
  city: "城市",
  town: "城镇",
  village: "村庄",
  building: "建筑",
  interior: "室内",
  route: "道路",
  wild: "野外",
  other: "其他",
};

export const FORESHADOW_STATUS_LABEL: Record<ForeshadowStatus, string> = {
  planted: "已埋设",
  advanced: "推进中",
  paid: "已回收",
  dropped: "已放弃",
};

export const GENRES = [
  "玄幻",
  "仙侠",
  "都市",
  "科幻",
  "悬疑",
  "历史",
  "奇幻",
  "言情",
  "游戏",
  "武侠",
  "轻小说",
  "其他",
] as const;

export const COVER_KEYS = [
  "ink",
  "cinnabar",
  "jade",
  "gold",
  "night",
  "mist",
  "bamboo",
  "azure",
] as const;

export const AI_FEATURE_LABEL: Record<AiFeature, string> = {
  chat: "智能体对话",
  continue: "AI 续写",
  expand: "扩写",
  polish: "润色",
  rewrite: "改写",
  deai: "去 AI 味",
  diagnose: "章节体检",
  "outline-novel": "生成总纲",
  "outline-volume": "生成卷纲",
  "outline-chapter": "生成章纲",
  "character-card": "角色卡补全",
  "world-card": "设定卡补全",
  "foreshadow-card": "伏笔卡补全",
  "archive-extract": "提取故事档案",
  "chapter-summary": "本章摘要",
  imitate: "爆款仿写",
  titles: "起名",
  synopsis: "简介",
  "consistency-check": "一致性检查",
  pacing: "节奏分析",
  custom: "自定义任务",
};

export const ARCHIVE_STATUS_LABEL: Record<ArchiveStatus, string> = {
  fresh: "最新",
  stale: "已过期",
  pending: "待确认",
};

export const AGENTS: AgentDef[] = [
  {
    id: "supervisor",
    name: "主编",
    englishName: "Supervisor",
    role: "通用助手：续写、改设定、理章纲、查档案都能干",
    description:
      "默认的通用智能体：续写正文、修改设定卡、整理章纲、查档案都能直接动手；正文改动会先给你确认，保存类操作会提示你去对应页签。",
    skills: ["续写正文", "修改设定", "整理章纲", "查档案"],
    tint: "accent",
    modelRole: "chat",
    greeting:
      "我是你的主编，这本书里的活都能交给我——续写正文、改设定卡、理章纲、查档案，直接说要做什么就行。",
    quickActions: [
      { label: "续写本章", prompt: "请接着本章最后一段续写 800 字左右，保持当前视角、文风与节奏，结尾留一个钩子。" },
      { label: "检查设定冲突", prompt: "请对照现有大纲、设定卡与已写正文，检查最近两章有没有前后矛盾的地方，列成待确认清单。" },
      { label: "整理接下来三章章纲", prompt: "请根据现有大纲与已写内容，整理接下来三章的章纲：目标、核心冲突、分场与章末钩子。" },
    ],
  },
  {
    id: "writer",
    name: "写作",
    englishName: "Writer",
    role: "正文创作与续写",
    description:
      "接住前情与设定，直接产出可用的正文。支持续写、扩写、润色、改写，并保持你的叙述视角与文风。",
    skills: ["续写正文", "扩写润色", "对话打磨", "文风模仿"],
    tint: "accent",
    modelRole: "prose",
    greeting:
      "我是写作智能体。你可以选中正文片段让我接着写、扩写或润色；也可以直接说「续写下一段」。",
    quickActions: [
      { label: "续写下一段", prompt: "请接着正文最后一段继续写 600 字左右，保持当前视角与节奏，结尾留一个小钩子。" },
      { label: "润色选中内容", prompt: "请润色选中的段落：修掉重复和口头禅，让动作与心理更具体，保持原意与篇幅。" },
      { label: "写一段对话戏", prompt: "请根据当前场景写一段人物对话，体现两人关系张力，减少说明性台词。" },
    ],
  },
  {
    id: "setting",
    name: "设定",
    englishName: "Codex",
    role: "世界观与角色资料补全",
    description:
      "把整段设定材料拆成可勾选的新建/修改卡片清单，确认后写入；也能补全现有卡片、整理正文里出现过的设定。",
    skills: ["角色卡", "力量体系", "势力关系", "设定树"],
    tint: "jade",
    modelRole: "chat",
    greeting:
      "我是设定智能体。直接把整段设定、角色或伏笔材料贴进来，我会拆成可勾选的卡片清单；清单出来后也可以继续说「某条先别建」来改。",
    quickActions: [
      { label: "补全角色卡", prompt: "请根据正文里出现的信息，补全当前主要角色的资料卡，缺失字段请用「待确认」标注，不要编造。" },
      { label: "设计力量体系", prompt: "请为本书设计一套有代价、有上限的力量体系，包含等级、晋升条件、常见战斗形态和叙事限制。" },
      { label: "梳理势力关系", prompt: "请梳理目前出现的势力及其关系，指出矛盾点与可开发的冲突。" },
    ],
  },
];

export const CUSTOM_AGENT: AgentDef = {
  id: "custom",
  name: "自定义",
  englishName: "Custom Agent",
  role: "按你的设定扮演专属编辑",
  description: "自定义人设、职责与说话方式，适合固定分工的写作流程。",
  skills: ["自定义人设", "固定职责", "专属语气"],
  tint: "ink",
  modelRole: "chat",
  greeting: "请先在设置里定义我的人设与职责，然后我们就可以开始了。",
  quickActions: [],
};

/**
 * 把设置里的覆盖应用到智能体定义（纯函数，服务端提示词与客户端展示共用）。
 * 空字符串 / 未提供的字段保留内置默认；instructions 只在有值时带上。
 */
export function applyAgentOverride(agent: AgentDef, override?: AgentPersonaOverride | null): AgentDef {
  if (!override) return agent;
  const read = (value?: string): string | undefined => {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    return trimmed ? trimmed : undefined;
  };
  const name = read(override.name) ?? agent.name;
  const role = read(override.role) ?? agent.role;
  const description = read(override.description) ?? agent.description;
  const greeting = read(override.greeting) ?? agent.greeting;
  const instructions = read(override.instructions);
  if (
    name === agent.name &&
    role === agent.role &&
    description === agent.description &&
    greeting === agent.greeting &&
    instructions === agent.instructions
  ) {
    return agent;
  }
  return {
    ...agent,
    name,
    role,
    description,
    greeting,
    ...(instructions ? { instructions } : {}),
  };
}

export const MAX_CONTEXT_BUDGET = 2_000_000;
export const MAX_OUTPUT_TOKENS = 64_000;

export const DEFAULT_MEME_CONFIG: MemeConfig = {
  enabled: false,
  defaultIntensity: "medium",
  defaultAdaptation: "auto",
  autoSelect: true,
  cooldownDays: 14,
  promptBudget: 2400,
};

export const DEFAULT_CONTEXT_CONFIG: ContextConfig = {
  includeNovelOutline: true,
  includeVolumeOutline: true,
  includeChapterBlueprint: true,
  includeChapterSummaries: 3,
  chapterSummaryMode: "summary",
  includeArchives: true,
  archiveDepth: 3,
  includeCharacters: true,
  characterDetail: "standard",
  includeWorld: true,
  includeForeshadows: true,
  includeStyleGuide: true,
  includeSelection: true,
  customInstruction: "",
  // 0 = 不限制：DeepSeek 的窗口有 1M，旧版 12k 的默认值是照着别的模型定的，
  // 会把长篇必备的大纲/资料/前文挤掉。真正的护栏在宿主按模型窗口计算（见 agent/run.ts）。
  contextBudget: 0,
  maxTokens: 0,
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  theme: "light",
  uiFont: "standard",
  editorFontSize: 18,
  editorLineHeight: 1.95,
  proseFont: "serif",
  firstLineIndent: true,
  autoSave: true,
  autoSaveDelayMs: 1200,
  typewriterMode: false,
  focusMode: false,
  showStatusBar: true,
  showInlineHints: true,
  motionEnabled: true,
  editorFontWeight: 400,
  editorLetterSpacing: 0.02,
  paragraphSpacing: 12,
  pagePaddingX: 64,
  pagePaddingY: 48,
  maxContentWidth: 720,
  defaultContext: DEFAULT_CONTEXT_CONFIG,
  dailyWordGoal: 3000,
  models: {
    chat: { providerId: null, model: "" },
    prose: { providerId: null, model: "" },
  },
  customAgent: {
    name: "专属编辑",
    role: "按作者设定扮演固定分工的编辑",
    persona: "你是一位熟悉本书题材与作者文风的编辑，说话直接，只给具体可执行的建议。",
    greeting: "我已按你的设定就位。今天想让我做什么？",
  },
  agentOverrides: {},
  aiPricing: {
    inputPerMillion: 0,
    outputPerMillion: 0,
  },
  standaloneSetupCompleted: false,
  rag: { enabled: false, providerId: null, model: "", topK: 6 },
  styleDna: { summary: "", forbiddenWords: [] },
  goldenSnippets: [],
  memes: DEFAULT_MEME_CONFIG,
};

/** 预置封面渐变（不依赖外部图片） */
export const COVER_STYLES: Record<string, { from: string; to: string; ink: string; label: string }> = {
  ink: { from: "#2e3338", to: "#15181b", ink: "#e8e3d8", label: "墨夜" },
  cinnabar: { from: "#8f3123", to: "#4a1c15", ink: "#f3e2dc", label: "朱砂" },
  jade: { from: "#2f5d62", to: "#173236", ink: "#dfeae8", label: "黛青" },
  gold: { from: "#8a6520", to: "#3f2e0e", ink: "#f6ead0", label: "鎏金" },
  night: { from: "#1f2a4a", to: "#0d1220", ink: "#dde3f2", label: "夜航" },
  mist: { from: "#8e958f", to: "#4c524e", ink: "#f2f4f1", label: "远山" },
  bamboo: { from: "#4a6b45", to: "#22331f", ink: "#e6efe1", label: "青竹" },
  azure: { from: "#3a5f8a", to: "#1b2c44", ink: "#e3ecf6", label: "天青" },
};

/** GET /api/system：运行环境信息 */
export interface SystemInfo {
  version: string;
  schemaVersion: number;
  workspaceRevision: string;
  secretStorageMode: "os_keychain" | "local_encrypted_vault" | "env_master_key" | "host_env";
  dbPath: string;
  dataDir: string;
  customDbPath: boolean;
}
