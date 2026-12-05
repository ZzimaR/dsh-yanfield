/**
 * L1–L4 确定性上下文装配器、双封顶预算裁剪与三态认知隔离 System Prompt 渲染器（P1-1）
 * 严格遵循 L2（物理账本+认知边界，removable:false）→ L4（活跃伏笔）→ L3（滑动窗口）→ L1（静态设定卡）优先级。
 */
import fs from "node:fs";
import type { DatabaseSync } from "node:sqlite";
import type {
  AssembledMemoryContext,
  CharacterEpistemicView,
  MemoryContextCapsule,
  MemoryContextOverflowWarning,
  MemoryEntityType,
  MemoryKnowledgeConfidence,
  MemoryKnowledgeSourceType,
  MemorySummaryRecord,
  RelevantHookItem,
} from "@/lib/types";
import { estimateTokens } from "@/lib/ui/cn";
import { bookMemoryDir, getBookMemoryDb } from "./db";
import { resolveWithinRoot } from "./fs-safe";
import { parseBibleMarkdown } from "./markdown";
import { queryCharacterEpistemic, queryRelevantHooks, replayWorldState } from "./replay";

export const DEFAULT_MEMORY_CONTEXT_WINDOW = 32_000;
export const MEMORY_HARD_CAP_MAX = 24_000;

export interface MemoryBudgetCalculation {
  contextWindow: number;
  rawWindow20Percent: number;
  hardCapTokens: number;
}

/**
 * 双封顶预算公式（Hard Invariant）：
 * hardCapTokens = Math.min(Math.floor(contextWindow * 0.20), 24000)
 */
export function computeMemoryBudget(contextWindow?: number): MemoryBudgetCalculation {
  const safeWindow =
    typeof contextWindow === "number" && Number.isFinite(contextWindow) && contextWindow > 0
      ? Math.floor(contextWindow)
      : DEFAULT_MEMORY_CONTEXT_WINDOW;
  const rawWindow20Percent = Math.floor(safeWindow * 0.2);
  const hardCapTokens = Math.min(rawWindow20Percent, MEMORY_HARD_CAP_MAX);
  return {
    contextWindow: safeWindow,
    rawWindow20Percent,
    hardCapTokens,
  };
}

const CONFIDENCE_LABEL: Record<MemoryKnowledgeConfidence, string> = {
  certain: "确知",
  suspected: "怀疑/存疑",
  misinformed: "被误导",
};

const SOURCE_TYPE_LABEL: Record<MemoryKnowledgeSourceType, string> = {
  initial: "初始已知",
  witnessed: "亲历",
  heard: "听闻",
  deduced: "推理",
  document: "文书/物证",
};

const L1_TYPE_PRIORITY: Record<MemoryEntityType, number> = {
  character: 0,
  location: 1,
  item: 1,
  faction: 2,
  concept: 2,
};

interface EntityRow {
  id: string;
  type: MemoryEntityType;
  name: string;
  aliases_json: string;
  l1_doc_path: string | null;
  base_state_json: string;
  is_archived: number;
}

interface ParsedEntity {
  id: string;
  type: MemoryEntityType;
  name: string;
  aliases: string[];
  l1DocPath: string | null;
  baseState: Record<string, unknown>;
}

export interface UnitSummaryContextResult {
  verifiedArcs: MemorySummaryRecord[];
  staleArcRanges: Array<{ startSeq: number; endSeq: number }>;
}

/**
 * 读取覆盖 1 .. targetSeq - 4 的 10 章单元归档（level='arc'）摘要（由近到远排序）。
 * 若某 10 章单元尚无 status='verified' 的 arc 摘要，记入 staleArcRanges，严禁回退塞入旧正文。
 */
export function getUnitSummariesForContext(
  db: DatabaseSync,
  targetSeq: number,
): UnitSummaryContextResult {
  const maxArcEnd = targetSeq - 4;
  if (maxArcEnd < 10) {
    return { verifiedArcs: [], staleArcRanges: [] };
  }

  const rows = db
    .prepare(`
      SELECT id, level, start_seq, end_seq, chapter_id, content, token_estimate, status, updated_at
      FROM summaries
      WHERE level = 'arc'
        AND status = 'verified'
        AND end_seq <= ?
      ORDER BY end_seq DESC, start_seq DESC
    `)
    .all(maxArcEnd) as Array<Record<string, unknown>>;

  const verifiedArcs: MemorySummaryRecord[] = rows.map((row) => ({
    id: String(row.id),
    level: "arc",
    startSeq: Number(row.start_seq),
    endSeq: Number(row.end_seq),
    chapterId: row.chapter_id == null ? null : String(row.chapter_id),
    content: String(row.content),
    tokenEstimate: Number(row.token_estimate),
    status: "verified",
    updatedAt: String(row.updated_at),
  }));

  const staleArcRanges: Array<{ startSeq: number; endSeq: number }> = [];
  for (let startSeq = 1; startSeq + 9 <= maxArcEnd; startSeq += 10) {
    const endSeq = startSeq + 9;
    const covered = verifiedArcs.some((arc) => arc.startSeq <= startSeq && arc.endSeq >= endSeq);
    if (!covered) {
      staleArcRanges.push({ startSeq, endSeq });
    }
  }

  return { verifiedArcs, staleArcRanges };
}

function stringifyFieldValue(value: unknown, fallback = "未知"): string {
  if (value === undefined || value === null || value === "") return fallback;
  if (Array.isArray(value)) {
    const items = value.map((item) => (typeof item === "string" ? item : JSON.stringify(item))).filter(Boolean);
    return items.length ? items.join("、") : fallback;
  }
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function formatPhysicalStateLine(entity: ParsedEntity, state: Record<string, unknown>): string {
  const location = stringifyFieldValue(state.location, "未登记");
  const conditionParts = [state.condition, state.injury, state.hp !== undefined ? `体力/生命:${state.hp}` : undefined, state.status]
    .filter((v) => v !== undefined && v !== null && v !== "");
  const condition = conditionParts.length ? conditionParts.map((v) => stringifyFieldValue(v, "")).join("；") : "正常";
  const inventory = stringifyFieldValue(state.inventory ?? state.items, "无");
  const reserved = new Set(["location", "condition", "injury", "hp", "status", "inventory", "items"]);
  const extraEntries = Object.entries(state)
    .filter(([k, v]) => !reserved.has(k) && v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${k}=${stringifyFieldValue(v, "")}`);
  const extra = extraEntries.length ? extraEntries.join("；") : "无";
  return `- 【${entity.name}】位置：${location}｜体况/伤势：${condition}｜随身关键物品：${inventory}｜其他状态：${extra}`;
}

function renderWorldLedgerSection(
  timeCursor: string | null,
  entities: ParsedEntity[],
  snapshotEntities: Record<string, Record<string, unknown>>,
): string {
  const lines = [
    "## 一、客观物理账本（不可违背的现实基准）",
    `- 当前书内时间：${timeCursor || "（沿用上一章末尾时间）"}`,
  ];
  for (const entity of entities) {
    lines.push(formatPhysicalStateLine(entity, snapshotEntities[entity.id] ?? entity.baseState ?? {}));
  }
  return lines.join("\n");
}

function renderEpistemicSection(
  castEntities: ParsedEntity[],
  epistemicById: Map<string, CharacterEpistemicView>,
): string {
  const lines = [
    "## 二、出场角色认知边界（严禁全知视角泄密）",
    "你必须严格区分“作者/读者知道的真相”与“单个角色此刻的视角认知”。对以下每位出场角色，必须同时遵守三条铁律：",
    "1. 角色只能基于【已知事实】和【当下场景新发生的信息】做判断、对话与心理活动；",
    "2. 对【被误导认知（misinformed）】，角色在主观上**相信该错误/片面信息**，在未获得当场实证推翻前，严禁让其无故看穿真相或流露出“其实知道真相”的语气；",
    "3. 对【绝对认知盲区（Blind Spots）】，严禁角色以任何形式提及、暗示、巧合猜中或在内心独白中触及该隐秘真相。",
  ];

  for (const character of castEntities) {
    const view = epistemicById.get(character.id);
    const knownFacts = view?.knownFacts ?? [];
    const misinformedFacts = view?.misinformedFacts ?? [];
    const blindSpots = view?.blindSpots ?? [];

    lines.push("", `### 角色：${character.name}`, "- 【已知事实（可正常调用）】");
    if (knownFacts.length > 0) {
      for (const fact of knownFacts) {
        const confidenceLabel = CONFIDENCE_LABEL[fact.confidence] ?? fact.confidence;
        const sourceTypeLabel = SOURCE_TYPE_LABEL[fact.sourceType] ?? fact.sourceType;
        lines.push(`  - [${confidenceLabel}｜来源：${sourceTypeLabel}｜第${fact.seqOrder}章] ${fact.summary}`);
      }
    } else {
      lines.push("  - （暂无特殊已登记前置情报）");
    }

    lines.push("", "- 【被误导认知 / 错误信念（角色信以为真，但实为假象或误判；切勿让其看穿）】");
    if (misinformedFacts.length > 0) {
      for (const fact of misinformedFacts) {
        const sourceTypeLabel = SOURCE_TYPE_LABEL[fact.sourceType] ?? fact.sourceType;
        const evidenceOrBelief = fact.evidenceExcerpt?.trim() || "（已登记为误信/假象，切勿让角色看穿）";
        lines.push(
          `  - [被误导｜来源：${sourceTypeLabel}｜第${fact.seqOrder}章] 角色误信：${evidenceOrBelief}（关联客观真相 ID=${fact.id}，该角色**不知晓**真实情况）`,
        );
      }
    } else {
      lines.push("  - （无）");
    }

    lines.push("", "- 【绝对认知盲区（严禁提及、暗示或凭空推理）】");
    if (blindSpots.length > 0) {
      for (const spot of blindSpots) {
        lines.push(`  - [严禁知晓｜ID=${spot.id}] ${spot.summary}`);
      }
    } else {
      lines.push("  - （无）");
    }
  }

  return lines.join("\n");
}

function renderSystemConstraintBlock(
  targetSeq: number,
  worldSection: string,
  epistemicSection: string,
): string {
  return [
    `<MEMORY_HARD_CONSTRAINTS target_chapter_seq="${targetSeq}">`,
    `你正在续写长篇小说的第 ${targetSeq} 章。以下内容是经过作者核验的确定性世界状态与叙事边界，具有最高优先级，严禁违背或自行编造冲突设定。`,
    "",
    worldSection,
    "",
    epistemicSection,
    "</MEMORY_HARD_CONSTRAINTS>",
  ].join("\n");
}

/**
 * 按自然段边界截取文本末尾，目标约 targetChars 字，极端紧预算下最低保底 minChars 字。
 */
export function sliceNaturalParagraphTail(
  bodyText: string,
  targetChars = 1000,
  minChars = 400,
): string {
  const clean = bodyText.replace(/\r\n/g, "\n").trim();
  if (!clean) return "";
  if (clean.length <= targetChars) return clean;

  const paragraphs = clean
    .split(/\n{2,}|\n/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0);

  const selected: string[] = [];
  let charTotal = 0;
  for (let i = paragraphs.length - 1; i >= 0; i -= 1) {
    const p = paragraphs[i];
    if (selected.length > 0 && charTotal + p.length + 2 > targetChars) {
      break;
    }
    selected.unshift(p);
    charTotal += p.length + (selected.length > 1 ? 2 : 0);
    if (charTotal >= targetChars) break;
  }

  let joined = selected.join("\n\n");
  if (joined.length > targetChars) {
    joined = joined.slice(-targetChars);
  }
  if (joined.length < Math.min(minChars, clean.length)) {
    joined = clean.slice(-Math.min(Math.max(minChars, targetChars), clean.length));
  }
  return joined.trim();
}

function readEntityL1Markdown(novelId: string, entity: ParsedEntity): string {
  if (entity.l1DocPath) {
    try {
      const normalized = entity.l1DocPath.replace(/\\/g, "/");
      if (normalized.startsWith("bible/") && !normalized.includes("..")) {
        const full = resolveWithinRoot(bookMemoryDir(novelId), ...normalized.split("/"));
        if (fs.existsSync(full)) {
          const parsed = parseBibleMarkdown(fs.readFileSync(full, "utf8"), normalized);
          if (parsed.bodyMarkdown.trim()) {
            return parsed.bodyMarkdown.trim();
          }
        }
      }
    } catch {
      /* fallback to structured summary from entities row */
    }
  }
  const lines = [`### ${entity.name}（${entity.type}）`];
  if (entity.aliases.length > 0) lines.push(`- 别名：${entity.aliases.join("、")}`);
  const entries = Object.entries(entity.baseState);
  if (entries.length > 0) {
    lines.push(`- 初始设定：${entries.map(([k, v]) => `${k}=${stringifyFieldValue(v, "")}`).join("；")}`);
  }
  return lines.join("\n");
}

function formatHookBlock(hook: RelevantHookItem): string {
  const priorityLabel = hook.priority === "high" ? "高" : hook.priority === "low" ? "低" : "中";
  const payoff = hook.expectedPayoffSeq ? `｜预计回收：第${hook.expectedPayoffSeq}章` : "";
  return `- [${priorityLabel}优先｜${hook.state}${payoff}] ${hook.title}：${hook.description}`;
}

export interface BuildDeterministicMemoryContextInput {
  novelId: string;
  chapterId?: string | null;
  targetSeq?: number;
  contextWindow?: number;
  castEntityIds?: readonly string[];
  excludedTagIds?: readonly string[];
  /** 可选：本章大纲/章纲纯文本，用于补充匹配 L1 关联实体 */
  outlineHintText?: string;
}

/**
 * 确定性 L1–L4 上下文装配主入口。
 */
export function buildDeterministicMemoryContext(
  input: BuildDeterministicMemoryContextInput,
): AssembledMemoryContext {
  const db = getBookMemoryDb(input.novelId);
  const { contextWindow, rawWindow20Percent, hardCapTokens } = computeMemoryBudget(input.contextWindow);
  const excludedSet = new Set(input.excludedTagIds ?? []);

  // 确定目标章节号 targetSeq
  let targetSeq = input.targetSeq;
  let currentVolumeNo: number | null = null;
  if (input.chapterId) {
    const chap = db
      .prepare("SELECT seq_order, volume_no FROM chapters WHERE id = ?")
      .get(input.chapterId) as { seq_order: number; volume_no: number } | undefined;
    if (chap) {
      targetSeq = targetSeq ?? Number(chap.seq_order);
      currentVolumeNo = Number(chap.volume_no);
    }
  }
  if (!targetSeq || !Number.isInteger(targetSeq) || targetSeq < 1) {
    const maxRow = db.prepare("SELECT COALESCE(MAX(seq_order), 0) AS m FROM chapters").get() as { m: number };
    targetSeq = Number(maxRow.m) + 1;
  }

  // 加载活跃实体字典
  const rawEntities = db
    .prepare("SELECT id, type, name, aliases_json, l1_doc_path, base_state_json, is_archived FROM entities WHERE is_archived = 0 ORDER BY id ASC")
    .all() as unknown as EntityRow[];
  const allEntities: ParsedEntity[] = rawEntities.map((row) => ({
    id: row.id,
    type: row.type,
    name: row.name,
    aliases: JSON.parse(row.aliases_json || "[]") as string[],
    l1DocPath: row.l1_doc_path ?? null,
    baseState: JSON.parse(row.base_state_json || "{}") as Record<string, unknown>,
  }));
  const entityById = new Map(allEntities.map((e) => [e.id, e]));

  // 解析本章出场角色 castEntityIds
  const explicitCast = [...new Set((input.castEntityIds ?? []).filter((id) => entityById.has(id)))];
  const castIds =
    explicitCast.length > 0
      ? explicitCast
      : allEntities.filter((e) => e.type === "character").map((e) => e.id);
  const castIdSet = new Set(castIds);
  const castEntities = castIds.map((id) => entityById.get(id)!).filter(Boolean);
  const castCharacterEntities = castEntities.filter((e) => e.type === "character");
  const peripheralEntities = allEntities.filter((e) => !castIdSet.has(e.id));

  // ===================== Priority 1: L2 物理账本 + 认知边界（强制必选，removable: false） =====================
  const worldSnapshot = replayWorldState(db, targetSeq);
  const epistemicById = new Map<string, CharacterEpistemicView>();
  for (const ch of castCharacterEntities) {
    epistemicById.set(ch.id, queryCharacterEpistemic(db, ch.id, targetSeq));
  }

  const wrapperPrefix = [
    `<MEMORY_HARD_CONSTRAINTS target_chapter_seq="${targetSeq}">`,
    `你正在续写长篇小说的第 ${targetSeq} 章。以下内容是经过作者核验的确定性世界状态与叙事边界，具有最高优先级，严禁违背或自行编造冲突设定。`,
    "</MEMORY_HARD_CONSTRAINTS>",
  ].join("\n");
  const wrapperOverhead = estimateTokens(wrapperPrefix);

  let includedWorldEntities = [...castEntities, ...peripheralEntities];
  let worldSection = renderWorldLedgerSection(worldSnapshot.timeCursor, includedWorldEntities, worldSnapshot.entities);
  const epistemicSection = renderEpistemicSection(castCharacterEntities, epistemicById);

  let worldTokens = estimateTokens(worldSection) + wrapperOverhead;
  const epistemicTokens = estimateTokens(epistemicSection);
  let peripheralTrimmed = false;

  if (worldTokens + epistemicTokens > hardCapTokens && peripheralEntities.length > 0) {
    // 第一步：先裁剪非本章出场的边缘实体，严禁触碰出场角色认知边界
    includedWorldEntities = [...castEntities];
    worldSection = renderWorldLedgerSection(worldSnapshot.timeCursor, includedWorldEntities, worldSnapshot.entities);
    worldTokens = estimateTokens(worldSection) + wrapperOverhead;
    peripheralTrimmed = true;
  }

  const systemConstraintBlock = renderSystemConstraintBlock(targetSeq, worldSection, epistemicSection);
  const l2UsedTokens = worldTokens + epistemicTokens;
  const overflowWarning: MemoryContextOverflowWarning | null =
    l2UsedTokens > hardCapTokens
      ? {
          code: "L2_EXCEEDS_CAP",
          severity: "critical",
          usedTokens: l2UsedTokens,
          hardCapTokens,
        }
      : null;

  const capsules: MemoryContextCapsule[] = [
    {
      id: "l2:world-ledger",
      layer: "L2",
      label: "L2 物理账本快照",
      tokens: worldTokens,
      removable: false,
      included: true,
      trimmed: peripheralTrimmed,
      excludedByUser: false,
      ...(peripheralTrimmed ? { reason: "peripheral_entities_trimmed" } : {}),
    },
    {
      id: "l2:epistemic",
      layer: "L2",
      label: "L2 出场角色认知边界",
      tokens: epistemicTokens,
      removable: false,
      included: true,
      trimmed: false,
      excludedByUser: false,
    },
  ];

  let usedTokens = l2UsedTokens;
  const markdownSections: string[] = [];

  // ===================== Priority 2: L4 关联活跃伏笔（removable: true） =====================
  const hooks = queryRelevantHooks(db, targetSeq, castIds);
  const includedHookIds: string[] = [];
  const l4Lines: string[] = [];
  let l4BudgetExhausted = overflowWarning !== null;

  for (const hook of hooks) {
    const capsuleId = `l4:hook:${hook.id}`;
    const text = formatHookBlock(hook);
    const tok = estimateTokens(text);

    if (excludedSet.has(capsuleId)) {
      capsules.push({
        id: capsuleId,
        layer: "L4",
        label: `伏笔：${hook.title}`,
        tokens: tok,
        removable: true,
        included: false,
        trimmed: false,
        excludedByUser: true,
        reason: "excluded_by_user",
      });
      continue;
    }

    if (!l4BudgetExhausted && usedTokens + tok <= hardCapTokens) {
      usedTokens += tok;
      includedHookIds.push(hook.id);
      l4Lines.push(text);
      capsules.push({
        id: capsuleId,
        layer: "L4",
        label: `伏笔：${hook.title}`,
        tokens: tok,
        removable: true,
        included: true,
        trimmed: false,
        excludedByUser: false,
      });
    } else {
      l4BudgetExhausted = true;
      capsules.push({
        id: capsuleId,
        layer: "L4",
        label: `伏笔：${hook.title}`,
        tokens: tok,
        removable: true,
        included: false,
        trimmed: true,
        excludedByUser: false,
        reason: "budget_exceeded",
      });
    }
  }
  if (l4Lines.length > 0) {
    markdownSections.push(`## 关联活跃伏笔（L4）\n${l4Lines.join("\n")}`);
  }

  // ===================== Priority 3: L3 分级滑动窗口（严格内部顺序） =====================
  // 3.1 l3:prev-tail（最高：上一章末尾 ~1000 字，保底 400 字）
  if (targetSeq > 1) {
    const prevRow = db
      .prepare(`
        SELECT c.title, cc.body_text
        FROM chapter_contents cc
        JOIN chapters c ON c.id = cc.chapter_id
        WHERE c.seq_order = ?
      `)
      .get(targetSeq - 1) as { title: string; body_text: string } | undefined;

    if (prevRow && prevRow.body_text.trim()) {
      const fullTail = sliceNaturalParagraphTail(prevRow.body_text, 1000, 400);
      const fullBlock = `## 上一章末尾原文（第${targetSeq - 1}章《${prevRow.title}》）\n${fullTail}`;
      const fullTokens = estimateTokens(fullBlock);
      const capsuleId = "l3:prev-tail";

      if (excludedSet.has(capsuleId)) {
        capsules.push({
          id: capsuleId,
          layer: "L3",
          label: `上章末尾原文（第${targetSeq - 1}章）`,
          tokens: fullTokens,
          removable: true,
          included: false,
          trimmed: false,
          excludedByUser: true,
          reason: "excluded_by_user",
        });
      } else if (usedTokens + fullTokens <= hardCapTokens) {
        usedTokens += fullTokens;
        markdownSections.push(fullBlock);
        capsules.push({
          id: capsuleId,
          layer: "L3",
          label: `上章末尾原文（第${targetSeq - 1}章）`,
          tokens: fullTokens,
          removable: true,
          included: true,
          trimmed: false,
          excludedByUser: false,
        });
      } else {
        // 紧预算下尝试收缩至 800 / 600 / 400 字保底
        let fittedBlock: string | null = null;
        let fittedTokens = 0;
        for (const chars of [800, 600, 400]) {
          const shrunkTail = sliceNaturalParagraphTail(prevRow.body_text, chars, 400);
          const candidate = `## 上一章末尾原文（第${targetSeq - 1}章《${prevRow.title}》）\n${shrunkTail}`;
          const tok = estimateTokens(candidate);
          if (usedTokens + tok <= hardCapTokens) {
            fittedBlock = candidate;
            fittedTokens = tok;
            break;
          }
        }
        if (fittedBlock) {
          usedTokens += fittedTokens;
          markdownSections.push(fittedBlock);
          capsules.push({
            id: capsuleId,
            layer: "L3",
            label: `上章末尾原文（第${targetSeq - 1}章）`,
            tokens: fittedTokens,
            removable: true,
            included: true,
            trimmed: true,
            excludedByUser: false,
            reason: "shrunk_to_budget",
          });
        } else {
          capsules.push({
            id: capsuleId,
            layer: "L3",
            label: `上章末尾原文（第${targetSeq - 1}章）`,
            tokens: fullTokens,
            removable: true,
            included: false,
            trimmed: true,
            excludedByUser: false,
            reason: "budget_exceeded",
          });
        }
      }
    }
  }

  // 3.2 l3:recent-chapters（近 3 章细纲，最新一章优先）
  if (targetSeq > 1) {
    const recentRows = db
      .prepare(`
        SELECT s.start_seq, s.content, c.title
        FROM summaries s
        LEFT JOIN chapters c ON c.id = s.chapter_id
        WHERE s.level = 'chapter'
          AND s.start_seq >= ?
          AND s.start_seq <= ?
          AND s.status IN ('verified', 'draft')
        ORDER BY s.start_seq DESC
      `)
      .all(Math.max(1, targetSeq - 3), targetSeq - 1) as Array<{
      start_seq: number;
      content: string;
      title: string | null;
    }>;

    if (recentRows.length > 0) {
      const capsuleId = "l3:recent-chapters";
      const allLines = recentRows.map(
        (r) => `- 第${r.start_seq}章${r.title ? `《${r.title}》` : ""}：${r.content.trim()}`,
      );
      const fullBlock = `## 近三章细纲（L3）\n${allLines.join("\n")}`;
      const fullTokens = estimateTokens(fullBlock);

      if (excludedSet.has(capsuleId)) {
        capsules.push({
          id: capsuleId,
          layer: "L3",
          label: "近三章细纲",
          tokens: fullTokens,
          removable: true,
          included: false,
          trimmed: false,
          excludedByUser: true,
          reason: "excluded_by_user",
        });
      } else if (usedTokens + fullTokens <= hardCapTokens) {
        usedTokens += fullTokens;
        markdownSections.push(fullBlock);
        capsules.push({
          id: capsuleId,
          layer: "L3",
          label: "近三章细纲",
          tokens: fullTokens,
          removable: true,
          included: true,
          trimmed: false,
          excludedByUser: false,
        });
      } else {
        // 预算不足时保最新章，按近到远尽量装入
        const kept: string[] = [];
        for (const line of allLines) {
          const candidate = `## 近三章细纲（L3）\n${[...kept, line].join("\n")}`;
          if (usedTokens + estimateTokens(candidate) <= hardCapTokens) {
            kept.push(line);
          } else {
            break;
          }
        }
        if (kept.length > 0) {
          const partialBlock = `## 近三章细纲（L3）\n${kept.join("\n")}`;
          const tok = estimateTokens(partialBlock);
          usedTokens += tok;
          markdownSections.push(partialBlock);
          capsules.push({
            id: capsuleId,
            layer: "L3",
            label: "近三章细纲",
            tokens: tok,
            removable: true,
            included: true,
            trimmed: true,
            excludedByUser: false,
            reason: "partial_recent_chapters",
          });
        } else {
          capsules.push({
            id: capsuleId,
            layer: "L3",
            label: "近三章细纲",
            tokens: fullTokens,
            removable: true,
            included: false,
            trimmed: true,
            excludedByUser: false,
            reason: "budget_exceeded",
          });
        }
      }
    }
  }

  // 3.3 l3:volume（当前所属卷宏观卷纲）
  const volumeRow = db
    .prepare(`
      SELECT id, start_seq, end_seq, content
      FROM summaries
      WHERE level = 'volume'
        AND status = 'verified'
        AND start_seq <= ?
        AND end_seq >= ?
      ORDER BY end_seq DESC
      LIMIT 1
    `)
    .get(targetSeq, targetSeq) as { id: string; start_seq: number; end_seq: number; content: string } | undefined;

  if (volumeRow && volumeRow.content.trim()) {
    const capsuleId = "l3:volume";
    const block = `## 当前卷宏观卷纲（第${volumeRow.start_seq}–${volumeRow.end_seq}章${currentVolumeNo ? `·第${currentVolumeNo}卷` : ""}）\n${volumeRow.content.trim()}`;
    const tok = estimateTokens(block);
    if (excludedSet.has(capsuleId)) {
      capsules.push({
        id: capsuleId,
        layer: "L3",
        label: "当前卷宏观卷纲",
        tokens: tok,
        removable: true,
        included: false,
        trimmed: false,
        excludedByUser: true,
        reason: "excluded_by_user",
      });
    } else if (usedTokens + tok <= hardCapTokens) {
      usedTokens += tok;
      markdownSections.push(block);
      capsules.push({
        id: capsuleId,
        layer: "L3",
        label: "当前卷宏观卷纲",
        tokens: tok,
        removable: true,
        included: true,
        trimmed: false,
        excludedByUser: false,
      });
    } else {
      capsules.push({
        id: capsuleId,
        layer: "L3",
        label: "当前卷宏观卷纲",
        tokens: tok,
        removable: true,
        included: false,
        trimmed: true,
        excludedByUser: false,
        reason: "budget_exceeded",
      });
    }
  }

  // 3.4 l3:arcs（历史 10 章单元归档摘要，由近到远装入）
  const { verifiedArcs, staleArcRanges } = getUnitSummariesForContext(db, targetSeq);
  if (verifiedArcs.length > 0) {
    const capsuleId = "l3:arcs";
    const arcLines = verifiedArcs.map((arc) => `- 第${arc.startSeq}–${arc.endSeq}章归档：${arc.content.trim()}`);
    const fullBlock = `## 历史十章单元归档（L3）\n${arcLines.join("\n")}`;
    const fullTokens = estimateTokens(fullBlock);

    if (excludedSet.has(capsuleId)) {
      capsules.push({
        id: capsuleId,
        layer: "L3",
        label: "历史十章单元归档",
        tokens: fullTokens,
        removable: true,
        included: false,
        trimmed: false,
        excludedByUser: true,
        reason: "excluded_by_user",
      });
    } else if (usedTokens + fullTokens <= hardCapTokens) {
      usedTokens += fullTokens;
      markdownSections.push(fullBlock);
      capsules.push({
        id: capsuleId,
        layer: "L3",
        label: "历史十章单元归档",
        tokens: fullTokens,
        removable: true,
        included: true,
        trimmed: false,
        excludedByUser: false,
      });
    } else {
      const kept: string[] = [];
      for (const line of arcLines) {
        const candidate = `## 历史十章单元归档（L3）\n${[...kept, line].join("\n")}`;
        if (usedTokens + estimateTokens(candidate) <= hardCapTokens) {
          kept.push(line);
        } else {
          break;
        }
      }
      if (kept.length > 0) {
        const partial = `## 历史十章单元归档（L3）\n${kept.join("\n")}`;
        const tok = estimateTokens(partial);
        usedTokens += tok;
        markdownSections.push(partial);
        capsules.push({
          id: capsuleId,
          layer: "L3",
          label: "历史十章单元归档",
          tokens: tok,
          removable: true,
          included: true,
          trimmed: true,
          excludedByUser: false,
          reason: "partial_arcs",
        });
      } else {
        capsules.push({
          id: capsuleId,
          layer: "L3",
          label: "历史十章单元归档",
          tokens: fullTokens,
          removable: true,
          included: false,
          trimmed: true,
          excludedByUser: false,
          reason: "budget_exceeded",
        });
      }
    }
  }

  // ===================== Priority 4: L1 本章相关静态设定卡（最先让步） =====================
  const l1EntityIdSet = new Set<string>(castIds);
  const outlineHint = input.outlineHintText?.trim() ?? "";
  if (outlineHint) {
    for (const ent of allEntities) {
      if (outlineHint.includes(ent.name) || ent.aliases.some((alias) => alias && outlineHint.includes(alias))) {
        l1EntityIdSet.add(ent.id);
      }
    }
  }
  if (includedHookIds.length > 0) {
    const marks = includedHookIds.map(() => "?").join(", ");
    const linkedRows = db
      .prepare(`SELECT DISTINCT entity_id FROM hook_entities WHERE hook_id IN (${marks})`)
      .all(...includedHookIds) as Array<{ entity_id: string }>;
    for (const row of linkedRows) {
      if (entityById.has(row.entity_id)) l1EntityIdSet.add(row.entity_id);
    }
  }

  const l1Candidates = [...l1EntityIdSet]
    .map((id) => entityById.get(id)!)
    .filter(Boolean)
    .sort((a, b) => {
      const diff = L1_TYPE_PRIORITY[a.type] - L1_TYPE_PRIORITY[b.type];
      if (diff !== 0) return diff;
      const aCast = castIdSet.has(a.id) ? 0 : 1;
      const bCast = castIdSet.has(b.id) ? 0 : 1;
      if (aCast !== bCast) return aCast - bCast;
      return a.id.localeCompare(b.id);
    });

  const l1Blocks: string[] = [];
  for (const ent of l1Candidates) {
    const capsuleId = `l1:entity:${ent.id}`;
    const cardText = readEntityL1Markdown(input.novelId, ent);
    const tok = estimateTokens(cardText);

    if (excludedSet.has(capsuleId)) {
      capsules.push({
        id: capsuleId,
        layer: "L1",
        label: `设定卡：${ent.name}`,
        tokens: tok,
        removable: true,
        included: false,
        trimmed: false,
        excludedByUser: true,
        reason: "excluded_by_user",
      });
      continue;
    }

    if (usedTokens + tok <= hardCapTokens) {
      usedTokens += tok;
      l1Blocks.push(cardText);
      capsules.push({
        id: capsuleId,
        layer: "L1",
        label: `设定卡：${ent.name}`,
        tokens: tok,
        removable: true,
        included: true,
        trimmed: false,
        excludedByUser: false,
      });
    } else {
      capsules.push({
        id: capsuleId,
        layer: "L1",
        label: `设定卡：${ent.name}`,
        tokens: tok,
        removable: true,
        included: false,
        trimmed: true,
        excludedByUser: false,
        reason: "budget_exceeded",
      });
    }
  }
  if (l1Blocks.length > 0) {
    markdownSections.push(`## 本章相关静态设定卡（L1）\n${l1Blocks.join("\n\n")}`);
  }

  const usagePercent = hardCapTokens > 0 ? Math.round((usedTokens / hardCapTokens) * 100) : 100;

  return {
    targetSeq,
    contextWindow,
    rawWindow20Percent,
    hardCapTokens,
    usedTokens,
    usagePercent,
    overflowWarning,
    staleArcRanges,
    capsules,
    systemConstraintBlock,
    contextBlocksMarkdown: markdownSections.join("\n\n"),
  };
}
