import { ApiError } from "@/lib/api-utils";
import { all, get } from "@/lib/db";
import * as repo from "@/lib/repo";
import type { NovelWritingStats } from "@/lib/types";
import { currentStreak, fillDailySeries, forecastGoal, summarizeChapters, summarizeDailySeries, weeklyBuckets, type DailyWordPoint } from "./trends";

export function getNovelWritingStats(novelId: string, days = 14, now = new Date(), locale: "zh" | "en" = "zh"): NovelWritingStats {
  if (!Number.isInteger(days) || days < 1 || days > 90) throw new ApiError("统计天数必须是 1 到 90 之间的整数", 400);
  const tree = repo.getNovelTree(novelId);
  if (!tree) throw new ApiError("作品不存在", 404);
  if (!Number.isFinite(now.getTime())) throw new ApiError("统计日期无效", 400);
  const endDay = now.toISOString().slice(0, 10);
  const rows = all<{ date: string; words: number }>("SELECT date,words FROM writing_daily WHERE novel_id = ? AND date <= ? ORDER BY date", [novelId, endDay]);
  const points: DailyWordPoint[] = rows.map((row) => ({ date: String(row.date), words: Number(row.words) }));
  const recordedWords = Number(get<{ words: number }>("SELECT COALESCE(SUM(words),0) AS words FROM writing_daily WHERE novel_id = ? AND date <= ?", [novelId, endDay])?.words ?? 0);
  const extended = fillDailySeries(points, endDay, Math.max(days, 30));
  const daily = extended.slice(-days);
  const weekWords = extended.slice(-7).reduce((sum, point) => sum + point.words, 0);
  const monthWords = extended.slice(-30).reduce((sum, point) => sum + point.words, 0);
  const summary = summarizeDailySeries(daily);
  const todayWords = daily.at(-1)?.words ?? 0;
  const chapters = [
    ...tree.volumes.flatMap((volume) => volume.chapters.map((chapter) => ({ chapter, volumeTitle: volume.title }))),
    ...tree.looseChapters.map((chapter) => ({ chapter, volumeTitle: locale === "zh" ? "未分卷章节" : "Unfiled chapters" })),
  ];
  const chapterRows = chapters.map(({ chapter, volumeTitle }, index) => ({ id: chapter.id, title: chapter.title, volumeTitle, order: index + 1, wordCount: chapter.wordCount, status: chapter.status }));
  const distribution = summarizeChapters(chapterRows, { shortBelow: distributionThreshold(chapterRows, 0.5), longAbove: distributionThreshold(chapterRows, 1.5) });
  const manuscriptWords = chapterRows.reduce((sum, chapter) => sum + chapter.wordCount, 0);
  const targetWords = Math.max(0, tree.novel.wordGoal);
  const dailyTargetWords = Math.max(0, repo.getSettings().dailyWordGoal);
  const forecast = forecastGoal(manuscriptWords, targetWords, summary.averagePerCalendarDay, endDay);
  return {
    novelId,
    generatedAt: now.toISOString(),
    timeZone: "UTC",
    range: { days, endDay },
    totalWords: manuscriptWords,
    todayWords,
    weekWords,
    monthWords,
    recordedWords,
    currentStreak: currentStreak(fillDailySeries(points, endDay, 365)),
    daily,
    weekly: weeklyBuckets(extended, 4),
    summary,
    chapters: chapterRows,
    distribution,
    goal: {
      targetWords,
      dailyTargetWords,
      todayWords,
      dailyPercent: dailyTargetWords > 0 ? Math.min(100, Math.round((todayWords / dailyTargetWords) * 100)) : 0,
      totalPercent: targetWords > 0 ? Math.min(100, Math.round((manuscriptWords / targetWords) * 100)) : 0,
      ...forecast,
    },
  };
}

function distributionThreshold(chapters: Array<{ wordCount: number }>, ratio: number): number | undefined {
  if (!chapters.length) return undefined;
  return Math.max(1, Math.round(chapters.reduce((sum, chapter) => sum + chapter.wordCount, 0) / chapters.length * ratio));
}
