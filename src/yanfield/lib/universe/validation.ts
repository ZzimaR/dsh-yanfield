import { ApiError } from "@/lib/api-utils";
import * as core from "@/lib/repo";
import * as universe from "./repo";
import type { MapLocation, UniverseEntityKind } from "@/lib/types";

export function requireNovel(novelId: string): void {
  if (!core.getNovel(novelId)) throw new ApiError("作品不存在", 404);
}

export function requireUniverse(universeId: string): void {
  if (!universe.getUniverse(universeId)) throw new ApiError("宇宙不存在", 404);
}

export function requireMember(universeId: string, novelId: string): void {
  requireUniverse(universeId);
  requireNovel(novelId);
  if (!universe.listMembers(universeId).some((member) => member.novelId === novelId)) throw new ApiError("作品不属于该宇宙", 400);
}

export function validPoint(value: unknown, max: number): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max;
}

export function validMapScope(location: MapLocation, novelId?: string): boolean {
  if (location.novelId) return location.novelId === novelId && !location.universeId;
  if (!location.universeId || novelId === undefined) return false;
  return universe.listMembers(location.universeId).some((member) => member.novelId === novelId);
}

export function mapParentCreatesCycle(parentId: string | null, nodeId: string): boolean {
  const seen = new Set<string>();
  let current = parentId;
  while (current) {
    if (current === nodeId || seen.has(current)) return true;
    seen.add(current);
    current = universe.getMapLocation(current)?.parentId ?? null;
  }
  return false;
}

export function validateEntitySource(universeId: string, kind: UniverseEntityKind, sourceNovelId: string | null, sourceEntityId: string | null): void {
  if (!sourceNovelId && !sourceEntityId) return;
  if (!sourceNovelId || !sourceEntityId) throw new ApiError("共享实体来源不完整", 400);
  requireMember(universeId, sourceNovelId);
  const source = kind === "character" ? core.getCharacter(sourceEntityId)
    : kind === "location" ? core.getLocation(sourceEntityId)
      : kind === "world" ? core.getWorld(sourceEntityId)
        : kind === "item" ? universe.getItem(sourceEntityId)
          : undefined;
  if (!source || source.novelId !== sourceNovelId) throw new ApiError("共享实体来源无效", 400);
}
