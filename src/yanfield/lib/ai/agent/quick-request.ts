import type { AgentRequest } from "./types"

// Apply the same allowlist before sending and after restoring any retry.
export function quickRequest({ novelId, sessionId, message, retryRunId, context, locale }: AgentRequest): AgentRequest {
  return {
    novelId, sessionId, message, retryRunId, locale, taskMode: "quick",
    context: {
      ...(context?.maxTokens !== undefined && { maxTokens: context.maxTokens }),
      ...(context?.contextBudget !== undefined && { contextBudget: context.contextBudget }),
      customInstruction: "", includeSelection: false, outlineOnly: false,
    },
  }
}
