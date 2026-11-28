import { bad, handle, ok } from "@/lib/api-utils";
import { pickFields, queryParam, readBody, requireString } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import type { MapLocation } from "@/lib/types";
import { MAP_HEIGHT, MAP_WIDTH } from "@/lib/universe/map";
import * as repo from "@/lib/universe/repo";
import { requireNovel, requireUniverse, validPoint } from "@/lib/universe/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { novelId: "str|null", universeId: "str|null", parentId: "str|null", sourceLocationId: "str|null", name: "str", summary: "str", x: "num", y: "num" } as const;

export const GET = handle(async (request) => {
  const novelId = queryParam(request, "novelId") || undefined;
  const universeId = queryParam(request, "universeId") || undefined;
  if (Boolean(novelId) === Boolean(universeId)) return bad("地图范围参数无效");
  if (novelId) requireNovel(novelId); else requireUniverse(universeId!);
  return ok({ items: repo.listMapLocations(novelId ? { novelId } : { universeId }) });
});
export const POST = handle(async (request) => {
  const body = await readBody(request);
  const name = requireString(body, "name", "地图节点名称");
  const input = pickFields<MapLocation>(body, FIELDS);
  const novelId = input.novelId ?? null;
  const universeId = input.universeId ?? null;
  if (Boolean(novelId) === Boolean(universeId)) return bad("地图必须属于作品或宇宙");
  if (novelId) requireNovel(novelId); else requireUniverse(universeId!);
  if (input.parentId) {
    const parent = repo.getMapLocation(input.parentId);
    if (!parent || parent.novelId !== novelId || parent.universeId !== universeId) return bad("父地图节点不存在或不属于当前范围");
  }
  if (input.sourceLocationId) {
    if (!novelId || core.getLocation(input.sourceLocationId)?.novelId !== novelId) return bad("来源地点不存在或不属于该作品");
  }
  if (!validPoint(input.x ?? 0, MAP_WIDTH) || !validPoint(input.y ?? 0, MAP_HEIGHT)) return bad("地图坐标超出范围");
  return ok(repo.createMapLocation({ novelId, universeId, parentId: input.parentId ?? null, sourceLocationId: input.sourceLocationId ?? null, name, summary: input.summary ?? "", x: input.x ?? 0, y: input.y ?? 0 }), { status: 201 });
});
