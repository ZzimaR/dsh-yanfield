import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { pickFields, readBody, requireQueryParam } from "@/app/api/_lib/http";
import * as review from "@/lib/review/repo";
import type { AuditReport } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { chapterId: "str|null", title: "str", status: "str", source: "str", summary: "str", findings: "json", provider: "str", model: "str", inputFingerprint: "str", error: "str" } as const;
const STATUSES = ["running", "complete", "partial", "aborted", "error"] as const;
const SOURCES = ["rules", "model", "mixed"] as const;

export const GET = handle<{ id: string }>(async (request, { params }) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const item = review.getAuditReport(params.id);
  return item && item.novelId === novelId ? ok(item) : notFound("审计报告不存在");
});
export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const current = review.getAuditReport(params.id);
  if (!current || current.novelId !== novelId) return notFound("审计报告不存在");
  const body = await readBody(request);
  if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) return bad("资料已有新修改，请重新打开并核对后保存", 409);
  const patch = pickFields<AuditReport>(body, FIELDS);
  if (patch.status !== undefined && !STATUSES.includes(patch.status)) return bad("审计状态无效");
  if (patch.source !== undefined && !SOURCES.includes(patch.source)) return bad("审计来源无效");
  if (patch.findings !== undefined && (!Array.isArray(patch.findings) || patch.findings.length > 500)) return bad("审计问题格式无效");
  if (patch.title !== undefined && !patch.title.trim()) return bad("审计报告标题不能为空");
  if (!Object.keys(patch).length) return bad("没有可更新的字段");
  return ok(review.updateAuditReport(params.id, patch.title === undefined ? patch : { ...patch, title: patch.title.trim() }));
});
export const DELETE = handle<{ id: string }>(async (request, { params }) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const item = review.getAuditReport(params.id);
  if (!item || item.novelId !== novelId) return notFound("审计报告不存在");
  review.deleteAuditReport(params.id);
  return ok({ ok: true });
});
