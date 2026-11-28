import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { pickFields, readBody } from "@/app/api/_lib/http";
import type { Moodboard } from "@/lib/types";
import * as repo from "@/lib/universe/repo";
import { removeAssetFile } from "@/lib/universe/assets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { title: "str", description: "str" } as const;

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const item = repo.getBoard(params.id);
  return item ? ok(item) : notFound("情绪板不存在");
});
export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const current = repo.getBoard(params.id);
  if (!current) return notFound("情绪板不存在");
  const body = await readBody(request);
  if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) return bad("资料已有新修改，请重新打开并核对后保存", 409);
  const patch = pickFields<Moodboard>(body, FIELDS);
  if (patch.title !== undefined && !patch.title.trim()) return bad("情绪板标题不能为空");
  if (!Object.keys(patch).length) return bad("没有可更新的字段");
  return ok(repo.updateBoard(params.id, patch.title === undefined ? patch : { ...patch, title: patch.title.trim() }));
});
export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  const board = repo.getBoard(params.id);
  if (!board) return notFound("情绪板不存在");
  const assetIds = [...new Set(repo.listCards(params.id).flatMap((card) => card.assetId ? [card.assetId] : []))];
  repo.deleteBoard(params.id);
  for (const assetId of assetIds) if (!repo.countAssetReferences(assetId)) await removeAssetFile(assetId);
  return ok({ ok: true });
});
