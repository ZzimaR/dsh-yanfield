import { ApiError, handle } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { sseResponse, linkedSignal } from "@/app/api/ai/sse";
import { runSandboxGeneration } from "@/lib/sandbox/generate";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle<{ id: string }>(async (request, { params }) => {
  const body = await readBody(request);
  const parsed = z.object({ novelId: z.string().min(1), mode: z.enum(["model", "roundtable"]), locale: z.enum(["zh", "en"]).optional(), expectedUpdatedAt: z.string().min(1).max(80).optional(), roles: z.array(z.string().min(1).max(40)).max(8).optional() }).safeParse(body);
  if (!parsed.success) throw new ApiError("沙盘生成参数无效", 400);
  return sseResponse((signal) => runSandboxGeneration({ novelId: parsed.data.novelId, sandboxId: params.id, mode: parsed.data.mode, locale: parsed.data.locale, expectedUpdatedAt: parsed.data.expectedUpdatedAt, roles: parsed.data.roles }, linkedSignal(request, signal)));
});
