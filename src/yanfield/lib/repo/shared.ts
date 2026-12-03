/**
 * 仓储层共享工具函数与幂等还原标识
 */
import { boolOf, nowIso, run, toJson, type Row } from "../db";
import type { ID } from "../types";

/** Restoring an undone deletion keeps the original ID and timestamps so references and version checks still match. */
export interface KeptIdentity {
  id: ID;
  createdAt: string;
  updatedAt: string;
}

export const s = (v: unknown, d = ""): string => (typeof v === "string" ? v : v == null ? d : String(v));

export const n = (v: unknown, d = 0): number => {
  const x = Number(v);
  return Number.isFinite(x) ? x : d;
};

export const b = (v: unknown): boolean => boolOf(v);

export function norm(v: unknown): unknown {
  if (v === undefined) return undefined;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (v !== null && typeof v === "object") return toJson(v);
  return v;
}

/** 按列映射打补丁；undefined 字段跳过，自动刷新 updated_at */
export function patch<T extends Row>(
  table: string,
  id: string,
  cols: Record<string, string>,
  data: Record<string, unknown>,
  jsonKeys: string[] = [],
  hasUpdatedAt = true,
  updatedAt?: string,
): void {
  const sets: string[] = [];
  const params: unknown[] = [];
  for (const [key, col] of Object.entries(cols)) {
    let value = data[key];
    if (value === undefined) continue;
    if (jsonKeys.includes(key) && value !== null && typeof value !== "string") value = toJson(value);
    sets.push(`"${col}" = ?`);
    params.push(norm(value));
  }
  if (sets.length === 0) return;
  if (hasUpdatedAt) sets.push(`"updated_at" = ?`);
  if (hasUpdatedAt) params.push(updatedAt ?? nowIso());
  run(`UPDATE ${table} SET ${sets.join(", ")} WHERE id = ?`, [...params, id]);
}
