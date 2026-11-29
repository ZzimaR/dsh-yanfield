export interface DailyWordPoint {
  date: string;
  words: number;
}

export interface DailyWordSummary {
  totalWords: number;
  activeDays: number;
  averagePerCalendarDay: number;
  averagePerActiveDay: number;
  longestStreak: number;
  bestDay: DailyWordPoint | null;
}

export interface WeeklyWordPoint {
  start: string;
  end: string;
  words: number;
  activeDays: number;
}

export interface ChapterStatInput {
  id: string;
  wordCount: number;
  status: string;
}

export interface ChapterDistribution {
  count: number;
  totalWords: number;
  averageWords: number;
  medianWords: number;
  minWords: number;
  maxWords: number;
  shortCount: number;
  longCount: number;
  statusCounts: Record<string, number>;
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

function parseDayKey(value: string): number | null {
  if (!DAY_KEY.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(time)) return null;
  const date = new Date(time);
  if (date.toISOString().slice(0, 10) !== value) return null;
  return time;
}

function dayKey(time: number): string {
  return new Date(time).toISOString().slice(0, 10);
}

export function isValidDayKey(value: string): boolean {
  return parseDayKey(value) !== null;
}

export function listDayKeys(endDay: string, days: number): string[] {
  const end = parseDayKey(endDay);
  if (end === null || !Number.isInteger(days) || days < 1 || days > 3660) throw new Error("日期范围无效");
  return Array.from({ length: days }, (_, index) => dayKey(end - (days - 1 - index) * 86_400_000));
}

export function fillDailySeries(points: DailyWordPoint[], endDay: string, days: number): DailyWordPoint[] {
  const byDate = new Map<string, number>();
  for (const point of points) {
    if (!isValidDayKey(point.date) || !Number.isFinite(point.words) || point.words < 0) continue;
    byDate.set(point.date, (byDate.get(point.date) ?? 0) + Math.round(point.words));
  }
  return listDayKeys(endDay, days).map((date) => ({ date, words: byDate.get(date) ?? 0 }));
}

export function summarizeDailySeries(series: DailyWordPoint[]): DailyWordSummary {
  let totalWords = 0;
  let activeDays = 0;
  let streak = 0;
  let longestStreak = 0;
  let bestDay: DailyWordPoint | null = null;
  for (const point of series) {
    const words = Math.max(0, Math.round(point.words));
    totalWords += words;
    if (words > 0) {
      activeDays++;
      streak++;
      longestStreak = Math.max(longestStreak, streak);
      if (!bestDay || words > bestDay.words) bestDay = { date: point.date, words };
    } else streak = 0;
  }
  const calendarDays = series.length;
  return {
    totalWords,
    activeDays,
    averagePerCalendarDay: calendarDays ? totalWords / calendarDays : 0,
    averagePerActiveDay: activeDays ? totalWords / activeDays : 0,
    longestStreak,
    bestDay,
  };
}

export function currentStreak(series: DailyWordPoint[]): number {
  let streak = 0;
  for (let index = series.length - 1; index >= 0; index--) {
    if (series[index].words <= 0) {
      if (index === series.length - 1 && series.length > 1) continue;
      break;
    }
    streak++;
  }
  return streak;
}

export function weeklyBuckets(series: DailyWordPoint[], weeks = 4): WeeklyWordPoint[] {
  if (!Number.isInteger(weeks) || weeks < 1 || weeks > 52) throw new Error("周数无效");
  const days = fillDailySeries(series, series.at(-1)?.date ?? "1970-01-01", weeks * 7);
  return Array.from({ length: weeks }, (_, index) => {
    const group = days.slice(index * 7, index * 7 + 7);
    return {
      start: group[0].date,
      end: group.at(-1)!.date,
      words: group.reduce((sum, point) => sum + point.words, 0),
      activeDays: group.filter((point) => point.words > 0).length,
    };
  });
}

export function summarizeChapters(chapters: ChapterStatInput[], thresholds: { shortBelow?: number; longAbove?: number } = {}): ChapterDistribution {
  const words = chapters.map((chapter) => Math.max(0, Math.round(chapter.wordCount))).sort((a, b) => a - b);
  const totalWords = words.reduce((sum, value) => sum + value, 0);
  const middle = Math.floor(words.length / 2);
  const medianWords = words.length ? words.length % 2 ? words[middle] : (words[middle - 1] + words[middle]) / 2 : 0;
  const statusCounts: Record<string, number> = {};
  for (const chapter of chapters) statusCounts[chapter.status] = (statusCounts[chapter.status] ?? 0) + 1;
  return {
    count: chapters.length,
    totalWords,
    averageWords: chapters.length ? totalWords / chapters.length : 0,
    medianWords,
    minWords: words[0] ?? 0,
    maxWords: words.at(-1) ?? 0,
    shortCount: thresholds.shortBelow === undefined ? 0 : words.filter((value) => value < thresholds.shortBelow!).length,
    longCount: thresholds.longAbove === undefined ? 0 : words.filter((value) => value > thresholds.longAbove!).length,
    statusCounts,
  };
}

export function forecastGoal(totalWords: number, targetWords: number, averagePerCalendarDay: number, asOfDay: string): { remainingWords: number; estimatedDaysRemaining: number | null; estimatedCompletionDate: string | null } {
  const remainingWords = Math.max(0, Math.round(targetWords - totalWords));
  if (!remainingWords) return { remainingWords: 0, estimatedDaysRemaining: 0, estimatedCompletionDate: asOfDay };
  if (!Number.isFinite(averagePerCalendarDay) || averagePerCalendarDay <= 0 || !isValidDayKey(asOfDay)) {
    return { remainingWords, estimatedDaysRemaining: null, estimatedCompletionDate: null };
  }
  const estimatedDaysRemaining = Math.ceil(remainingWords / averagePerCalendarDay);
  const start = parseDayKey(asOfDay)!;
  return {
    remainingWords,
    estimatedDaysRemaining,
    estimatedCompletionDate: dayKey(start + estimatedDaysRemaining * 86_400_000),
  };
}
