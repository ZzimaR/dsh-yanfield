import * as repo from "@/lib/repo"
import { tx } from "@/lib/db"
import { ApiError } from "@/lib/api-error"
import { resolveTarget, mergeContextConfig } from "@/lib/ai/engine"
import { conversationContext } from "./conversation"
import { agentPreamble } from "@/lib/ai/prompts"
import { estimateTokens, stripHtml, uid } from "@/lib/ui/cn"
import type { AiStreamEvent } from "@/lib/types"
import type { AiMessage } from "@/lib/ai/provider"
import { createCompletion, messageTokens, TaskBudgetError } from "./complete"
import { legacyChapterOperation } from "./chapter-tool"
import { executionPolicy } from "./policy"
import { organizeNotes } from "./changes"
import { WRITER_STYLE } from "@/lib/defaults"
import { AGENT_INSTRUCTIONS } from "./instructions"
import { reviewChapters, reviewCommand } from "./review"
import { runTools, toolError } from "./loop"
import { proseEditor } from "./prose"
import { proposalsNeedRecap } from "./recap"
import { agentReplySources, formatAgentReply } from "./reply"
import { checkCandidateBases, getRun, retireCandidates, saveRun, validateResume } from "./store"
import { sameFields } from "./schema"
import type { AgentRequest, AgentRun, AgentStep, Fields } from "./types"
import { rememberDraft } from "./quality"
import { planTask, taskMemory, verifyPlan } from "./task"
import { openWorkspace } from "./workspace"

export async function* runAgent(request: AgentRequest, signal?: AbortSignal): AsyncGenerator<AiStreamEvent> {
  const novel=repo.getNovel(request.novelId)
  if (!novel) throw new ApiError("作品不存在",404)
  let retry = request.retryRunId ? getRun(request.retryRunId) : undefined
  if (retry) {
    if (!request.sessionId || retry.novelId!==novel.id || retry.sessionId!==request.sessionId || retry.request!==request.message) throw new ApiError("重试任务与会话不匹配",400)
    if (retry.status==="running") throw new ApiError("任务仍在运行",409)
    assertRetryMessage(retry)
    const continuesCandidate = retry.requestContext?.continuesCandidate ??
      Boolean(retry.requestContext?.previousRunId && /^(?:请基于这份候选继续修改[：:]|(?:Please )?(?:keep editing|continue (?:editing|revising)) (?:this|the) (?:proposal|draft))/i.test(retry.request));
    const savedOperation = retry.requestContext?.chapterOperation
    const chapterOperation = savedOperation === undefined ? legacyChapterOperation(retry.request) : savedOperation
    request = {...request, ...retry.requestContext, audit: retry.requestContext?.audit, revision: retry.requestContext?.revision, continuesCandidate, chapterOperation, chapterId:retry.chapterId}
  }
  if (request.revision) {
    const { chapterId, updatedAt } = request.revision
    const source = repo.getChapter(chapterId)
    if (!source || source.novelId !== novel.id || source.updatedAt !== updatedAt) {
      throw new ApiError("原文已变化或无法定位，请重新查找", 409)
    }
    request = { ...request, chapterId, taskMode: "revise", selection: undefined, selectionReference: undefined,
      previousRunId: undefined, continuesCandidate: false, chapterOperation: null, writingPreset: undefined, snapshot: undefined }
  }
  if(request.chapterId && repo.getChapter(request.chapterId)?.novelId!==novel.id) throw new ApiError("章节不属于该作品",400)
  const target=resolveTarget("chat")
  const config=mergeContextConfig(request.context)
  const preferences = repo.getSettings()
  const memory = !config.outlineOnly ? {
    global: preferences.globalMemory?.trim() || undefined,
    book: novel.bookMemory?.trim() || undefined,
  } : {}
  const hasMemory = Boolean(memory.global || memory.book)
  const writingContext = hasMemory
    ? { ...config, customInstruction: JSON.stringify({ preferences: memory, currentInstruction: config.customInstruction }) }
    : config
  const policy = executionPolicy({ ...request, context: config })
  if (policy.mode !== "auto" && request.chapterOperation) throw new ApiError("请切换到自动模式再使用章节操作", 400)
  const selection=config.includeSelection?request.selection:undefined
  const model = target.provider.models.find(item => item.id === target.model)
  const window = model?.contextWindow ?? 0
  const reserve = Math.min(config.maxTokens || model?.maxOutputTokens || 8000, model?.maxOutputTokens || Infinity)
  const capacity = window > 0 ? Math.max(1, Math.floor(window * 0.9) - reserve) : 0
  const budget = capacity && config.contextBudget ? Math.min(capacity, config.contextBudget) : capacity || config.contextBudget
  const started = Date.now()
  const run: AgentRun = {
    id: uid("agent"), novelId: novel.id, novelTitle: novel.title, chapterId: request.chapterId ?? null, request: request.message,
    ownerPid: process.pid, status: "running", summary: "正在理解任务", error: "", steps: [], changes: [], references: [],
    usage: { promptTokens: 0, completionTokens: 0, totalTokens: 0, latencyMs: 0 },
    model: target.model, provider: target.provider.name, preview: "",
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(),
  }
  // Continue the same checkpoint and chat message. A completed review can still be regenerated.
  if (request.retryFailed && !retry?.failedItems?.length) throw new ApiError("没有可单独重试的失败项", 409)
  const resume = request.retryFailed || (retry?.review && !retry.review.finished) ? retry : undefined
  if (resume) {
    run.createdAt = resume.createdAt
    run.id = resume.id
    run.messageId = resume.messageId
    run.review = resume.review
    run.audit = resume.audit
    run.steps = resume.steps
    if (request.retryFailed) {
      validateResume(resume)
      run.draftSwitched = resume.draftSwitched
      run.changes = resume.changes
      run.failedItems = resume.failedItems
      run.plan = resume.plan
      run.references = resume.references
    }
    run.spending = resume.spending
    retry = undefined
  }
  const retireIds = new Set<string>()
  const retired: AgentRun[] = []
  let restoredRetry: AgentRun | undefined
  const previousRunId = request.revision || request.audit || config.outlineOnly || /^\/review(?:\s|$)/i.test(request.message) ? undefined
    : resume ? resume.requestContext?.previousRunId : retry ? retry.requestContext?.previousRunId : request.previousRunId
  let priorRun: AgentRun | undefined
  if (previousRunId) {
    priorRun = getRun(previousRunId)
    if (priorRun.novelId !== novel.id) throw new ApiError("任务不属于该作品", 400)
    if (priorRun.sessionId && priorRun.sessionId !== request.sessionId) throw new ApiError("任务不属于该会话", 400)
    if (priorRun.status === "running") throw new ApiError("任务仍在运行", 409)
    if (retry) {
      // Older revisions recorded the parent read and replacement, but no explicit supersession link.
      const observed = new Set(retry.steps.filter(step => step.tool === "read" && step.status === "complete")
        .flatMap(step => step.targets?.map(target => target.id) ?? []));
      for (const change of priorRun.changes) {
        if (change.state === "rejected" && !change.supersededBy && observed.has(change.id) &&
            retry.changes.some(next => next.kind === change.kind && next.targetId === change.targetId && sameFields(next.before, change.before))) {
          change.supersededBy = retry.id;
        }
      }
    }
  }

  const retire = (ids: string[]) => {
    if (priorRun) checkCandidateBases(priorRun, new Set(ids), retry?.id);
    ids.forEach(id => retireIds.add(id));
  };

  if (request.retryFailed) run.requirements = resume?.requirements
  else if (request.continuesCandidate && priorRun) {
    run.requirements = [...priorRun.requirements ?? [], priorRun.request.slice(0, 500)].slice(-3)
  }
  run.requestContext = {
    revision: request.revision, audit: request.audit, taskMode: policy.mode, chapterId: run.chapterId, agentId: request.agentId ?? "supervisor", context: config,
    mentions: config.outlineOnly ? [] : request.mentions ?? [], selection, selectionReference: selection ? request.selectionReference : undefined,
    snapshot: config.outlineOnly ? undefined : request.snapshot, previousRunId, continuesCandidate: request.continuesCandidate, writingPreset: request.writingPreset, locale: request.locale, chapterOperation: request.chapterOperation ?? null,
  }
  const action = { id: run.id, type: "agent-run" as const, label: "任务与改动", payload: { runId: run.id, requestContext: run.requestContext }, applied: false }
  if(request.sessionId) {
    if(repo.getChatSession(request.sessionId)?.novelId!==novel.id) throw new ApiError("会话不属于该作品",400);
    run.sessionId=request.sessionId;
    if(retry?.messageId) run.messageId=retry.messageId;
    else if (!resume) repo.addMessage(request.sessionId,{role:"user",content:request.message,actions:selection?[{id:run.id,type:"selection-reference",label:"引用正文",payload:{text:selection,reference:request.selectionReference},applied:false}]:[]});
    if(!run.messageId) run.messageId=repo.addMessage(request.sessionId,{role:"assistant",content:run.summary,status:"streaming",provider:run.provider,model:run.model,actions:[action]}).id;
  }
  saveRun(run);
  const updateReply=()=>{
    if(run.messageId)repo.updateMessage(run.messageId,{actions:[action],content:run.summary||(run.status==="running"?"正在处理任务":""),status:run.status==="running"?"streaming":run.status==="error"?"error":run.status==="aborted"?"aborted":"complete",usage:run.usage,error:run.error});
  };
  const checkpoint=()=>{
    if (run.plan) verifyPlan(run)
    run.usage.totalTokens=run.usage.promptTokens+run.usage.completionTokens;
    run.usage.latencyMs=Date.now()-started;
    saveRun(run);
    if (!retry) updateReply();
  };

  try {
    yield {type:"meta",runId:run.id,feature:"custom",provider:target.provider.name,model:target.model}
    yield {type:"action",action}
    yield {type:"agent",run}
    const review = request.audit ? { ...request.audit, focus: request.message } : reviewCommand(request.message)
    if (target.provider.kind === "demo") {
      run.summary = "当前是离线演示模型，无法可靠执行多步任务。请在模型设置中选择实际模型后重试。"
      run.status = "complete"
    } else if (review) {
      if (config.outlineOnly || request.chapterOperation || request.continuesCandidate || request.writingPreset) {
        throw new ApiError("请关闭仅章纲模式并单独发送审稿指令", 400)
      }
      const complete = createCompletion(target, config, request, run, checkpoint, [], 0, signal)
      yield* reviewChapters(run, review, config, complete, budget, checkpoint, signal)
      run.status = "complete"
    } else {
      if (config.outlineOnly) {
        if (request.continuesCandidate) throw new ApiError("仅章纲模式只支持起草新章或追加正文", 400);
        request = { ...request, history: [], mentions: [], snapshot: undefined, selection: undefined, selectionReference: undefined };
      }
      if (!request.retryFailed && request.continuesCandidate &&
          !priorRun?.changes.some(change => change.state === "pending" || (retry && change.supersededBy === retry.id))) {
        throw new ApiError("原候选已不可继续修改，请打开最新候选", 409);
      }
      const workspace = openWorkspace(novel, request, config, run, priorRun)
      if (!request.retryFailed && !request.chapterOperation) {
        const plan = planTask(request.message, workspace.chapters).filter(goal => policy.acceptsGoal(goal.kind))
        if (plan.length) run.plan = plan
      }
      const chapterTool = request.chapterOperation
      const { tools } = policy
      const toolTokens = estimateTokens(JSON.stringify(tools))
      const complete = createCompletion(target, config, request, run, checkpoint, tools, toolTokens, signal, policy.limits.requests)
      const selectedToolInstruction = config.outlineOnly
        ? "\n本轮开启仅章纲。章节目录和章节读取只提供标题、位置和是否为空。读章纲获得内容。仅可追加现有章节或起草新章；不要改写已有正文，不要引用对话历史或整理正文资料。"
        : chapterTool
        ? `\n本轮作者选定了章节操作。唯一可用的改动工具是 ${chapterTool}。可先查找和读取。缺少必要信息时请询问作者。`
        : ""
      const chatSample = policy.mode === "auto" && !request.chapterOperation && !request.writingPreset
        ? "\n【仅限聊天试写】作者只要试写样稿时，直接给正文。" + WRITER_STYLE : ""
      const system: AiMessage = { role: "system", content: AGENT_INSTRUCTIONS + selectedToolInstruction + chatSample + "\n" + agentPreamble(request.agentId, preferences) }
      const syncAfterWriting = Boolean(preferences.syncAfterWriting && policy.mode === "auto" &&
        !config.outlineOnly && !selection && !request.retryFailed && !request.chapterOperation && !request.revision)
      const context = {
        preferences: hasMemory ? memory : undefined,
        styleGuide: !config.outlineOnly && config.includeStyleGuide && novel.styleGuide
          ? novel.styleGuide.slice(0, 1200) : undefined,
        taskMode: policy.mode,
        syncAfterWriting: syncAfterWriting || undefined,
        plan: run.plan,
        retryOnly: request.retryFailed ? run.failedItems : undefined,
        previousTask: request.continuesCandidate && priorRun ? taskMemory(priorRun) : undefined,
        previousCandidates: priorRun?.changes.filter(change => change.state === "pending" || (retry && change.supersededBy === retry.id))
          .map(({ id, kind, targetId, title }) => ({ id, kind, targetId, title })),
        customInstruction: config.customInstruction || undefined,
        current: { request: request.message, chapterId: run.chapterId, activeChapter: workspace.activeChapter, novelId: novel.id, novelTitle: novel.title, selection,
          mentions: request.mentions, snapshot: request.snapshot,
          continuesCandidate: request.continuesCandidate, writingPreset: request.writingPreset },
      }
      const availableTokens = () => budget ? budget - toolTokens - messageTokens(system, request.locale) -
        messageTokens({ role: "user", content: JSON.stringify(context) }, request.locale) - 1000 : Infinity
      if (context.styleGuide && availableTokens() < 0) {
        context.styleGuide = undefined
        run.shortenedContext = true
      }
      const available = Math.max(0, availableTokens())
      // Only prime an explicit current-chapter read. Keep excerpts inside the
      // normal workspace visibility, pagination, evidence and context budget.
      let chapterRead: Fields | undefined
      if (workspace.activeChapter && !config.outlineOnly && !request.selection && !request.chapterOperation &&
          !request.continuesCandidate && !request.retryRunId && !request.writingPreset && available >= 4096 &&
          workspace.mentioned("chapter", workspace.activeChapter.id)) {
        signal?.throwIfAborted()
        const { id, title } = workspace.activeChapter
        const page = workspace.readPage({ kind: "chapter", id, offset: 0, limit: 12000 }, Math.min(6000, Math.floor(available / 4)))
        if (page.contentEnd) {
          chapterRead = page
          run.steps.push({
            id: uid("step"), tool: "read", label: "读取材料", status: "complete",
            detail: page.truncated ? "已读取第 {start}–{end} 字符，共 {total} 字符，后续尚未读取" : "已读取第 {start}–{end} 字符，共 {total} 字符",
            detailValues: { start: 1, end: Number(page.contentEnd), total: Number(page.contentTotal) },
            manuscriptChars: stripHtml(String(page.content)) ? Number(page.contentEnd) : undefined,
            targets: [{ kind: "chapter", id, title }],
          })
          if (run.metrics) run.metrics.toolCalls++
          checkpoint()
          yield { type: "agent", run }
        }
      }
      const conversation = conversationContext(request.history ?? [], available * policy.historyShare)
      if (run.metrics) {
        run.metrics.historyTokens = conversation.tokens
        run.metrics.compactedMessages = conversation.compacted
      }
      const messages: AiMessage[] = [
        system,
        { role: "user", content: JSON.stringify({ ...conversation.payload, ...context, chapterRead }) },
      ]
      const edit = proseEditor(novel, request, writingContext, run, workspace, complete, budget, priorRun, retire, signal, !!preferences.reviewDrafts)
      const organized = new Set<string>()
      async function* organize(id: string): AsyncGenerator<AiStreamEvent, Fields> {
        const step: AgentStep = { id: uid("step"), tool: "organize_materials", label: "整理正文资料", detail: "", status: "running" }
        run.materialPolicy = "auto"
        run.steps.push(step)
        checkpoint()
        yield { type: "agent", run }
        let receipt: Fields
        try {
          organized.add(id)
          const { changes, skipped } = await organizeNotes(run, workspace, request, complete, budget, new Set([id]), signal)
          step.targets = changes.map(change => ({ kind: change.kind, id: change.targetId ?? change.id, title: change.title, changeId: change.id }))
          step.status = skipped ? changes.length ? "partial" : "error" : "complete"
          step.detail = "{accepted} 项候选已准备，{failed} 项未完成"
          step.detailValues = { accepted: changes.length, failed: skipped }
          receipt = { ok: skipped === 0, changes: step.targets, skipped,
            ...(skipped ? { error: "部分资料未通过原文和重复项校验。" } : {}) }
        } catch (error) {
          if (error instanceof TaskBudgetError) throw error
          signal?.throwIfAborted()
          step.status = "error"
          step.detail = toolError(error).message
          receipt = { ok: false, error: step.detail }
        }
        checkpoint()
        yield { type: "agent", run }
        return receipt
      }
      yield* runTools({ run, request, syncAfterWriting, prior: priorRun, workspace, complete, messages, budget, checkpoint, edit, organize, signal, toolTokens, retire,
        policy })
      for (const change of run.changes.filter(item => item.syncOnApply && item.state === "pending")) {
        if (!syncAfterWriting || organized.has(change.id)) continue
        const receipt = yield* organize(change.id)
        if (!receipt.ok) run.incomplete = (run.incomplete ?? 0) + 1
      }
      workspace.collectCitations(run.summary)
      if (proposalsNeedRecap(run.changes, run.summary)) run.recap = true
      run.status = run.changes.some(change => change.state === "pending") ? "ready" : run.incomplete ? "partial" : "complete"
    }
  } catch(error) {
    if (error instanceof TaskBudgetError) run.errorCode = "TASK_BUDGET"
    const aborted = signal?.aborted || (error instanceof Error && error.name === "AbortError")
    run.status=aborted?"aborted":"error";
    run.errorCode ??= aborted ? (signal?.aborted ? "AGENT_ABORTED" : "MODEL_ABORTED") : "AGENT_EXECUTION_FAILED"
    if ((aborted && !run.answering) || run.summary === "正在理解任务") run.summary = ""
    run.error=aborted?(run.changes.some(change=>change.state==="pending")?"已停止，完成的候选已保留":"已停止"):error instanceof Error?error.message:"任务失败";
    run.steps.filter(s=>s.status==="running").forEach(s=>{s.status="error";s.detail=run.error;});
  } finally {
    delete run.ownerPid
    delete run.answering;
    if (run.status === "running") {
      run.status="aborted";
      run.summary="";
      run.error=run.changes.some(change=>change.state==="pending")?"连接中断，完成的候选已保留":"连接中断";
      run.steps.filter(step=>step.status==="running").forEach(step=>{step.status="error";step.detail=run.error;});
    }
    const replySources = agentReplySources(run.summary, run);
    if (replySources.length) run.replySources = replySources;
    run.summary = formatAgentReply(run.summary, run);
    if (retry && run.status === "ready" && !run.incomplete && !coversPendingChanges(retry, run)) {
      run.incomplete = 1
      run.error = "重新生成未覆盖原有候选，已保留原回复"
    }
    if (retry || (priorRun && retireIds.size && run.status === "ready" && !run.incomplete)) {
      try {
        const replacementReady = !retry || (!run.incomplete &&
          (run.status === "ready" || (run.status === "complete" && !retry.changes.some(change => change.state === "pending"))));
        if (replacementReady) {
          retired.push(...tx(() => {
            if (retry) assertRetryMessage(retry);
            const updated: AgentRun[] = [];
            if (priorRun && retireIds.size) updated.push(retireCandidates(run.id, priorRun, retireIds, retry?.id));
            if (retry) {
              const ids = new Set(retry.changes.filter(change => change.state === "pending").map(change => change.id));
              if (ids.size) updated.push(retireCandidates(run.id, retry, ids));
            }
            checkpoint();
            if (retry) updateReply();
            return updated;
          }));
        } else {
          restoredRetry = getRun(retry!.id);
          run.changes = [];
          checkpoint();
        }
      } catch (error) {
        run.status = "error";
        run.summary = "";
        run.error = toolError(error).message;
        run.changes = [];
        if (retry) restoredRetry = getRun(retry.id);
        checkpoint();
      }
    } else {
      checkpoint();
    }
    repo.addAiLog({novelId:novel.id,chapterId:request.chapterId||null,feature:"custom",provider:run.provider,model:run.model,cachedInputTokens:run.usage.cachedInputTokens,cacheReportedInputTokens:run.usage.cacheReportedInputTokens,promptTokens:run.usage.promptTokens,completionTokens:run.usage.completionTokens,latencyMs:run.usage.latencyMs,status:run.status==="aborted"?"aborted":run.status==="error"||run.incomplete?"error":"ok",error:run.error,promptPreview:request.message.slice(0,600),responsePreview:run.summary.slice(0,600)});
    repo.recordAiTokens(run.usage.totalTokens);
  }
  if (retired.length) yield { type: "agent-retired", runs: retired };
  yield {type:"agent",run};
  if (restoredRetry) yield { type: "agent-retry-restored", run: restoredRetry };
  yield {type:"done",usage:run.usage};
}

// A replacement must account for every pending target, including new cards without IDs.
function coversPendingChanges(previous: AgentRun, next: AgentRun) {
  const remaining = next.changes.filter(change => change.state === "pending")
  return previous.changes.filter(change => change.state === "pending").every(old => {
    const index = remaining.findIndex(change =>
      change.kind === old.kind && change.op === old.op && change.targetId === old.targetId &&
      (old.targetId !== null || old.title === change.title) &&
      change.chapterDirectory?.kind === old.chapterDirectory?.kind &&
      change.chapterPair?.second.id === old.chapterPair?.second.id &&
      change.chapterPair?.kind === old.chapterPair?.kind &&
      Boolean(change.chapterSplit) === Boolean(old.chapterSplit) &&
      Boolean(change.chapterBatch) === Boolean(old.chapterBatch) &&
      !old.chapterBatch?.entries.some(entry => !change.chapterBatch?.entries.some(item => item.before.id === entry.before.id)))
    if (index < 0) return false
    rememberDraft(remaining[index], old)
    remaining.splice(index, 1)
    return true
  })
}

function assertRetryMessage(retry: AgentRun) {
  const message = retry.messageId ? repo.getMessage(retry.messageId) : undefined;
  if (!message?.actions.some(action => action.type === "agent-run" && action.id === retry.id)) {
    throw new ApiError("该回复已有更新，请重新打开会话后再重试", 409);
  }
}
