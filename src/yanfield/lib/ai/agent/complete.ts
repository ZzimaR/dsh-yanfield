import { isOutputLimitError, officialDeepSeekPricing, streamCompletion, type AiMessage, type ProviderChunk } from "@/lib/ai/provider"
import { resolveTarget } from "@/lib/ai/engine"
import { thinkingProfile } from "@/lib/ai/thinking"
import { withLanguageDirective } from "@/lib/ai/prompts"
import { estimateTokens } from "@/lib/ui/cn"
import type { ContextConfig } from "@/lib/types"
import type { AgentRequest, AgentRun } from "./types"
import { getEffectiveAiPricing, getSettings } from "@/lib/repo"
import { estimateAiCost } from "@/lib/ai/cost"
import { agentTools } from "./tools"

function modelContent(message: AiMessage, locale: "zh" | "en") {
  return message.role === "system" ? withLanguageDirective("", locale).trimStart() + "\n\n" + message.content : message.content
}

export function messageTokens(message: AiMessage, locale: "zh" | "en" = "zh"): number {
  return estimateTokens(modelContent(message, locale) + (message.reasoning_content ?? "")) + 4 +
    (message.toolCalls?.reduce((total, call) => total + estimateTokens(call.name + call.input) + 8, 0) ?? 0)
}
export function createCompletion(defaultTarget: ReturnType<typeof resolveTarget>, config: ContextConfig, request: AgentRequest,
  run: AgentRun, checkpoint: () => void, availableTools: typeof agentTools, toolTokens: number, signal?: AbortSignal, maxRequests = Infinity) {
  const settings = getSettings()
  let writer: ReturnType<typeof resolveTarget> | undefined
  const metrics = run.metrics = {
    requests: 0, peakInput: 0, toolCalls: 0, repeatedReads: 0,
    historyTokens: 0, compactedMessages: 0, toolSchemaTokens: toolTokens,
  }
  const spent = run.spending ??= { tokens: 0, cny: 0, calls: 0 }
  let pricedCalls = 0
  const locale = request.locale ?? "zh"
  return async function* complete(messages: AiMessage[], options: {
    prose?: boolean; tools?: boolean; structured?: boolean; shortWrite?: boolean; temperature?: number; reviewDraft?: boolean
  } = {}): AsyncGenerator<ProviderChunk> {
    if (metrics.requests >= maxRequests) throw new TaskBudgetError("本轮已达到处理步数上限。")
    const target = options.prose && settings.writerModel ? (writer ??= resolveTarget("prose")) : defaultTarget
    if (options.prose) run.writerModel = target.model
    const sameModel = target.model === defaultTarget.model && target.provider.id === defaultTarget.provider.id
    const budgetPrice = officialDeepSeekPricing(target.provider, target.model)
      ?? (sameModel ? getEffectiveAiPricing(settings) : { inputPerMillion: 0, outputPerMillion: 0 })
    const thinking = thinkingProfile(target.provider, target.model)
    const deepThinking = thinking.adapter === "deepseek" && target.thinkingLevel !== "off"
    const input = messages.map(message => message.role === "system" ? { ...message, content: modelContent(message, locale) } : message)
    // Reasoning shares the output limit with the JSON edits. Keep this
    // bounded validation call separate from the author's writing effort.
    const thinkingLevel = options.reviewDraft && thinking.capability?.canDisable ? "off"
      : options.shortWrite && target.thinkingLevel !== "off" && thinking.options.some(option => option.value === "low")
      ? "low" : target.thinkingLevel
    const tools = options.tools ? availableTools : undefined
    let usage: Extract<ProviderChunk, { type: "usage" }> | undefined
    let outputTokens = 0
    const prompt = messages.reduce((sum, message) => sum + messageTokens(message, locale), 0) + (tools ? toolTokens : 0)
    let remaining = settings.agentTokenLimit ? settings.agentTokenLimit - spent.tokens - prompt : Infinity
    if (settings.agentCostLimit) {
      if (!(budgetPrice.inputPerMillion > 0 && budgetPrice.outputPerMillion > 0)) {
        throw new TaskBudgetError("无法估算当前模型费用，请设置单价或关闭费用限制。")
      }
      const balance = (settings.agentCostLimit - spent.cny) * 1e6 - prompt * budgetPrice.inputPerMillion
      remaining = Math.min(remaining, Math.floor(balance / budgetPrice.outputPerMillion))
    }
    if (remaining < 1) throw new TaskBudgetError("预算不足以继续调用模型，已保留本轮成果。")
    const requested = config.maxTokens || undefined
    const modelInfo = target.provider.models.find(item => item.id === target.model)
    if (target !== defaultTarget && modelInfo?.contextWindow) {
      remaining = Math.min(remaining, modelInfo.contextWindow - prompt)
      if (remaining < 1) throw new TaskBudgetError("写手模型上下文不足，请减少引用或更换模型")
    }
    if (options.reviewDraft) remaining = Math.min(remaining, 4096)
    const modelLimit = modelInfo?.maxOutputTokens
    if (modelLimit && (requested || Number.isFinite(remaining))) remaining = Math.min(remaining, modelLimit)
    const maxTokens = Number.isFinite(remaining) ? Math.min(remaining, requested || modelLimit || 8000) : requested
    const call = new AbortController()
    const callSignal = signal ? AbortSignal.any([signal, call.signal]) : call.signal
    try {
      for await (const chunk of streamCompletion({
        provider: target.provider, model: target.model, messages: input, maxTokens, signal: callSignal, tools,
        temperature: options.temperature ?? 0.4, thinkingLevel, disableThinking: !deepThinking,
        outputFormat: options.structured && target.provider.kind === "deepseek" ? "json" : undefined,
      })) {
        signal?.throwIfAborted()
        if (chunk.type === "usage") usage = chunk
        if (chunk.type === "delta" || chunk.type === "reasoning") outputTokens += estimateTokens(chunk.text)
        if (chunk.type === "tool-calls") outputTokens += estimateTokens(JSON.stringify(chunk.calls))
        if (chunk.type !== "reasoning" || deepThinking) yield chunk
      }
      signal?.throwIfAborted()
    } catch (error) {
      if (isOutputLimitError(error) && maxTokens) outputTokens = maxTokens
      throw error
    } finally {
      call.abort()
      const inputUsed = usage?.promptTokens ?? prompt
      const outputUsed = usage?.completionTokens ?? outputTokens
      spent.calls++
      spent.tokens += inputUsed + outputUsed
      const callCost = usage?.cost?.currency === "CNY" ? usage.cost.amount :
        estimateAiCost(inputUsed, outputUsed, {
          ...budgetPrice, cachedInputPerMillion: budgetPrice.cachedInputPerMillion ?? budgetPrice.inputPerMillion,
        }, usage)
      spent.cny += callCost ?? 0
      run.usage.estimatedCostCny = callCost === null || run.usage.estimatedCostCny === null ? null
        : Math.round(((run.usage.estimatedCostCny ?? 0) + callCost) * 1e8) / 1e8
      metrics.requests++
      metrics.peakInput = Math.max(metrics.peakInput, inputUsed)
      if (usage?.cost && (!run.usage.reportedCost || run.usage.reportedCost.currency === usage.cost.currency)) {
        pricedCalls++
        run.usage.reportedCost = {
          ...usage.cost,
          source: run.usage.reportedCost?.source ?? usage.cost.source,
          amount: Math.round(((run.usage.reportedCost?.amount ?? 0) + usage.cost.amount) * 1e8) / 1e8,
          complete: false,
        }
      }
      if (run.usage.reportedCost) run.usage.reportedCost.complete = pricedCalls === metrics.requests
      run.usage.estimatedTokens = Boolean(run.usage.estimatedTokens || !usage)
      run.usage.promptTokens += inputUsed
      run.usage.completionTokens += usage?.completionTokens ?? outputTokens
      if (usage?.cachedInputTokens !== undefined) {
        run.usage.cachedInputTokens = (run.usage.cachedInputTokens ?? 0) + usage.cachedInputTokens
        run.usage.cacheReportedInputTokens = (run.usage.cacheReportedInputTokens ?? 0) + usage.promptTokens
      }
      checkpoint()
    }
  }
}

export class TaskBudgetError extends Error {}

export type Complete = ReturnType<typeof createCompletion>
