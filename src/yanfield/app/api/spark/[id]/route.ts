import { ApiError, bad, handle, notFound, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import * as repo from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  if (!repo.getSparkNote(params.id)) return notFound("闪念不存在");
  const body = await readBody(request);
  const allowed = ["content", "novelId", "chapterId", "status", "expectedUpdatedAt"];
  if (!Object.keys(body).some((key) => allowed.includes(key))) return bad("没有可更新的闪念字段");
  if (body.content !== undefined && typeof body.content !== "string") return bad("content 必须是字符串");
  if (body.novelId != null && typeof body.novelId !== "string") return bad("novelId 必须是字符串或 null");
  if (body.chapterId != null && typeof body.chapterId !== "string") return bad("chapterId 必须是字符串或 null");
  if (body.status !== undefined && body.status !== "inbox" && body.status !== "converted" && body.status !== "done") return bad("闪念状态无效");
  if (body.expectedUpdatedAt !== undefined && typeof body.expectedUpdatedAt !== "string") return bad("expectedUpdatedAt 必须是字符串");
  try {
    return ok(repo.updateSparkNote(params.id, {
      ...(typeof body.content === "string" ? { content: body.content } : {}),
      ...(body.novelId === null || typeof body.novelId === "string" ? { novelId: body.novelId || null } : {}),
      ...(body.chapterId === null || typeof body.chapterId === "string" ? { chapterId: body.chapterId || null } : {}),
      ...(body.status === "inbox" || body.status === "converted" || body.status === "done" ? { status: body.status } : {}),
    }, typeof body.expectedUpdatedAt === "string" ? body.expectedUpdatedAt : undefined));
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : "无法更新闪念", 400);
  }
});

export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  if (!repo.getSparkNote(params.id)) return notFound("闪念不存在");
  repo.deleteSparkNote(params.id);
  return ok({ ok: true });
});
