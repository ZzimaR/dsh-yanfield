import { ApiError, handle } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { sseResponse, linkedSignal } from "../sse";
import { runStyleArena } from "@/lib/ai/style-arena";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (request) => {
  const body = await readBody(request);
  const parsed = z.object({
    novelId: z.string().min(1), chapterId: z.string().nullable().optional(), prompt: z.string().min(1).max(12000),
    styles: z.array(z.object({ id: z.string().min(1).max(80), label: z.string().min(1).max(80), instructions: z.string().min(1).max(4000) })).length(2),
    locale: z.enum(["zh", "en"]).optional(),
  }).safeParse(body);
  if (!parsed.success) throw new ApiError("竞技场参数无效", 400);
  return sseResponse((signal) => runStyleArena(parsed.data, linkedSignal(request, signal)));
});
