import { ApiError, handle, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { cancelStyleArenaLane } from "@/lib/ai/style-arena";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle<{ runId: string }>(async (request, { params }) => {
  const body = await readBody(request);
  const parsed = z.object({ laneId: z.string().min(1).max(80) }).safeParse(body);
  if (!parsed.success) throw new ApiError("竞技场参数无效", 400);
  if (!cancelStyleArenaLane(params.runId, parsed.data.laneId)) throw new ApiError("文风赛道不存在或已结束", 404);
  return ok({ ok: true });
});
