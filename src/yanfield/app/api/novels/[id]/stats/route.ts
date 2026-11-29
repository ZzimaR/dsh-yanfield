import { ApiError, handle, ok } from "@/lib/api-utils";
import { queryParam } from "@/app/api/_lib/http";
import { getNovelWritingStats } from "@/lib/stats/service";
import { isValidDayKey } from "@/lib/stats/trends";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ id: string }>(async (request, { params }) => {
  const days = Number(queryParam(request, "days") ?? 14);
  const locale = queryParam(request, "locale") === "en" ? "en" : "zh";
  const date = queryParam(request, "date");
  if (date && !isValidDayKey(date)) throw new ApiError("统计日期无效", 400);
  const now = date ? new Date(`${date}T00:00:00.000Z`) : new Date();
  return ok(getNovelWritingStats(params.id, days, now, locale));
});
