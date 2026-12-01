/** Side-by-side model comparison: one shared prompt, parallel stateless completions. */
import { ApiError } from "@/lib/api-utils";
import { assembleContext } from "@/lib/ai/context";
import { mergeContextConfig } from "@/lib/ai/engine";
import { agentPreamble, withLanguageDirective } from "@/lib/ai/prompts";
import { redactProviderEndpoint, streamCompletion, type AiMessage } from "@/lib/ai/provider";
import { retrieveRag } from "@/lib/ai/rag-status";
import { modelThinking } from "@/lib/ai/thinking";
import * as repo from "@/lib/repo";
import { estimateTokens, uid } from "@/lib/ui/cn";
import type { AiUsage, CompareRequest, CompareStreamEvent, CompareTargetInfo, CompareTargetInput } from "@/lib/types";

interface ResolvedTarget extends CompareTargetInfo {
  provider: NonNullable<ReturnType<typeof repo.getProvider>>;
  thinkingLevel: ReturnType<typeof modelThinking>;
}

function resolveTargets(targets: CompareTargetInput[]): ResolvedTarget[] {
  const settings = repo.getSettings();
  const seen = new Set<string>();
  return targets.map((target) => {
    const key = `${target.providerId}\u0000${target.model}`;
    if (seen.has(key)) throw new ApiError("对比目标不能重复", 400);
    seen.add(key);
    const provider = repo.getProvider(target.providerId);
    if (!provider || !provider.enabled) throw new ApiError("对比模型服务不存在或已停用", 400);
    if (!provider.models.some((model) => model.id === target.model)) throw new ApiError("对比模型不属于所选服务", 400);
    return { ...target, providerName: provider.name, provider, thinkingLevel: modelThinking(settings, provider, target.model) };
  });
}

function safeError(error: unknown, provider: ResolvedTarget["provider"]): string {
  const raw = error instanceof Error ? error.message : String(error)
  return redactProviderEndpoint(raw.replaceAll(provider.apiKey, "[redacted]")).slice(0, 500)
}

export async function* runCompare(request: CompareRequest, signal?: AbortSignal): AsyncGenerator<CompareStreamEvent> {
  const novel = repo.getNovel(request.novelId)
  if (!novel) throw new ApiError("作品不存在", 404)
  if (request.chapterId && repo.getChapter(request.chapterId)?.novelId !== novel.id) throw new ApiError("章节不属于该作品", 400)
  if (request.targets.length < 2 || request.targets.length > 4) throw new ApiError("对比需要 2 至 4 个模型", 400)
  const targets = resolveTargets(request.targets)
  const config = mergeContextConfig(request.context)
  const context = assembleContext({ novelId: novel.id, chapterId: request.chapterId, config, selection: request.selection, mentions: request.mentions })
  const rag = await retrieveRag({
    novelId: novel.id,
    query: request.message,
    chapterId: request.chapterId,
    enabled: repo.getSettings().rag.enabled,
  })
  const ragText = rag.text
  const locale = request.locale ?? "zh"
  const messages: AiMessage[] = [
    { role: "system", content: withLanguageDirective(`You are a writing assistant. Answer the author's request directly in one pass. Do not claim to have changed files.\n${agentPreamble("supervisor", repo.getSettings())}\n${context.text}${ragText ? `\n${ragText}` : ""}`, locale) },
    { role: "user", content: request.message },
  ]
  const runId = uid("cmp")
  yield {
    type: "compare-start",
    runId,
    targets: targets.map(({ slotId, providerId, model, providerName }) => ({ slotId, providerId, model, providerName })),
    ragStatus: rag.status,
    ragWarning: rag.warning,
  }

  const queue: CompareStreamEvent[] = []
  const outcomes = new Map<string, { status: "complete" | "error" | "aborted" | "timeout"; usage: AiUsage }>()
  let wake: (() => void) | null = null
  const push = (event: CompareStreamEvent) => { queue.push(event); wake?.(); wake = null }
  const take = (): Promise<CompareStreamEvent> => queue.length ? Promise.resolve(queue.shift()!) : new Promise((resolve) => { wake = () => resolve(queue.shift()!) })
  const started = Date.now()

  const worker = async (target: ResolvedTarget) => {
    const targetStarted = Date.now()
    let usage: AiUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0, latencyMs: 0, estimatedTokens: true }
    let status: "complete" | "error" | "aborted" | "timeout" = "complete"
    let errorText = ""
    let timedOut = false
    let outputTokens = 0
    const timeout = AbortSignal.timeout(180000)
    timeout.addEventListener("abort", () => { timedOut = true }, { once: true })
    const combined = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any?.([signal ?? new AbortController().signal, timeout]) ?? timeout
    push({ type: "target-start", slotId: target.slotId })
    try {
      for await (const chunk of streamCompletion({
        provider: target.provider, model: target.model, messages,
        temperature: 0.7, thinkingLevel: target.thinkingLevel, signal: combined,
      })) {
        if (signal?.aborted) throw new DOMException("aborted", "AbortError")
        if (chunk.type === "delta") { outputTokens += estimateTokens(chunk.text); push({ type: "target-delta", slotId: target.slotId, text: chunk.text }) }
        if (chunk.type === "reasoning") { outputTokens += estimateTokens(chunk.text); push({ type: "target-reasoning", slotId: target.slotId, text: chunk.text }) }
        if (chunk.type === "usage") {
          usage = {
            promptTokens: chunk.promptTokens, completionTokens: chunk.completionTokens,
            totalTokens: chunk.promptTokens + chunk.completionTokens, latencyMs: Date.now() - targetStarted,
            estimatedTokens: false,
            ...(chunk.cachedInputTokens !== undefined ? { cachedInputTokens: chunk.cachedInputTokens } : {}),
            ...(chunk.cost ? { reportedCost: { ...chunk.cost, complete: true } } : {}),
          }
        }
      }
      if (signal?.aborted) status = "aborted"
      else if (timedOut) status = "timeout"
    } catch (error) {
      status = signal?.aborted ? "aborted" : timedOut ? "timeout" : "error"
      errorText = safeError(error, target.provider)
    } finally {
      if (usage.estimatedTokens) {
        usage.promptTokens = messages.reduce((sum, message) => sum + estimateTokens(message.content) + 4, 0)
        usage.completionTokens = outputTokens
        usage.totalTokens = usage.promptTokens + usage.completionTokens
      }
      usage.latencyMs = Date.now() - targetStarted
      outcomes.set(target.slotId, { status, usage })
      repo.addAiLog({ novelId: novel.id, chapterId: request.chapterId || null, feature: "custom", provider: target.provider.name, model: target.model, promptTokens: usage.promptTokens, completionTokens: usage.completionTokens, latencyMs: usage.latencyMs, status: status === "complete" ? "ok" : status === "error" ? "error" : "aborted", error: errorText, promptPreview: request.message.slice(0, 600) })
      repo.recordAiTokens(usage.totalTokens)
      push({ type: "target-end", slotId: target.slotId, status, usage, ...(errorText ? { error: errorText } : {}) })
    }
  }

  let remaining = targets.length
  const workers = targets.map(worker)
  while (remaining > 0) {
    const event = await take()
    if (event.type === "target-end") remaining--
    yield event
  }
  await Promise.all(workers)
  const all = [...outcomes.values()]
  const usage: AiUsage = {
    promptTokens: all.reduce((sum, item) => sum + item.usage.promptTokens, 0),
    completionTokens: all.reduce((sum, item) => sum + item.usage.completionTokens, 0),
    totalTokens: all.reduce((sum, item) => sum + item.usage.totalTokens, 0),
    latencyMs: Date.now() - started,
    estimatedTokens: all.some((item) => item.usage.estimatedTokens),
  }
  yield { type: "compare-done", status: signal?.aborted ? "aborted" : all.every((item) => item.status === "complete") ? "complete" : "partial", usage }
}
