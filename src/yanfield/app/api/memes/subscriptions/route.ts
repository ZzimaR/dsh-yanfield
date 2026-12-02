import { ApiError, handle, ok } from "@/lib/api-utils";
import { queryParam, readBody, requireString } from "@/app/api/_lib/http";
import * as memes from "@/lib/memes/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (request) => {
  const novelId = queryParam(request, "novelId");
  if (!novelId) throw new ApiError("novelId 不能为空", 400);
  return ok({ items: memes.listSubscriptions(novelId) });
});

export const PUT = handle(async (request) => {
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "作品");
  const category = requireString(body, "category", "分类");
  if (typeof body.enabled !== "boolean") throw new ApiError("enabled 必须是布尔值", 400);
  try {
    return ok(memes.setSubscription(novelId, category, body.enabled));
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : "无法更新分类订阅", 400);
  }
});
