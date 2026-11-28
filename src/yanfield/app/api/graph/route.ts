import { ApiError, handle, ok } from "@/lib/api-utils";
import { queryParam } from "@/app/api/_lib/http";
import { buildNovelGraph } from "@/lib/editor/relations";
import * as repo from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (request) => {
  const novelId = queryParam(request, "novelId") ?? "";
  if (!novelId || !repo.getNovel(novelId)) throw new ApiError("作品不存在", 404);
  return ok(buildNovelGraph(novelId));
});
