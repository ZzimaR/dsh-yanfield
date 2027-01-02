import { listMessagesPage } from "@/lib/repo"
import type { AiMessage } from "@/lib/ai/provider"
import type { AiStreamEvent } from "@/lib/types"
import { type Complete, messageTokens, TaskBudgetError } from "./complete"
import { streamThoughts } from "./thoughts"
import { getRun } from "./store"
import type { AgentRun } from "./types"

export async function* quickChat(run: AgentRun, complete: Complete, budget: number): AsyncGenerator<AiStreamEvent> {
  const locale = run.requestContext?.locale
  const system: AiMessage = {
    role: "system",
    content: locale === "en"
      ? "Answer directly in chat. You only have the messages shown. You cannot read or edit the book, access notes, use tools, or save preferences. Never claim to have done so."
      : "直接回复。你只能看到这几条对话，不能读取或修改作品、查阅资料、调用工具或记住偏好，不得声称已执行这些操作。",
  }
  const input: AiMessage = { role: "user", content: run.request }
  const room = (budget || Infinity) - messageTokens(system, locale) - messageTokens(input, locale)
  if (room < 0) throw new TaskBudgetError("任务材料超过上下文预算，请提高预算或缩小任务范围")

  // Use the assistant message as a stable cursor even when regenerating an older turn.
  // Stop at the first incomplete or non-chat exchange. Never trust client-supplied history.
  const previous = run.sessionId && run.messageId ? listMessagesPage(run.sessionId, run.messageId, 7)?.items : undefined
  const history: AiMessage[] = []
  let tokens = 0
  if (previous && previous.at(-1)?.role === "user" && previous.at(-1)?.content === run.request) {
    for (let i = previous.length - 2; i > 0; i -= 2) {
      const user = previous[i - 1]
      const assistant = previous[i]
      const action = assistant.actions.find(item => item?.type === "agent-run")
      const payload = action?.payload as { requestContext?: { taskMode?: string } } | undefined
      if (user.role !== "user" || user.status !== "complete" || user.actions.length ||
          assistant.role !== "assistant" || assistant.status !== "complete" || payload?.requestContext?.taskMode !== "quick" || !action?.id) break
      // Deleting individual messages can place a collaborative request next to a quick answer.
      // Verify the pair against the original run instead of trusting adjacency or action metadata.
      let source: AgentRun
      try { source = getRun(action.id) } catch { break }
      if (source.requestContext?.taskMode !== "quick" || source.status !== "complete" || source.novelId !== run.novelId ||
          source.sessionId !== run.sessionId || source.messageId !== assistant.id ||
          source.request !== user.content || source.summary !== assistant.content) break
      const question: AiMessage = { role: "user", content: user.content }
      const answer: AiMessage = { role: "assistant", content: assistant.content }
      const cost = messageTokens(question, locale) + messageTokens(answer, locale)
      if (tokens + cost > Math.min(2048, room)) break
      history.unshift(question, answer)
      tokens += cost
    }
  }
  if (run.metrics) run.metrics.historyTokens = tokens
  run.summary = ""
  run.answering = true
  for await (const chunk of streamThoughts(run, complete([system, ...history, input], { shortWrite: true }))) {
    if (chunk.type === "agent-thinking") yield chunk
    if (chunk.type === "delta") {
      run.summary += chunk.text
      yield { type: "delta", text: chunk.text }
    }
    if (chunk.type === "tool-calls") throw new Error("轻量聊天不支持工具调用")
  }
  if (!run.summary.trim()) throw new Error("模型未返回内容")
}
