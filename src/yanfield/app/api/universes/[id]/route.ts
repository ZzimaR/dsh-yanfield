import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { pickFields, readBody } from "@/app/api/_lib/http";
import type { Universe } from "@/lib/types";
import * as repo from "@/lib/universe/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { name: "str", description: "str", rules: "str[]" } as const;

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const item = repo.getUniverse(params.id);
  return item ? ok(item) : notFound("宇宙不存在");
});
export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const current = repo.getUniverse(params.id);
  if (!current) return notFound("宇宙不存在");
  const body = await readBody(request);
  if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) return bad("资料已有新修改，请重新打开并核对后保存", 409);
  const patch = pickFields<Universe>(body, FIELDS);
  if (patch.name !== undefined && !patch.name.trim()) return bad("宇宙名称不能为空");
  if (!Object.keys(patch).length) return bad("没有可更新的字段");
  return ok(repo.updateUniverse(params.id, patch.name === undefined ? patch : { ...patch, name: patch.name.trim() }));
});
export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  if (!repo.getUniverse(params.id)) return notFound("宇宙不存在");
  repo.deleteUniverse(params.id);
  return ok({ ok: true });
});
