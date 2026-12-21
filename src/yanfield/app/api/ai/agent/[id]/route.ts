import { decisions } from "@/lib/ai/agent/audit-types"
import { rememberDraft } from "@/lib/ai/agent/quality"
import { isChapterOperation } from "@/lib/ai/agent/types"
import { validatePatch } from "@/lib/ai/agent/schema"
import { handle, ok } from "@/lib/api-utils";
import { getRun, saveRun, withAgentLinkTitles } from "@/lib/ai/agent/store";
import { readBody, requireQueryParam } from "@/app/api/_lib/http";
import { ApiError } from "@/lib/api-utils";

export const runtime="nodejs";
export const dynamic="force-dynamic";
export const GET=handle<{id:string}>(async(request,{params})=>{
  const novelId=requireQueryParam(request,"novelId","作品");
  const value=getRun(params.id);
  if(value.novelId!==novelId)throw new ApiError("任务不属于该作品",404);
  return ok(withAgentLinkTitles(value));
});
export const PATCH=handle<{id:string}>(async(request,{params})=>{
  const body=await readBody(request),value=getRun(params.id);
  if(typeof body.novelId!=="string"||value.novelId!==body.novelId)throw new ApiError("任务不属于该作品",404);
  if(value.status==="running") throw new ApiError("任务仍在运行",409);
  if (body.op === "finding") {
    const issue = value.audit?.findings.find(item => item.id === body.findingId)
    const decision = decisions.find(item => item === body.decision)
    if (!issue || !decision || !value.review?.finished) throw new ApiError("检查项无效", 400)
    if (value.updatedAt !== body.expectedUpdatedAt) throw new ApiError("候选版本已变化，请刷新后重试", 409)
    issue.decision = decision
    saveRun(value)
    return ok(value)
  }
  if(body.op!=="reject" && body.op!=="restore-version") throw new ApiError("不支持的操作",400);
  const change=value.changes.find(c=>c.id===body.changeId);
  if(!change||change.state!=="pending") throw new ApiError("待确认改动不存在",409);
  if ((body.op === "restore-version" || body.expectedUpdatedAt !== undefined) && value.updatedAt !== body.expectedUpdatedAt) {
    throw new ApiError("候选版本已变化，请刷新后重试", 409)
  }
  if (body.op === "restore-version") {
    const draft = typeof body.index === "number" && Number.isInteger(body.index) && change.drafts?.[body.index]
    if (!draft || change.op || change.kind !== "chapter" || isChapterOperation(change) ||
        typeof change.after.content !== "string" || typeof draft.content !== "string") {
      throw new ApiError("候选版本已变化，请刷新后重试", 409)
    }
    const old = { ...change }
    change.after = { ...change.after, ...validatePatch("chapter", { content: draft.content }) }
    change.check = draft.check
    rememberDraft(change, old)
    value.draftSwitched = true
    saveRun(value)
    return ok(value)
  }
  change.state="rejected";saveRun(value);return ok(value);
});
