import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { pickFields, readBody, requireQueryParam } from "@/app/api/_lib/http";
import * as review from "@/lib/review/repo";
import type { ReaderComment } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { body: "str", authorName: "str", status: "str" } as const;

export const GET = handle<{ id: string }>(async (request, { params }) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const item = review.getReaderComment(params.id);
  return item && item.novelId === novelId ? ok(item) : notFound("批注不存在");
});
export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const current = review.getReaderComment(params.id);
  if (!current || current.novelId !== novelId) return notFound("批注不存在");
  const body = await readBody(request);
  if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) return bad("资料已有新修改，请重新打开并核对后保存", 409);
  const patch = pickFields<ReaderComment>(body, FIELDS);
  if (patch.body !== undefined && (!patch.body.trim() || patch.body.length > 4000)) return bad("批注内容不能为空且不能超过 4000 字");
  if (patch.authorName !== undefined && (!patch.authorName.trim() || patch.authorName.length > 80)) return bad("批注者名称无效");
  if (patch.status !== undefined && patch.status !== "open" && patch.status !== "resolved") return bad("批注状态无效");
  if (!Object.keys(patch).length) return bad("没有可更新的字段");
  return ok(review.updateReaderComment(params.id, {
    ...patch,
    body: patch.body?.trim(),
    authorName: patch.authorName?.trim(),
  }));
});
export const DELETE = handle<{ id: string }>(async (request, { params }) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const item = review.getReaderComment(params.id);
  if (!item || item.novelId !== novelId) return notFound("批注不存在");
  review.deleteReaderComment(params.id);
  return ok({ ok: true });
});
