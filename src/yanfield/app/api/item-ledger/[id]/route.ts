import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { pickEnum, pickFields, readBody } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import type { ItemLedgerEntry } from "@/lib/types";
import * as repo from "@/lib/universe/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const ACTIONS = ["acquired", "transferred", "lost", "used", "changed"] as const;
const FIELDS = { chapterId: "str|null", actorCharacterId: "str|null", holderCharacterId: "str|null", action: "str", state: "str", storyTime: "str", note: "str" } as const;

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const item = repo.getLedgerEntry(params.id);
  return item ? ok(item) : notFound("道具流水不存在");
});
export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const current = repo.getLedgerEntry(params.id);
  if (!current) return notFound("道具流水不存在");
  const body = await readBody(request);
  if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) return bad("资料已有新修改，请重新打开并核对后保存", 409);
  const patch = pickFields<ItemLedgerEntry>(body, FIELDS);
  if (patch.action !== undefined) {
    const action = pickEnum(body, "action", ACTIONS, "道具动作");
    if (!action) return bad("道具动作无效");
    patch.action = action;
  }
  if (patch.chapterId && core.getChapter(patch.chapterId)?.novelId !== current.novelId) return bad("章节不存在或不属于该作品");
  for (const id of [patch.actorCharacterId, patch.holderCharacterId]) {
    if (id && core.getCharacter(id)?.novelId !== current.novelId) return bad("角色不存在或不属于该作品");
  }
  if (!Object.keys(patch).length) return bad("没有可更新的字段");
  return ok(repo.updateLedgerEntry(params.id, patch));
});
export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  if (!repo.getLedgerEntry(params.id)) return notFound("道具流水不存在");
  repo.deleteLedgerEntry(params.id);
  return ok({ ok: true });
});
