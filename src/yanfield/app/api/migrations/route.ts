import { bad, handle, ok } from "@/lib/api-utils";
import { pickFields, readBody, requireQueryParam, requireString } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import type { MigrationEvent } from "@/lib/types";
import * as repo from "@/lib/universe/repo";
import { requireNovel, validMapScope } from "@/lib/universe/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { characterId: "str", chapterId: "str|null", fromLocationId: "str|null", toLocationId: "str|null", storyTime: "str", note: "str" } as const;

export const GET = handle(async (request) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  requireNovel(novelId);
  return ok({ items: repo.listMigrations(novelId) });
});
export const POST = handle(async (request) => {
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "novelId");
  const characterId = requireString(body, "characterId", "characterId");
  requireNovel(novelId);
  if (core.getCharacter(characterId)?.novelId !== novelId) return bad("角色不存在或不属于该作品");
  const input = pickFields<MigrationEvent>(body, FIELDS);
  if (input.chapterId && core.getChapter(input.chapterId)?.novelId !== novelId) return bad("章节不存在或不属于该作品");
  for (const id of [input.fromLocationId, input.toLocationId]) {
    if (!id) continue;
    const location = repo.getMapLocation(id);
    if (!location || !validMapScope(location, novelId)) return bad("地图节点不存在或不属于当前范围");
  }
  if (!input.fromLocationId && !input.toLocationId) return bad("迁徙至少需要起点或终点");
  return ok(repo.createMigration(novelId, { characterId, chapterId: input.chapterId ?? null, fromLocationId: input.fromLocationId ?? null, toLocationId: input.toLocationId ?? null, storyTime: input.storyTime ?? "", note: input.note ?? "" }), { status: 201 });
});
