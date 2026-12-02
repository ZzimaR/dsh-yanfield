import { ApiError, handle, ok } from "@/lib/api-utils";
import { queryParam, readBody } from "@/app/api/_lib/http";
import * as memes from "@/lib/memes/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (request) => {
  const scope = queryParam(request, "scope") === "book" ? "book" : "library";
  const novelId = queryParam(request, "novelId") ?? null;
  try {
    return ok(memes.exportMemePack({ scope, novelId }));
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : "无法导出梗包", 400);
  }
});

export const POST = handle(async (request) => {
  const body = await readBody(request);
  const strategy = body.strategy === "update" || body.strategy === "replace" ? body.strategy : "skip";
  if (body.novelId != null && typeof body.novelId !== "string") throw new ApiError("novelId 必须是字符串或 null", 400);
  try {
    return ok(memes.importMemePack({ novelId: body.novelId ?? null, pack: body.pack, strategy }));
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : "无法导入梗包", 400);
  }
});
