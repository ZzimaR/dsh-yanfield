import { deaiLevels } from "@/lib/ai/deai"
import { ApiError, handle, ok } from "@/lib/api-utils";
import { readBody, requireQueryParam } from "@/app/api/_lib/http";
import { sseResponse, linkedSignal } from "../sse";
import { runAgent } from "@/lib/ai/agent/run";
import { listRuns, recentAudits } from "@/lib/ai/agent/store";
import { topics } from "@/lib/ai/agent/audit-types"
import { taskModes } from "@/lib/ai/agent/mode"
import { chapterOperations } from "@/lib/ai/agent/chapter-tool";
import type { AgentRequest } from "@/lib/ai/agent/types";
import { MAX_CONTEXT_BUDGET, MAX_OUTPUT_TOKENS } from "@/lib/types";
import { z } from "zod";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export const GET = handle(async request => {
  const novelId = requireQueryParam(request, "novelId", "作品")
  const audits = new URL(request.url).searchParams.get("view") === "recent-audits"
  return ok({ items: audits ? recentAudits(novelId) : listRuns(novelId) })
})
export const POST=handle(async request=>{
  const body=await readBody(request);
  const params=z.object({
    sessionId:z.string().optional(),agentId:z.string().optional(),
    novelId:z.string().min(1), chapterId:z.string().nullable().optional(), message:z.string().trim().min(1).max(60000),
    history:z.array(z.object({role:z.enum(["user","assistant"]),content:z.string().max(100000)})).max(50).optional(),
    snapshot:z.object({kind:z.enum(["world","character","location","foreshadow"]),id:z.string().nullable(),fields:z.record(z.string(),z.unknown())}).optional(),
    retryFailed: z.boolean().optional(), retryRunId:z.string().optional(),previousRunId:z.string().optional(),continuesCandidate:z.boolean().optional(),mentions:z.array(z.object({type:z.string(),id:z.string(),label:z.string()})).max(30).optional(),
    revision: z.strictObject({ chapterId: z.string().min(1), updatedAt: z.string().min(1) }).optional(),
    audit: z.strictObject({
      from: z.number().int().positive(), to: z.number().int().positive(),
      firstId: z.string().min(1), lastId: z.string().min(1), topics: z.array(z.enum(topics)).min(1).max(topics.length),
    }).refine(input => input.to >= input.from).optional(),
    taskMode: z.enum(taskModes).optional(),
    chapterOperation:z.enum(chapterOperations).nullable().optional(),
    deaiLevel: z.enum(deaiLevels).optional(),
    writingPreset:z.enum(["continue","expand","polish","deai"]).optional(),locale:z.enum(["zh","en"]).optional(),
    selection:z.string().max(30000).optional(),
    selectionReference:z.object({chapterTitle:z.string().max(1000),from:z.number().int().nonnegative(),to:z.number().int().positive(),startLine:z.number().int().positive(),endLine:z.number().int().positive()}).optional(),
    context:z.object({
      outlineOnly:z.boolean(),
      contextBudget:z.number().int().min(0).max(MAX_CONTEXT_BUDGET),maxTokens:z.number().int().min(0).max(MAX_OUTPUT_TOKENS),
      includeNovelOutline:z.boolean(),includeVolumeOutline:z.boolean(),includeChapterBlueprint:z.boolean(),
      includeChapterSummaries:z.number().int().min(0).max(100),chapterSummaryMode:z.enum(["summary","tail"]),
      includeArchives:z.boolean(),archiveDepth:z.number().int().min(0).max(100),
      includeCharacters:z.boolean(),characterDetail:z.enum(["brief","standard","full"]),
      includeWorld:z.boolean(),includeForeshadows:z.boolean(),includeStyleGuide:z.boolean(),includeSelection:z.boolean(),
      customInstruction:z.string().max(12000),
    }).partial().optional(),
  }).safeParse(body);
  if (!params.success) {
    const issue = params.error.issues[0]
    const field = issue.path[0]
    console.warn("[yanfield] invalid agent request:", issue.path.join(".") || "(root)", issue.code)
    throw new ApiError(field === "chapterOperation" ? "所选章节操作无效" : "任务参数无效", 400)
  }
  const parsed=params.data;
  return sseResponse(signal=>runAgent({...parsed,agentId:parsed.agentId as AgentRequest["agentId"]},linkedSignal(request,signal)));
});
