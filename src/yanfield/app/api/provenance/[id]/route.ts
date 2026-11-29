import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { queryParam } from "@/app/api/_lib/http";
import * as review from "@/lib/review/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ id: string }>(async (request, { params }) => {
  const item = review.getProvenanceManifest(params.id);
  const novelId = queryParam(request, "novelId");
  if (!item || (novelId && item.novelId !== novelId)) return notFound("存证记录不存在");
  return ok(item);
});
export const DELETE = handle<{ id: string }>(async (request, { params }) => {
  const item = review.getProvenanceManifest(params.id);
  const novelId = queryParam(request, "novelId");
  if (!item || (novelId && item.novelId !== novelId)) return notFound("存证记录不存在");
  const latest = review.listProvenanceManifests(item.novelId, item.chapterId).at(-1);
  if (latest?.id !== item.id) return bad("只能删除最新一条存证记录");
  review.deleteProvenanceManifest(params.id);
  return ok({ ok: true });
});
