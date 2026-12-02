/**
 * 热梗短语规范化（纯函数）。
 *
 * 规则：NFKC + trim + 折叠空白 + 英文小写 + 去首尾标点/符号。
 * 只用于去重与检索，不改变作者看到的原文 phrase。
 */

const EDGE_TRIM = /^[\p{P}\p{S}\s]+|[\p{P}\p{S}\s]+$/gu;

export function normalizeMemePhrase(input: string): string {
  return String(input ?? "")
    .normalize("NFKC")
    .trim()
    .replace(/\s+/gu, " ")
    .toLowerCase()
    .replace(EDGE_TRIM, "")
    .trim();
}

/** 同一本书（全局传 null）内的去重键；与 SQL 部分唯一索引保持一致。 */
export function memeScopeKey(novelId: string | null | undefined, normalizedPhrase: string): string {
  return `${novelId ?? ""}\u0000${normalizedPhrase}`;
}

export function isValidMemePhrase(input: string, maxLength = 120): boolean {
  const normalized = normalizeMemePhrase(input);
  return Boolean(normalized) && normalized.length <= maxLength;
}
