/** `.yf-memes.json` 梗包格式、校验与合并计划（纯函数，不含数据库）。 */

import type { MemeAdaptation, MemeIntensity } from "@/lib/types";
import { normalizeMemePhrase } from "./phrase";

export const MEME_PACK_FORMAT = "yanfield-memes";
export const MEME_PACK_VERSION = 1;
export const MEME_PACK_LIMITS = {
  maxMemes: 500,
  maxPhrase: 120,
  maxCategory: 40,
  maxTone: 40,
  maxSource: 200,
  maxTags: 10,
  maxTag: 24,
  maxCooldownDays: 365,
} as const;

export interface MemePackItem {
  phrase: string;
  category?: string;
  tags?: string[];
  tone?: string;
  intensity?: MemeIntensity;
  adaptation?: MemeAdaptation;
  cooldownDays?: number;
  /** 纯文本来源说明，不允许 URL。 */
  source?: string;
}

export interface MemePack {
  format: typeof MEME_PACK_FORMAT;
  version: typeof MEME_PACK_VERSION;
  scope: "library" | "book";
  novelId?: string | null;
  exportedAt?: string;
  memes: MemePackItem[];
}

export interface MemePackParseResult {
  pack: MemePack | null;
  errors: string[];
}

export type MemePackMergeStrategy = "skip" | "update" | "replace";

export interface MemePackMergePlan {
  create: MemePackItem[];
  update: Array<{ id: string; item: MemePackItem }>;
  /** replace 策略下，包里已不存在的同 scope 梗（repo 负责软删除）。 */
  deleteIds: string[];
}

export interface MemePackExisting {
  id: string;
  novelId: string | null;
  normalizedPhrase: string;
  deletedAt?: string | null;
}

const INTENSITIES: MemeIntensity[] = ["light", "medium", "heavy"];
const ADAPTATIONS: MemeAdaptation[] = ["auto", "direct", "adapted"];
const URL_LIKE = /(?:[a-z][a-z0-9+.-]*:\/\/|^www\.)/i;

function text(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length > max) return null;
  return trimmed;
}

export function parseMemePack(value: unknown): MemePackParseResult {
  const errors: string[] = [];
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { pack: null, errors: ["梗包必须是对象"] };
  }
  const source = value as Record<string, unknown>;
  if (source.format !== MEME_PACK_FORMAT) errors.push("format 必须是 yanfield-memes");
  if (source.version !== MEME_PACK_VERSION) errors.push(`version 必须是 ${MEME_PACK_VERSION}`);
  if (source.scope !== "library" && source.scope !== "book") errors.push("scope 必须是 library 或 book");
  if (source.scope === "book" && typeof source.novelId !== "string") errors.push("book 梗包必须提供 novelId");
  if (source.exportedAt !== undefined && (typeof source.exportedAt !== "string" || !Number.isFinite(Date.parse(source.exportedAt)))) {
    errors.push("exportedAt 必须是 ISO 时间");
  }
  if (!Array.isArray(source.memes) || source.memes.length < 1 || source.memes.length > MEME_PACK_LIMITS.maxMemes) {
    errors.push(`memes 必须是 1–${MEME_PACK_LIMITS.maxMemes} 条`);
  }
  const memes: MemePackItem[] = [];
  const seen = new Set<string>();
  for (const [index, raw] of (Array.isArray(source.memes) ? source.memes : []).entries()) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
      errors.push(`memes[${index}] 必须是对象`);
      continue;
    }
    const item = raw as Record<string, unknown>;
    const phrase = text(item.phrase, MEME_PACK_LIMITS.maxPhrase);
    const normalized = phrase ? normalizeMemePhrase(phrase) : "";
    if (!phrase || !normalized) {
      errors.push(`memes[${index}].phrase 不能为空或超过 ${MEME_PACK_LIMITS.maxPhrase} 字`);
      continue;
    }
    if (seen.has(normalized)) {
      errors.push(`memes[${index}].phrase 与包内其他梗重复`);
      continue;
    }
    seen.add(normalized);

    const category = item.category === undefined ? "通用" : text(item.category, MEME_PACK_LIMITS.maxCategory);
    if (category === null || category === "") {
      errors.push(`memes[${index}].category 超过 ${MEME_PACK_LIMITS.maxCategory} 字`);
      continue;
    }
    const tone = item.tone === undefined ? "" : text(item.tone, MEME_PACK_LIMITS.maxTone);
    if (tone === null) {
      errors.push(`memes[${index}].tone 超过 ${MEME_PACK_LIMITS.maxTone} 字`);
      continue;
    }
    const sourceText = item.source === undefined ? "" : text(item.source, MEME_PACK_LIMITS.maxSource);
    if (sourceText === null || URL_LIKE.test(sourceText)) {
      errors.push(`memes[${index}].source 只能是纯文本，且不能是 URL`);
      continue;
    }
    let tags: string[] = [];
    if (item.tags !== undefined) {
      if (!Array.isArray(item.tags) || item.tags.length > MEME_PACK_LIMITS.maxTags) {
        errors.push(`memes[${index}].tags 最多 ${MEME_PACK_LIMITS.maxTags} 个`);
        continue;
      }
      tags = [...new Set(item.tags.map((tag) => typeof tag === "string" ? tag.trim().slice(0, MEME_PACK_LIMITS.maxTag) : "").filter(Boolean))];
    }
    const intensity = item.intensity === undefined ? "medium" : item.intensity;
    if (!INTENSITIES.includes(intensity as MemeIntensity)) {
      errors.push(`memes[${index}].intensity 无效`);
      continue;
    }
    const adaptation = item.adaptation === undefined ? "auto" : item.adaptation;
    if (!ADAPTATIONS.includes(adaptation as MemeAdaptation)) {
      errors.push(`memes[${index}].adaptation 无效`);
      continue;
    }
    const cooldownRaw = item.cooldownDays === undefined ? 14 : Number(item.cooldownDays);
    if (!Number.isInteger(cooldownRaw) || cooldownRaw < 0 || cooldownRaw > MEME_PACK_LIMITS.maxCooldownDays) {
      errors.push(`memes[${index}].cooldownDays 必须是 0–${MEME_PACK_LIMITS.maxCooldownDays} 的整数`);
      continue;
    }
    memes.push({
      phrase,
      category,
      tags,
      tone,
      intensity: intensity as MemeIntensity,
      adaptation: adaptation as MemeAdaptation,
      cooldownDays: cooldownRaw,
      source: sourceText,
    });
  }
  if (errors.length) return { pack: null, errors };
  return {
    pack: {
      format: MEME_PACK_FORMAT,
      version: MEME_PACK_VERSION,
      scope: source.scope as "library" | "book",
      novelId: source.scope === "book" ? String(source.novelId) : null,
      exportedAt: typeof source.exportedAt === "string" ? source.exportedAt : new Date().toISOString(),
      memes,
    },
    errors: [],
  };
}

export function serializeMemePack(input: {
  scope: "library" | "book";
  novelId?: string | null;
  memes: MemePackItem[];
  exportedAt?: string;
}): MemePack {
  return {
    format: MEME_PACK_FORMAT,
    version: MEME_PACK_VERSION,
    scope: input.scope,
    novelId: input.scope === "book" ? input.novelId ?? null : null,
    exportedAt: input.exportedAt ?? new Date().toISOString(),
    memes: input.memes.map((item) => ({ ...item })),
  };
}

/** 计算导入计划；repo 负责实际写入。 */
export function mergeMemePack(input: {
  existing: MemePackExisting[];
  pack: MemePack;
  novelId: string | null;
  strategy: MemePackMergeStrategy;
}): MemePackMergePlan {
  const targetNovelId = input.pack.scope === "book" ? input.novelId : null;
  const scopeExisting = input.existing.filter((meme) =>
    (meme.novelId ?? null) === targetNovelId && !meme.deletedAt,
  );
  const byPhrase = new Map(scopeExisting.map((meme) => [meme.normalizedPhrase, meme]));
  const incoming = new Set(input.pack.memes.map((item) => normalizeMemePhrase(item.phrase)));
  const create: MemePackItem[] = [];
  const update: MemePackMergePlan["update"] = [];
  for (const item of input.pack.memes) {
    const match = byPhrase.get(normalizeMemePhrase(item.phrase));
    if (!match) {
      create.push(item);
    } else if (input.strategy !== "skip") {
      update.push({ id: match.id, item });
    }
  }
  const deleteIds = input.strategy === "replace"
    ? scopeExisting.filter((meme) => !incoming.has(meme.normalizedPhrase)).map((meme) => meme.id)
    : [];
  return { create, update, deleteIds };
}
