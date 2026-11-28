import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { pickFields, readBody } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import type { MapLocation } from "@/lib/types";
import { MAP_HEIGHT, MAP_WIDTH } from "@/lib/universe/map";
import * as repo from "@/lib/universe/repo";
import { mapParentCreatesCycle, validPoint } from "@/lib/universe/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { parentId: "str|null", sourceLocationId: "str|null", name: "str", summary: "str", x: "num", y: "num" } as const;

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const item = repo.getMapLocation(params.id);
  return item ? ok(item) : notFound("地图节点不存在");
});
export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const current = repo.getMapLocation(params.id);
  if (!current) return notFound("地图节点不存在");
  const body = await readBody(request);
  if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) return bad("资料已有新修改，请重新打开并核对后保存", 409);
  const patch = pickFields<MapLocation>(body, FIELDS);
  if (patch.name !== undefined && !patch.name.trim()) return bad("地图节点名称不能为空");
  if (patch.parentId) {
    const parent = repo.getMapLocation(patch.parentId);
    if (!parent || parent.novelId !== current.novelId || parent.universeId !== current.universeId) return bad("父地图节点不存在或不属于当前范围");
    if (mapParentCreatesCycle(patch.parentId, current.id)) return bad("地图父级不能形成循环");
  }
  if (patch.sourceLocationId && (!current.novelId || core.getLocation(patch.sourceLocationId)?.novelId !== current.novelId)) return bad("来源地点不存在或不属于该作品");
  if ((patch.x !== undefined && !validPoint(patch.x, MAP_WIDTH)) || (patch.y !== undefined && !validPoint(patch.y, MAP_HEIGHT))) return bad("地图坐标超出范围");
  if (!Object.keys(patch).length) return bad("没有可更新的字段");
  return ok(repo.updateMapLocation(params.id, patch.name === undefined ? patch : { ...patch, name: patch.name.trim() }));
});
export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  if (!repo.getMapLocation(params.id)) return notFound("地图节点不存在");
  if (repo.countMigrationLocationReferences(params.id)) return bad("地图节点仍被迁徙事件引用，请先修改或删除相关事件");
  repo.deleteMapLocation(params.id);
  return ok({ ok: true });
});
