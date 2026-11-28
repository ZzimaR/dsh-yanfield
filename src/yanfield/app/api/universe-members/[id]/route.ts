import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { pickFields, readBody } from "@/app/api/_lib/http";
import type { UniverseMember } from "@/lib/types";
import * as repo from "@/lib/universe/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const current = repo.getMember(params.id);
  if (!current) return notFound("宇宙成员不存在");
  const body = await readBody(request);
  if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) return bad("资料已有新修改，请重新打开并核对后保存", 409);
  const patch = pickFields<UniverseMember>(body, { note: "str" });
  if (!Object.keys(patch).length) return bad("没有可更新的字段");
  return ok(repo.updateMember(params.id, patch.note ?? ""));
});
export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  if (!repo.getMember(params.id)) return notFound("宇宙成员不存在");
  repo.deleteMember(params.id);
  return ok({ ok: true });
});
