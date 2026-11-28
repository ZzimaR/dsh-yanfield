import { ApiError, handle, notFound, ok } from "@/lib/api-utils";
import { queryParam, readBody, requireString } from "@/app/api/_lib/http";
import * as repo from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (request) => {
  const novelId = queryParam(request, "novelId")?.trim() || null;
  return ok({ items: repo.listSparkNotes(novelId) });
});

export const POST = handle(async (request) => {
  const body = await readBody(request);
  const content = requireString(body, "content", "闪念内容");
  if (body.novelId != null && typeof body.novelId !== "string") throw new ApiError("novelId 必须是字符串或 null", 400);
  if (body.chapterId != null && typeof body.chapterId !== "string") throw new ApiError("chapterId 必须是字符串或 null", 400);
  if (body.source !== undefined && body.source !== "manual" && body.source !== "voice" && body.source !== "import") throw new ApiError("闪念来源无效", 400);
  try {
    return ok(repo.createSparkNote({
      content,
      novelId: body.novelId || null,
      chapterId: body.chapterId || null,
      source: body.source ?? "manual",
    }), { status: 201 });
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : "无法保存闪念", 400);
  }
});
