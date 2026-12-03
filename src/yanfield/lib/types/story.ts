/**
 * 设定卡 / 故事档案 / 叙事图谱 / 共享宇宙 / 资产 领域类型
 */
import type { ChapterStatus, ID, ScenePlan } from "./novel";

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

/* ============================== 图谱 / 叙事 / 场景包 / 宇宙 ============================== */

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
