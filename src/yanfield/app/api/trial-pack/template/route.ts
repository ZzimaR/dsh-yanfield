import { bad, handle, ok } from "@/lib/api-utils";
import { requireQueryParam } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (request) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  if (!core.getNovel(novelId)) return bad("作品不存在", 404);
  return ok({ format: "yanfield-comments", version: 2, novelId, exportedAt: new Date().toISOString(), comments: [] });
});
