import { z } from "zod";
import { ApiError, handle } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { runCompare } from "@/lib/ai/compare";
import { linkedSignal, sseResponse } from "../sse";
import { MAX_CONTEXT_BUDGET, MAX_OUTPUT_TOKENS, type CompareStreamEvent } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  novelId: z.string().min(1),
  chapterId: z.string().nullable().optional(),
  message: z.string().trim().min(1).max(60000),
  targets: z.array(z.object({ slotId: z.string().min(1).max(80), providerId: z.string().min(1), model: z.string().min(1) })).min(2).max(4),
  selection: z.string().max(30000).optional(),
  mentions: z.array(z.object({ type: z.enum(["character", "world", "location", "chapter", "archive", "foreshadow"]), id: z.string(), label: z.string() })).max(30).optional(),
  locale: z.enum(["zh", "en"]).optional(),
  context: z.object({
    contextBudget: z.number().int().min(0).max(MAX_CONTEXT_BUDGET),
    maxTokens: z.number().int().min(0).max(MAX_OUTPUT_TOKENS),
    includeNovelOutline: z.boolean(), includeVolumeOutline: z.boolean(), includeChapterBlueprint: z.boolean(),
    includeChapterSummaries: z.number().int().min(0).max(100), chapterSummaryMode: z.enum(["summary", "tail"]),
    includeArchives: z.boolean(), archiveDepth: z.number().int().min(0).max(100),
    includeCharacters: z.boolean(), characterDetail: z.enum(["brief", "standard", "full"]),
    includeWorld: z.boolean(), includeForeshadows: z.boolean(), includeStyleGuide: z.boolean(), includeSelection: z.boolean(),
    customInstruction: z.string().max(12000),
  }).partial().optional(),
});

export const POST = handle(async (request) => {
  const parsed = schema.safeParse(await readBody(request));
  if (!parsed.success) throw new ApiError("任务参数无效：" + parsed.error.issues[0].message, 400);
  return sseResponse<CompareStreamEvent>((signal) => runCompare(parsed.data, linkedSignal(request, signal)));
});
