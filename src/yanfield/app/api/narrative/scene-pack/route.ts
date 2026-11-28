import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { queryParam } from "@/app/api/_lib/http";
import { buildScenePack } from "@/lib/db/narrative";
import * as repo from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (request) => {
  const novelId = queryParam(request, "novelId") ?? "";
  const chapterId = queryParam(request, "chapterId") ?? "";
  if (!novelId || !repo.getNovel(novelId)) return notFound("作品不存在");
  if (!chapterId) return bad("缺少章节参数");
  if (repo.getChapter(chapterId)?.novelId !== novelId) return bad("章节不属于该作品");
  return ok(buildScenePack(novelId, chapterId));
});
