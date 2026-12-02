import { ApiError, handle, ok } from "@/lib/api-utils";
import { queryParam, readBody, requireString } from "@/app/api/_lib/http";
import * as memes from "@/lib/memes/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (request) => {
  const novelId = queryParam(request, "novelId") ?? null;
  return ok({
    items: memes.listMemes({
      novelId,
      category: queryParam(request, "category"),
      query: queryParam(request, "q"),
    }),
    subscriptions: novelId ? memes.listSubscriptions(novelId) : [],
    categories: novelId ? memes.listMemeCategories(novelId) : [],
  });
});

export const POST = handle(async (request) => {
  const body = await readBody(request);
  const phrase = requireString(body, "phrase", "热梗短语");
  if (body.novelId != null && typeof body.novelId !== "string") throw new ApiError("novelId 必须是字符串或 null", 400);
  try {
    const item = memes.createMeme({
      novelId: body.novelId ?? null,
      phrase,
      category: typeof body.category === "string" ? body.category : undefined,
      tags: body.tags,
      tone: typeof body.tone === "string" ? body.tone : undefined,
      intensity: body.intensity,
      adaptation: body.adaptation,
      cooldownDays: body.cooldownDays,
      source: body.source,
      enabled: body.enabled !== false,
    });
    return ok(item, { status: 201 });
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : "无法保存热梗", 400);
  }
});
