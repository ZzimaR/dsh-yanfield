import { ApiError, handle, ok, readJson } from "@/lib/api-utils";
import { rebuildNovelIndex } from "@/lib/ai/rag";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (request) => {
  const body = await readJson<{ novelId?: unknown }>(request);
  if (typeof body.novelId !== "string" || !body.novelId) throw new ApiError("novelId 不能为空", 400);
  return ok(await rebuildNovelIndex(body.novelId));
});
