/**
 * 统计总览 / 闪念收件箱 / 全文检索 仓储
 */
import { all, get, nowIso, run, type Row } from "../db";
import { currentStreak, fillDailySeries } from "../stats/trends";
import type { DashboardStats, SearchResult, SparkNote } from "../types";
import { uid } from "../ui/cn";
import { getEffectiveAiPricing } from "./ai";
import { getChapter, getNovel, listNovels } from "./manuscript";
import { localDayRange, tokenBucket } from "./metrics";
import { n, s } from "./shared";

/* ============================== 字数统计 ============================== */

export function getStats(): DashboardStats {
  const totalWords = n(get<{ v: number }>("SELECT COALESCE(SUM(word_count),0) AS v FROM chapters")?.v);
  const chapterCount = n(get<{ v: number }>("SELECT COUNT(*) AS v FROM chapters")?.v);
  const doneChapters = n(get<{ v: number }>("SELECT COUNT(*) AS v FROM chapters WHERE status = 'done'")?.v);
  const novelCount = n(get<{ v: number }>("SELECT COUNT(*) AS v FROM novels")?.v);
  const today = new Date().toISOString().slice(0, 10);
  const todayWords = n(get<{ v: number }>("SELECT COALESCE(words,0) AS v FROM word_snapshots WHERE date = ?", [today])?.v);
  const snapshotRows = all<Row>("SELECT date, words, ai_tokens FROM word_snapshots ORDER BY date DESC LIMIT 365");
  const snapshotPoints = snapshotRows.map((row) => ({ date: s(row.date), words: n(row.words) }));
  const weekWords = fillDailySeries(snapshotPoints, today, 7).reduce((sum, point) => sum + point.words, 0);
  const aiCalls = n(get<{ v: number }>("SELECT COUNT(*) AS v FROM ai_logs")?.v);
  const totals = tokenBucket("");
  const todayRange = localDayRange();
  const todayAi = tokenBucket("WHERE created_at >= ? AND created_at < ?", [todayRange.start, todayRange.end]);
  const aiTokens = totals.promptTokens + totals.completionTokens;
  const tokensByDate = new Map(snapshotRows.map((row) => [s(row.date), n(row.ai_tokens)]));
  const daily = fillDailySeries(snapshotPoints, today, 14)
    .map((point) => ({ ...point, aiTokens: tokensByDate.get(point.date) ?? 0 }));
  const streakDays = currentStreak(fillDailySeries(snapshotPoints, today, 365));
  return {
    totalWords,
    todayWords,
    weekWords,
    novelCount,
    chapterCount,
    doneChapters,
    aiCalls,
    aiTokens,
    aiPromptTokens: totals.promptTokens,
    aiCachedInputTokens: totals.cachedInputTokens,
    aiCacheReportedInputTokens: totals.cacheReportedInputTokens,
    aiCompletionTokens: totals.completionTokens,
    todayAiCalls: todayAi.calls,
    todayPromptTokens: todayAi.promptTokens,
    todayCachedInputTokens: todayAi.cachedInputTokens,
    todayCacheReportedInputTokens: todayAi.cacheReportedInputTokens,
    todayCompletionTokens: todayAi.completionTokens,
    aiPricing: getEffectiveAiPricing(),
    streakDays,
    daily,
    recentNovels: listNovels().slice(0, 4).map((nv) => ({
      id: nv.id, title: nv.title, genre: nv.genre, coverKey: nv.coverKey, updatedAt: nv.updatedAt, wordGoal: nv.wordGoal,
    })),
  };
}

/* ============================== 闪念收件箱 ============================== */

function sparkFromRow(row: Row): SparkNote {
  return {
    id: s(row.id),
    novelId: row.novel_id == null ? null : s(row.novel_id),
    chapterId: row.chapter_id == null ? null : s(row.chapter_id),
    content: s(row.content),
    source: row.source === "voice" || row.source === "import" ? row.source : "manual",
    status: row.status === "converted" || row.status === "done" ? row.status : "inbox",
    createdAt: s(row.created_at),
    updatedAt: s(row.updated_at),
  };
}

export function listSparkNotes(novelId?: string | null): SparkNote[] {
  const rows = novelId
    ? all<Row>("SELECT * FROM spark_notes WHERE novel_id = ? OR novel_id IS NULL ORDER BY updated_at DESC LIMIT 500", [novelId])
    : all<Row>("SELECT * FROM spark_notes ORDER BY updated_at DESC LIMIT 500");
  return rows.map(sparkFromRow);
}

export function getSparkNote(id: string): SparkNote | undefined {
  const row = get<Row>("SELECT * FROM spark_notes WHERE id = ?", [id]);
  return row ? sparkFromRow(row) : undefined;
}

export function createSparkNote(input: { content: string; novelId?: string | null; chapterId?: string | null; source?: SparkNote["source"] }): SparkNote {
  const content = input.content.trim().slice(0, 20000);
  if (!content) throw new Error("闪念内容不能为空");
  const novelId = input.novelId ?? null;
  const chapterId = input.chapterId ?? null;
  if (novelId && !getNovel(novelId)) throw new Error("作品不存在");
  if (chapterId && (!novelId || getChapter(chapterId)?.novelId !== novelId)) throw new Error("章节不属于该作品");
  const now = nowIso();
  const id = uid("spark");
  run("INSERT INTO spark_notes (id,novel_id,chapter_id,content,source,status,created_at,updated_at) VALUES (?,?,?,?,?,'inbox',?,?)", [
    id, novelId, chapterId, content, input.source === "voice" || input.source === "import" ? input.source : "manual", now, now,
  ]);
  return sparkFromRow(get<Row>("SELECT * FROM spark_notes WHERE id = ?", [id])!);
}

export function updateSparkNote(id: string, data: Partial<Pick<SparkNote, "content" | "novelId" | "chapterId" | "status">>, expectedUpdatedAt?: string): SparkNote {
  const current = get<Row>("SELECT * FROM spark_notes WHERE id = ?", [id]);
  if (!current) throw new Error("闪念不存在");
  if (expectedUpdatedAt && s(current.updated_at) !== expectedUpdatedAt) throw new Error("闪念已被其他操作修改，请刷新后重试");
  const novelId = data.novelId === undefined ? (current.novel_id == null ? null : s(current.novel_id)) : data.novelId;
  const chapterId = data.chapterId === undefined ? (current.chapter_id == null ? null : s(current.chapter_id)) : data.chapterId;
  if (novelId && !getNovel(novelId)) throw new Error("作品不存在");
  if (chapterId && (!novelId || getChapter(chapterId)?.novelId !== novelId)) throw new Error("章节不属于该作品");
  const content = data.content === undefined ? s(current.content) : data.content.trim().slice(0, 20000);
  if (!content) throw new Error("闪念内容不能为空");
  const status = data.status === "converted" || data.status === "done" ? data.status : "inbox";
  run("UPDATE spark_notes SET novel_id=?,chapter_id=?,content=?,status=?,updated_at=? WHERE id=?", [novelId, chapterId, content, status, nowIso(), id]);
  return sparkFromRow(get<Row>("SELECT * FROM spark_notes WHERE id = ?", [id])!);
}

export function deleteSparkNote(id: string): void {
  run("DELETE FROM spark_notes WHERE id = ?", [id]);
}

/* ============================== 全文检索 ============================== */

export function search(q: string, novelId?: string): SearchResult[] {
  const query = q.trim();
  if (!query) return [];
  const scope = novelId ? " AND novel_id = ?" : "";
  const params = novelId ? [novelId] : [];
  const clean = (text: string) => text.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 180);
  const items: SearchResult[] = [];
  if (query.length >= 3) {
    const match = `"${query.replace(/"/g, '""')}"`;
    const rows = all<Row>(`SELECT novel_id,type,entity_id,title,content,
      snippet(yanfield_fts,4,'[',']','…',24) AS hit
      FROM yanfield_fts WHERE yanfield_fts MATCH ?${scope}
      ORDER BY bm25(yanfield_fts) LIMIT 40`, [match, ...params]);
    for (const row of rows) {
      const type = s(row.type) as SearchResult["type"];
      const id = s(row.entity_id);
      items.push({
        type, id, novelId: s(row.novel_id), title: s(row.title),
        snippet: clean(s(row.hit) || s(row.content)),
        ...(type === "chapter" ? { chapterId: id } : {}),
      });
    }
    return items;
  }
  const like = `%${query.replace(/[%_]/g, "")}%`;
  for (const r of all<Row>(`SELECT id,title,synopsis FROM novels WHERE (title LIKE ? OR synopsis LIKE ?)${novelId ? " AND id = ?" : ""} LIMIT 10`, [like, like, ...params])) {
    items.push({ type: "novel", id: s(r.id), novelId: s(r.id), title: s(r.title), snippet: clean(s(r.synopsis)) });
  }
  for (const r of all<Row>(`SELECT id,novel_id,title,substr(content,1,240) AS c FROM chapters WHERE (title LIKE ? OR content LIKE ?)${scope} LIMIT 15`, [like, like, ...params])) {
    items.push({ type: "chapter", id: s(r.id), novelId: s(r.novel_id), title: s(r.title), snippet: clean(s(r.c)), chapterId: s(r.id) });
  }
  for (const r of all<Row>(`SELECT id,novel_id,name,identity FROM characters WHERE (name LIKE ? OR identity LIKE ?)${scope} LIMIT 10`, [like, like, ...params])) {
    items.push({ type: "character", id: s(r.id), novelId: s(r.novel_id), title: s(r.name), snippet: clean(s(r.identity)) });
  }
  for (const r of all<Row>(`SELECT id,novel_id,title,summary FROM world_settings WHERE (title LIKE ? OR summary LIKE ?)${scope} LIMIT 10`, [like, like, ...params])) {
    items.push({ type: "world", id: s(r.id), novelId: s(r.novel_id), title: s(r.title), snippet: clean(s(r.summary)) });
  }
  for (const r of all<Row>(`SELECT id,novel_id,name,summary FROM locations WHERE (name LIKE ? OR summary LIKE ? OR aliases LIKE ?)${scope} LIMIT 10`, [like, like, like, ...params])) {
    items.push({ type: "location", id: s(r.id), novelId: s(r.novel_id), title: s(r.name), snippet: clean(s(r.summary)) });
  }
  for (const r of all<Row>(`SELECT id,novel_id,title,description FROM foreshadows WHERE (title LIKE ? OR description LIKE ?)${scope} LIMIT 10`, [like, like, ...params])) {
    items.push({ type: "foreshadow", id: s(r.id), novelId: s(r.novel_id), title: s(r.title), snippet: clean(s(r.description)) });
  }
  for (const r of all<Row>(`SELECT id,novel_id,chapter_title,chapter_summary FROM story_archives WHERE chapter_summary LIKE ?${scope} LIMIT 10`, [like, ...params])) {
    items.push({ type: "archive", id: s(r.id), novelId: s(r.novel_id), title: s(r.chapter_title), snippet: clean(s(r.chapter_summary)) });
  }
  return items.slice(0, 40);
}
