import { historyLimitsFor, trimChatHistory } from "@/lib/ai/history"
import { estimateTokens } from "@/lib/ui/cn"
import { displayAgentReply } from "./reply"
import type { AgentRequest } from "./types"

// Older author excerpts preserve intent without promoting an assistant's
// paraphrase to a fact or spending another model call on summarization.
export function conversationContext(messages: NonNullable<AgentRequest["history"]>, available: number) {
  const limits = historyLimitsFor(Number.isFinite(available) ? available : 0)
  const recent = messages.slice(-10).map(({ role, content }) => ({
    role, content: role === "assistant" ? displayAgentReply(content) : content,
  }))
  const history = available > 0 ? trimChatHistory(recent, {
    maxChars: Math.min(limits.maxChars, Math.floor(available)),
  }).kept : []
  const earlier = messages.slice(0, messages.length - history.length)
  const excerpts = earlier.filter(message => message.role === "user").slice(-6).map(({ content }) =>
    content.length <= 240 ? content : content.slice(0, 140) + " … " + content.slice(-96))
  const payload = () => ({ history, earlierAuthorExcerpts: excerpts.length ? excerpts : undefined })
  const tokens = () => estimateTokens(JSON.stringify(payload()))
  while (excerpts.length && tokens() > available) excerpts.shift()
  while (history.length && tokens() > available) history.shift()
  return { payload: payload(), tokens: history.length || excerpts.length ? tokens() : 0, compacted: messages.length - history.length }
}
