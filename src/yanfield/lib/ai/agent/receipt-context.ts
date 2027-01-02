import type { AiMessage } from "@/lib/ai/provider"
import type { AgentChange } from "./types"

// Keep every quote on the candidate. The model only sees field/source pairs.
export function receiptEvidence(evidence: AgentChange["evidence"]) {
  const seen = new Set<string>()
  return evidence?.flatMap(({ field, sourceId }) => {
    const key = JSON.stringify([field, sourceId])
    if (seen.has(key)) return []
    seen.add(key)
    return [{ field, sourceId }]
  })
}

export function createReceiptContext() {
  const originals = new WeakMap<AiMessage, string>()
  return {
    remember(message: AiMessage) {
      // Leave short status results and empty searches self-contained.
      if (message.content.length >= 128) originals.set(message, message.content)
    },
    compact(messages: AiMessage[]) {
      // Some providers reuse call IDs in later rounds. Never point to an
      // ambiguous call, even if the other occurrence is a write or an error.
      const ids = new Set<string>()
      const ambiguous = new Set<string>()
      for (const { role, toolCallId } of messages) {
        if (role !== "tool" || !toolCallId) continue
        if (ids.has(toolCallId)) ambiguous.add(toolCallId)
        ids.add(toolCallId)
      }
      // Rebuild from the retained exchanges after each trim. A reference
      // always points directly to a full receipt, never to another reference.
      const seen = new Map<string, string>()
      for (const message of messages) {
        const original = originals.get(message)
        if (!original || !message.toolCallId) continue
        const first = seen.get(original)
        if (!first && !ambiguous.has(message.toolCallId)) seen.set(original, message.toolCallId)
        const marker = first && JSON.stringify({ sameResultAs: first })
        message.content = marker && marker.length + 32 < original.length ? marker : original
      }
    },
  }
}
