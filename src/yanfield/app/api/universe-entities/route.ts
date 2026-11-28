import { bad, handle, ok } from "@/lib/api-utils";
import { pickFields, readBody, requireQueryParam, requireString } from "@/app/api/_lib/http";
import type { UniverseEntity, UniverseEntityKind } from "@/lib/types";
import * as repo from "@/lib/universe/repo";
import { requireUniverse, validateEntitySource } from "@/lib/universe/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const KINDS: UniverseEntityKind[] = ["character", "location", "world", "item", "event"];
const FIELDS = { kind: "str", name: "str", summary: "str", details: "json", sourceNovelId: "str|null", sourceEntityId: "str|null" } as const;

export const GET = handle(async (request) => {
  const universeId = requireQueryParam(request, "universeId", "universeId");
  requireUniverse(universeId);
  return ok({ items: repo.listEntities(universeId) });
});
export const POST = handle(async (request) => {
  const body = await readBody(request);
  const universeId = requireString(body, "universeId", "universeId");
  const name = requireString(body, "name", "实体名称");
  const kind = pickFields<UniverseEntity>(body, FIELDS).kind as UniverseEntityKind | undefined;
  if (!kind || !KINDS.includes(kind)) return bad("共享实体类型无效");
  const input = pickFields<UniverseEntity>(body, FIELDS);
  if (input.details !== undefined && (!input.details || typeof input.details !== "object" || Array.isArray(input.details))) return bad("共享实体详情必须是对象");
  const sourceNovelId = input.sourceNovelId ?? null;
  const sourceEntityId = input.sourceEntityId ?? null;
  validateEntitySource(universeId, kind, sourceNovelId, sourceEntityId);
  return ok(repo.createEntity(universeId, { kind, name, summary: input.summary ?? "", details: input.details ?? {}, sourceNovelId, sourceEntityId }), { status: 201 });
});
