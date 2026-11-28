import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { pickFields, readBody } from "@/app/api/_lib/http";
import type { UniverseEntity, UniverseEntityKind } from "@/lib/types";
import * as repo from "@/lib/universe/repo";
import { validateEntitySource } from "@/lib/universe/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const KINDS: UniverseEntityKind[] = ["character", "location", "world", "item", "event"];
const FIELDS = { kind: "str", name: "str", summary: "str", details: "json", sourceNovelId: "str|null", sourceEntityId: "str|null" } as const;

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const item = repo.getEntity(params.id);
  return item ? ok(item) : notFound("共享实体不存在");
});
export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const current = repo.getEntity(params.id);
  if (!current) return notFound("共享实体不存在");
  const body = await readBody(request);
  if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) return bad("资料已有新修改，请重新打开并核对后保存", 409);
  const patch = pickFields<UniverseEntity>(body, FIELDS);
  if (patch.kind !== undefined && !KINDS.includes(patch.kind as UniverseEntityKind)) return bad("共享实体类型无效");
  if (patch.name !== undefined && !patch.name.trim()) return bad("共享实体名称不能为空");
  if (patch.details !== undefined && (!patch.details || typeof patch.details !== "object" || Array.isArray(patch.details))) return bad("共享实体详情必须是对象");
  const kind = (patch.kind ?? current.kind) as UniverseEntityKind;
  const sourceNovelId = patch.sourceNovelId === undefined ? current.sourceNovelId : patch.sourceNovelId;
  const sourceEntityId = patch.sourceEntityId === undefined ? current.sourceEntityId : patch.sourceEntityId;
  validateEntitySource(current.universeId, kind, sourceNovelId, sourceEntityId);
  if (!Object.keys(patch).length) return bad("没有可更新的字段");
  return ok(repo.updateEntity(params.id, patch.name === undefined ? patch : { ...patch, name: patch.name.trim() }));
});
export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  if (!repo.getEntity(params.id)) return notFound("共享实体不存在");
  repo.deleteEntity(params.id);
  return ok({ ok: true });
});
