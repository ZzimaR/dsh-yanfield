import { bad, handle, ok } from "@/lib/api-utils";
import { pickFields, readBody, requireQueryParam, requireString } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import * as repo from "@/lib/sandbox/repo";
import type { SandboxBranch } from "@/lib/types";
import { branchWouldCreateCycle } from "@/lib/sandbox/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { parentId: "str|null", label: "str", premise: "str", consequences: "str[]", recommendation: "str", status: "str", source: "str", inputFingerprint: "str" } as const;
const STATUSES = ["active", "selected", "discarded"] as const;
const SOURCES = ["roundtable", "model", "manual"] as const;

export const GET = handle<{ id: string }>(async (request, { params }) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const sandbox = repo.getSandbox(params.id);
  if (!sandbox || sandbox.novelId !== novelId) return bad("沙盘不存在", 404);
  return ok({ items: repo.listBranches(params.id) });
});
export const POST = handle<{ id: string }>(async (request, { params }) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const sandbox = repo.getSandbox(params.id);
  if (!sandbox || sandbox.novelId !== novelId) return bad("沙盘不存在", 404);
  const body = await readBody(request);
  if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== sandbox.updatedAt) return bad("沙盘已有新修改，请刷新后重试。", 409);
  const label = requireString(body, "label", "分支名称");
  const input = pickFields<SandboxBranch>(body, FIELDS);
  if (input.parentId) {
    const parent = repo.getBranch(input.parentId);
    if (!parent || parent.sandboxId !== sandbox.id || parent.novelId !== novelId) return bad("父分支不存在或不属于当前沙盘");
  }
  if (label.length > 120 || (input.premise?.length ?? 0) > 4000 || (input.recommendation?.length ?? 0) > 2000) return bad("分支文本过长");
  if (input.inputFingerprint && !/^[a-f0-9]{64}$/.test(input.inputFingerprint)) return bad("沙盘输入指纹无效");
  if (input.inputFingerprint && input.inputFingerprint !== sandbox.inputFingerprint) return bad("沙盘输入已变化，请重新推演", 409);
  if (input.status !== undefined && !STATUSES.includes(input.status)) return bad("分支状态无效");
  if (input.source !== undefined && !SOURCES.includes(input.source)) return bad("分支来源无效");
  if (input.consequences !== undefined && (!Array.isArray(input.consequences) || input.consequences.length > 50 || input.consequences.some((item) => !item.trim() || item.length > 4000))) return bad("分支后果格式无效");
  const created = repo.createBranch({ novelId, sandboxId: sandbox.id, parentId: input.parentId ?? null, label, premise: input.premise ?? "", consequences: input.consequences ?? [], recommendation: input.recommendation ?? "", status: "active", source: input.source ?? "manual", inputFingerprint: input.inputFingerprint ?? sandbox.inputFingerprint });
  return ok(input.status === "selected" ? repo.selectBranch(created.id) : created, { status: 201 });
});
