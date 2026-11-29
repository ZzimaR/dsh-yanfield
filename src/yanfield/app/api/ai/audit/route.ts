import { ApiError, handle } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { sseResponse, linkedSignal } from "../sse";
import { runAiAudit } from "@/lib/ai/audit";
import type { AiAuditRequest } from "@/lib/types";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (request) => {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") throw new ApiError("需要 JSON 请求", 415);
  const body = await readBody(request);
  const parsed = z.object({
    novelId: z.string().min(1),
    chapterId: z.string().nullable().optional(),
    mode: z.enum(["model", "hybrid"]),
    locale: z.enum(["zh", "en"]).optional(),
  }).safeParse(body);
  if (!parsed.success) throw new ApiError("审计参数无效", 400);
  return sseResponse((signal) => runAiAudit(parsed.data as AiAuditRequest, linkedSignal(request, signal)));
});
