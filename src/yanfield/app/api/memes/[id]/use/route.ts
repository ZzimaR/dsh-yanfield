import { ApiError, handle, ok } from "@/lib/api-utils";
import { readBody, requireString } from "@/app/api/_lib/http";
import * as memes from "@/lib/memes/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** 侧栏插入 / `/梗` 直接插入后计一条 manual 使用记录。 */
export const POST = handle<{ id: string }>(async (request, { params }) => {
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "作品");
  if (body.chapterId != null && typeof body.chapterId !== "string") throw new ApiError("chapterId 必须是字符串或 null", 400);
  try {
    return ok(memes.recordManualMemeUsage({
      memeId: params.id,
      novelId,
      chapterId: body.chapterId ?? null,
    }), { status: 201 });
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : "无法记录热梗使用", 400);
  }
});
