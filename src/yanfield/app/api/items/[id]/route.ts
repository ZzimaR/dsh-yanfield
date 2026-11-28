import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { pickFields, readBody } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import type { StoryItem } from "@/lib/types";
import * as repo from "@/lib/universe/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { sourceWorldId: "str|null", name: "str", description: "str", tags: "str[]" } as const;

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const item = repo.getItem(params.id);
  return item ? ok(item) : notFound("道具不存在");
});
export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const current = repo.getItem(params.id);
  if (!current) return notFound("道具不存在");
  const body = await readBody(request);
  if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) return bad("资料已有新修改，请重新打开并核对后保存", 409);
  const patch = pickFields<StoryItem>(body, FIELDS);
  if (patch.name !== undefined && !patch.name.trim()) return bad("道具名称不能为空");
  if (patch.sourceWorldId) {
    const source = core.getWorld(patch.sourceWorldId);
    if (source?.novelId !== current.novelId || source.category !== "item") return bad("来源道具设定不存在或不属于该作品");
  }
  if (!Object.keys(patch).length) return bad("没有可更新的字段");
  return ok(repo.updateItem(params.id, patch.name === undefined ? patch : { ...patch, name: patch.name.trim() }));
});
export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  if (!repo.getItem(params.id)) return notFound("道具不存在");
  if (repo.countLedgerItemReferences(params.id)) return bad("道具仍有账本流水，请先删除或转移相关流水");
  repo.deleteItem(params.id);
  return ok({ ok: true });
});
