import { bad, handle, ok } from "@/lib/api-utils";
import { pickFields, readBody, requireQueryParam, requireString } from "@/app/api/_lib/http";
import type { MoodboardCard } from "@/lib/types";
import { MOODBOARD_CARD_MIN_HEIGHT, MOODBOARD_CARD_MIN_WIDTH, MOODBOARD_HEIGHT, MOODBOARD_WIDTH, clampMoodboardCard, resizeMoodboardCard } from "@/lib/universe/moodboard";
import * as repo from "@/lib/universe/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { assetId: "str|null", title: "str", note: "str", tags: "str[]", x: "num", y: "num", width: "num", height: "num" } as const;

export const GET = handle(async (request) => {
  const moodboardId = requireQueryParam(request, "moodboardId", "moodboardId");
  const board = repo.getBoard(moodboardId);
  if (!board) return bad("情绪板不存在", 404);
  return ok({ items: repo.listCards(moodboardId) });
});
export const POST = handle(async (request) => {
  const body = await readBody(request);
  const moodboardId = requireString(body, "moodboardId", "moodboardId");
  const board = repo.getBoard(moodboardId);
  if (!board) return bad("情绪板不存在", 404);
  const input = pickFields<MoodboardCard>(body, FIELDS);
  if (input.assetId && repo.getAsset(input.assetId)?.novelId !== board.novelId) return bad("资产不存在或不属于该作品");
  const rawWidth = input.width ?? 220;
  const rawHeight = input.height ?? 180;
  if (!Number.isInteger(rawWidth) || !Number.isInteger(rawHeight) || rawWidth < MOODBOARD_CARD_MIN_WIDTH || rawHeight < MOODBOARD_CARD_MIN_HEIGHT || rawWidth > MOODBOARD_WIDTH || rawHeight > MOODBOARD_HEIGHT) return bad("情绪板卡片尺寸无效");
  const size = resizeMoodboardCard({ width: rawWidth, height: rawHeight }, rawWidth, rawHeight);
  const point = clampMoodboardCard({ x: input.x ?? 0, y: input.y ?? 0 }, size);
  return ok(repo.createCard(moodboardId, board.novelId, { assetId: input.assetId ?? null, title: input.title ?? "", note: input.note ?? "", tags: input.tags ?? [], ...point, ...size }), { status: 201 });
});
