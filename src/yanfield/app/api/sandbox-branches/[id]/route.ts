import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { pickFields, readBody, requireQueryParam, requireString } from "@/app/api/_lib/http";
import * as repo from "@/lib/sandbox/repo";
import type { SandboxBranch } from "@/lib/types";
import { branchWouldCreateCycle } from "@/lib/sandbox/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { parentId: "str|null", label: "str", premise: "str", consequences: "str[]", recommendation: "str", status: "str", source: "str" } as const;
const STATUSES = ["active", "selected", "discarded"] as const;
const SOURCES = ["roundtable", "model", "manual"] as const;

export const GET = handle<{ id: string }>(async (request, { params }) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const item = repo.getBranch(params.id);
  return item && item.novelId === novelId ? ok(item) : notFound("沙盘分支不存在");
});
export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const current = repo.getBranch(params.id);
  if (!current || current.novelId !== novelId) return notFound("沙盘分支不存在");
  const body = await readBody(request);
  if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) return bad("资料已有新修改，请重新打开并核对后保存", 409);
  const patch = pickFields<SandboxBranch>(body, FIELDS);
  if (patch.label !== undefined && (!patch.label.trim() || patch.label.length > 120)) return bad("分支名称不能为空且不能超过 120 字");
  if ((patch.premise?.length ?? 0) > 4000 || (patch.recommendation?.length ?? 0) > 2000) return bad("分支文本过长");
  if (patch.parentId !== undefined && branchWouldCreateCycle(patch.parentId, current.id, current.sandboxId)) return bad("父分支不能形成循环或不属于当前沙盘");
  if (patch.status !== undefined && !STATUSES.includes(patch.status)) return bad("分支状态无效");
  if (patch.source !== undefined && !SOURCES.includes(patch.source)) return bad("分支来源无效");
  if (patch.consequences !== undefined && (!Array.isArray(patch.consequences) || patch.consequences.length > 50 || patch.consequences.some((item) => !item.trim() || item.length > 4000))) return bad("分支后果格式无效");
  if (!Object.keys(patch).length) return bad("没有可更新的字段");
  const { status, ...fields } = patch;
  const updated = repo.updateBranch(params.id, { ...fields, label: patch.label?.trim() });
  return ok(status === "selected" ? repo.selectBranch(params.id) : updated);
});
export const DELETE = handle<{ id: string }>(async (request, { params }) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const item = repo.getBranch(params.id);
  if (!item || item.novelId !== novelId) return notFound("沙盘分支不存在");
  const body = await readBody(request);
  if (requireString(body, "expectedUpdatedAt", "expectedUpdatedAt") !== item.updatedAt) return bad("资料已有新修改，请重新打开并核对后保存", 409);
  repo.deleteBranch(params.id);
  return ok({ ok: true });
});
