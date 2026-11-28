import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { pickFields, readBody } from "@/app/api/_lib/http";
import type { MoodboardCard } from "@/lib/types";
import { MOODBOARD_CARD_MIN_HEIGHT, MOODBOARD_CARD_MIN_WIDTH, MOODBOARD_HEIGHT, MOODBOARD_WIDTH, clampMoodboardCard, resizeMoodboardCard } from "@/lib/universe/moodboard";
import * as repo from "@/lib/universe/repo";
import { removeAssetFile } from "@/lib/universe/assets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { assetId: "str|null", title: "str", note: "str", tags: "str[]", x: "num", y: "num", width: "num", height: "num" } as const;

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const item = repo.getCard(params.id);
  return item ? ok(item) : notFound("情绪板卡片不存在");
});
export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const current = repo.getCard(params.id);
  if (!current) return notFound("情绪板卡片不存在");
  const body = await readBody(request);
  if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) return bad("资料已有新修改，请重新打开并核对后保存", 409);
  const patch = pickFields<MoodboardCard>(body, FIELDS);
  if (patch.assetId && repo.getAsset(patch.assetId)?.novelId !== current.novelId) return bad("资产不存在或不属于该作品");
  const width = patch.width ?? current.width;
  const height = patch.height ?? current.height;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < MOODBOARD_CARD_MIN_WIDTH || height < MOODBOARD_CARD_MIN_HEIGHT || width > MOODBOARD_WIDTH || height > MOODBOARD_HEIGHT) return bad("情绪板卡片尺寸无效");
  const size = resizeMoodboardCard({ width, height }, width, height);
  const point = clampMoodboardCard({ x: patch.x ?? current.x, y: patch.y ?? current.y }, size);
  if (!Object.keys(patch).length) return bad("没有可更新的字段");
  const updated = repo.updateCard(params.id, { ...patch, ...point, ...size });
  if (current.assetId && current.assetId !== updated.assetId && !repo.countAssetReferences(current.assetId)) await removeAssetFile(current.assetId);
  return ok(updated);
});
export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  const card = repo.getCard(params.id);
  if (!card) return notFound("情绪板卡片不存在");
  repo.deleteCard(params.id);
  if (card.assetId && !repo.countAssetReferences(card.assetId)) await removeAssetFile(card.assetId);
  return ok({ ok: true });
});
