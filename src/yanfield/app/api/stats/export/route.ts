import { ApiError, handle } from "@/lib/api-utils";
import { queryParam, requireQueryParam } from "@/app/api/_lib/http";
import { safeFileName } from "@/app/api/_lib/export";
import * as repo from "@/lib/repo";
import { getNovelWritingStats } from "@/lib/stats/service";
import { toCsv, type CsvValue } from "@/lib/stats/csv";
import { isValidDayKey } from "@/lib/stats/trends";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function attachment(body: string, fileName: string, contentType: string): Response {
  return new Response(body, {
    status: 200,
    headers: new Headers({
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename="yanfield-stats.${fileName.endsWith(".csv") ? "csv" : "json"}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      "Cache-Control": "no-store",
    }),
  });
}

export const GET = handle(async (request) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const novel = repo.getNovel(novelId);
  if (!novel) throw new ApiError("作品不存在", 404);
  const format = queryParam(request, "format") ?? "json";
  if (format !== "json" && format !== "csv") throw new ApiError("统计导出格式仅支持 json 或 csv", 400);
  const days = Number(queryParam(request, "days") ?? 30);
  const locale = queryParam(request, "locale") === "en" ? "en" : "zh";
  const date = queryParam(request, "date");
  if (date && !isValidDayKey(date)) throw new ApiError("统计日期无效", 400);
  const now = date ? new Date(`${date}T00:00:00.000Z`) : new Date();
  const stats = getNovelWritingStats(novelId, days, now, locale);
  const base = `${safeFileName(novel.title)}-stats-${stats.range.endDay}`;
  if (format === "json") {
    return attachment(JSON.stringify({ format: "yanfield-writing-stats", version: 1, stats }, null, 2), `${base}.json`, "application/json; charset=utf-8");
  }
  const rows: CsvValue[][] = [
    ["summary", "", "", "", "novel_id", novel.id, "", "", "", ""],
    ["summary", "", "", "", "title", novel.title, "", "", "", ""],
    ["summary", "", "", "", "generated_at", stats.generatedAt, "", "", "", ""],
    ["summary", "", "", "", "time_zone", stats.timeZone, "", "", "", ""],
    ["summary", "", "", "", "manuscript_words", stats.totalWords, "words", "", "", ""],
    ["summary", "", "", "", "recorded_words", stats.recordedWords, "words", "", "", ""],
    ["summary", "", "", "", "today_words", stats.todayWords, "words", "", "", ""],
    ["summary", "", "", "", "week_words", stats.weekWords, "words", "", "", ""],
    ["summary", "", "", "", "month_words", stats.monthWords, "words", "", "", ""],
    ["summary", "", "", "", "current_streak", stats.currentStreak, "days", "", "", ""],
    ["summary", "", "", "", "average_chapter_words", Math.round(stats.distribution.averageWords), "words", "", "", ""],
    ["goal", "", "", "", "target_words", stats.goal.targetWords, "words", "", "", ""],
    ["goal", "", "", "", "daily_target_words", stats.goal.dailyTargetWords, "words", "", "", ""],
    ["goal", "", "", "", "remaining_words", stats.goal.remainingWords, "words", "", "", ""],
    ["goal", stats.goal.estimatedCompletionDate ?? "", "", "", "estimated_completion_date", stats.goal.estimatedCompletionDate ?? "", "date", "", "", ""],
    ...stats.daily.map((point) => ["daily", point.date, "", "", "", point.words, "words", "", "", ""] as CsvValue[]),
    ...stats.weekly.map((point) => ["weekly", "", point.start, point.end, "", point.words, "words", point.activeDays, "", ""] as CsvValue[]),
    ...stats.chapters.map((chapter) => ["chapter", "", "", "", `${chapter.order}. ${chapter.title}`, chapter.wordCount, "words", "", chapter.status, chapter.volumeTitle] as CsvValue[]),
  ];
  return attachment(`\uFEFF${toCsv(["section", "date", "start", "end", "label", "value", "unit", "active_days", "status", "volume"], rows)}`, `${base}.csv`, "text/csv; charset=utf-8");
});
