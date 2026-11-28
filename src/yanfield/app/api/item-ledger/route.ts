import { bad, handle, ok } from "@/lib/api-utils";
import { pickEnum, pickFields, queryParam, readBody, requireQueryParam, requireString } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import type { ItemLedgerEntry } from "@/lib/types";
import * as repo from "@/lib/universe/repo";
import { requireNovel } from "@/lib/universe/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const ACTIONS = ["acquired", "transferred", "lost", "used", "changed"] as const;
const FIELDS = { itemId: "str", chapterId: "str|null", actorCharacterId: "str|null", holderCharacterId: "str|null", action: "str", state: "str", storyTime: "str", note: "str" } as const;

export const GET = handle(async (request) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  requireNovel(novelId);
  return ok({ items: repo.listLedger(novelId, queryParam(request, "itemId") || undefined) });
});
export const POST = handle(async (request) => {
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "novelId");
  const itemId = requireString(body, "itemId", "itemId");
  requireNovel(novelId);
  if (repo.getItem(itemId)?.novelId !== novelId) return bad("道具不存在或不属于该作品");
  const action = pickEnum(body, "action", ACTIONS, "道具动作");
  if (!action) return bad("道具动作无效");
  const input = pickFields<ItemLedgerEntry>(body, FIELDS);
  if (input.chapterId && core.getChapter(input.chapterId)?.novelId !== novelId) return bad("章节不存在或不属于该作品");
  for (const id of [input.actorCharacterId, input.holderCharacterId]) {
    if (id && core.getCharacter(id)?.novelId !== novelId) return bad("角色不存在或不属于该作品");
  }
  return ok(repo.createLedgerEntry(novelId, { itemId, action, chapterId: input.chapterId ?? null, actorCharacterId: input.actorCharacterId ?? null, holderCharacterId: input.holderCharacterId ?? null, state: input.state ?? "", storyTime: input.storyTime ?? "", note: input.note ?? "" }), { status: 201 });
});
