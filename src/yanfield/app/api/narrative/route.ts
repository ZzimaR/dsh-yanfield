import { handle, notFound, ok } from "@/lib/api-utils";
import { queryParam } from "@/app/api/_lib/http";
import { buildNarrativeOverview } from "@/lib/db/narrative";
import * as repo from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (request) => {
  const novelId = queryParam(request, "novelId") ?? "";
  if (!novelId || !repo.getNovel(novelId)) return notFound("作品不存在");
  return ok(buildNarrativeOverview(novelId));
});
