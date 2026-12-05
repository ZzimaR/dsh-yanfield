/**
 * 字数快照与 AI 用量统计辅助函数
 */
import { get, nowIso, run, type Row } from "../db";
import type { ID } from "../types";
import { n } from "./shared";

function bumpWordSnapshot(delta: number, tokens = 0, novelId?: ID): void {
  const date = new Date().toISOString().slice(0, 10);
  run(
    `INSERT INTO word_snapshots (date, words, ai_tokens) VALUES (?, ?, ?)
     ON CONFLICT(date) DO UPDATE SET words = MAX(0, words + excluded.words), ai_tokens = ai_tokens + excluded.ai_tokens`,
    [date, delta, tokens],
  );
  if (novelId && delta) {
    const now = nowIso();
    run(
      `INSERT INTO writing_daily (novel_id,date,words,created_at,updated_at) VALUES (?,?,?,?,?)
       ON CONFLICT(novel_id,date) DO UPDATE SET words = MAX(0, words + excluded.words), updated_at = excluded.updated_at`,
      [novelId, date, delta, now, now],
    );
  }
}

export function localDayRange(now = new Date()): { start: string; end: string } {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const end = new Date(start);
  end.setDate(end.getDate() + 1);
  return { start: start.toISOString(), end: end.toISOString() };
}

export function tokenBucket(
  where: string,
  params: unknown[] = [],
): {
  calls: number;
  promptTokens: number;
  completionTokens: number;
  cachedInputTokens: number;
  cacheReportedInputTokens: number;
} {
  const row = get<Row>(
    `SELECT COUNT(*) AS calls, COALESCE(SUM(prompt_tokens),0) AS prompt, COALESCE(SUM(completion_tokens),0) AS completion, COALESCE(SUM(cached_input_tokens),0) AS cached, COALESCE(SUM(cache_reported_input_tokens),0) AS cache_reported FROM ai_logs ${where}`,
    params,
  );
  return {
    calls: n(row?.calls),
    promptTokens: n(row?.prompt),
    completionTokens: n(row?.completion),
    cachedInputTokens: n(row?.cached),
    cacheReportedInputTokens: n(row?.cache_reported),
  };
}

export function recordWordDelta(delta: number, novelId?: ID): void {
  if (!delta) return;
  bumpWordSnapshot(delta, 0, novelId);
}

export function recordAiTokens(tokens: number): void {
  if (!tokens) return;
  bumpWordSnapshot(0, tokens);
}
