import { ApiError, handle, ok, readJson } from "@/lib/api-utils";
import { searchRag } from "@/lib/ai/rag";
import * as repo from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (request) => {
  const body = await readJson<{ novelId?: unknown; query?: unknown; chapterId?: unknown }>(request);
  if (typeof body.novelId !== "string" || !repo.getNovel(body.novelId)) throw new ApiError("作品不存在", 404);
  if (typeof body.query !== "string" || !body.query.trim()) throw new ApiError("query 不能为空", 400);
  const chapterId = typeof body.chapterId === "string" ? body.chapterId : null;
  if (chapterId && repo.getChapter(chapterId)?.novelId !== body.novelId) throw new ApiError("章节不属于该作品", 400);
  return ok({ items: await searchRag(body.novelId, body.query, chapterId) });
});
