import { isOutputLimitError, streamCompletion, type AiMessage, type ProviderChunk } from "@/lib/ai/provider"
import { resolveTarget } from "@/lib/ai/engine"
import { thinkingProfile } from "@/lib/ai/thinking"
import { withLanguageDirective } from "@/lib/ai/prompts"
import { estimateTokens } from "@/lib/ui/cn"
import type { ContextConfig } from "@/lib/types"
import type { AgentRequest, AgentRun } from "./types"
import { getEffectiveAiPricing, getSettings } from "@/lib/repo"
import { agentTools } from "./tools"

export function messageTokens(message: AiMessage): number {
  return estimateTokens(message.content + (message.reasoning_content ?? "")) + 4 +
    (message.toolCalls?.reduce((total, call) => total + estimateTokens(call.name + call.input) + 8, 0) ?? 0)
}
export function createCompletion(defaultTarget: ReturnType<typeof resolveTarget>, config: ContextConfig, request: AgentRequest,
  run: AgentRun, checkpoint: () => void, availableTools: typeof agentTools, toolTokens: number, signal?: AbortSignal, maxRequests = Infinity) {
  const settings = getSettings()
  let writer: ReturnType<typeof resolveTarget> | undefined
  const defaultPrice = getEffectiveAiPricing(settings)
  const metrics = run.metrics = {
    requests: 0, peakInput: 0, toolCalls: 0, repeatedReads: 0,
    historyTokens: 0, compactedMessages: 0, toolSchemaTokens: toolTokens,
  }
  const spent = run.spending ??= { tokens: 0, cny: 0, calls: 0 }
  let pricedCalls = 0
  const locale = request.locale ?? "zh"
  return async function* complete(messages: AiMessage[], options: {
    prose?: boolean; tools?: boolean; structured?: boolean; shortWrite?: boolean; temperature?: number
  } = {}): AsyncGenerator<ProviderChunk> {
    if (metrics.requests >= maxRequests) throw new TaskBudgetError("本轮已达到处理步数上限。")
    const target = options.prose && settings.writerModel ? (writer ??= resolveTarget("prose")) : defaultTarget
    if (options.prose) run.writerModel = target.model
    const sameModel = target.model === defaultTarget.model && target.provider.id === defaultTarget.provider.id
    const price = sameModel ? defaultPrice : getEffectiveAiPricing({
      ...settings, models: { ...settings.models, chat: { providerId: target.provider.id, model: target.model } },
      aiPricing: { inputPerMillion: 0, outputPerMillion: 0, cachedInputPerMillion: 0 },
    })
    const thinking = thinkingProfile(target.provider, target.model)
    const deepThinking = thinking.adapter === "deepseek" && target.thinkingLevel !== "off"
    const input = messages.map(message => message.role === "system" ? {
      ...message, content: withLanguageDirective("", locale).trimStart() + "\n\n" + message.content,
    } : message)
    const thinkingLevel = options.shortWrite && thinking.options.some(option => option.value === "low")
      ? "low" : target.thinkingLevel
    const tools = options.tools ? availableTools : undefined
    let usage: Extract<ProviderChunk, { type: "usage" }> | undefined
    let outputTokens = 0
    const prompt = input.reduce((sum, message) => sum + messageTokens(message), 0) + (tools ? toolTokens : 0)
    let remaining = settings.agentTokenLimit ? settings.agentTokenLimit - spent.tokens - prompt : Infinity
    if (settings.agentCostLimit) {
      if (!(price.inputPerMillion > 0 && price.outputPerMillion > 0)) {
        throw new TaskBudgetError("无法估算当前模型费用，请设置单价或关闭费用限制。")
      }
      const balance = (settings.agentCostLimit - spent.cny) * 1e6 - prompt * price.inputPerMillion
      remaining = Math.min(remaining, Math.floor(balance / price.outputPerMillion))
    }
    if (remaining < 1) throw new TaskBudgetError("预算不足以继续调用模型，已保留本轮成果。")
    const requested = config.maxTokens || undefined
    const modelInfo = target.provider.models.find(item => item.id === target.model)
    if (target !== defaultTarget && modelInfo?.contextWindow) {
      remaining = Math.min(remaining, modelInfo.contextWindow - prompt)
      if (remaining < 1) throw new TaskBudgetError("写手模型上下文不足，请减少引用或更换模型")
    }
    const modelLimit = modelInfo?.maxOutputTokens
    if (target !== defaultTarget && modelLimit) remaining = Math.min(remaining, modelLimit)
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
      const cached = Math.min(inputUsed, usage?.cachedInputTokens ?? 0)
      spent.cny += usage?.cost?.currency === "CNY" ? usage.cost.amount :
        ((inputUsed - cached) * price.inputPerMillion + cached * (price.cachedInputPerMillion ?? price.inputPerMillion) +
          outputUsed * price.outputPerMillion) / 1e6
      metrics.requests++
      metrics.peakInput = Math.max(metrics.peakInput, inputUsed)
      if (usage?.cost && (!run.usage.reportedCost || run.usage.reportedCost.currency === usage.cost.currency)) {
        pricedCalls++
        run.usage.reportedCost = { ...usage.cost, amount: (run.usage.reportedCost?.amount ?? 0) + usage.cost.amount, complete: false }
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
