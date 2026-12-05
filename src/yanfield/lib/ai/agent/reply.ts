import type { AgentReference, AgentRun } from "./types"

const identifier = /`?\b(?:ch|change|char|world|loc|fore|bp|arch|outline|vol|nov|agent|chat|msg|step|thought|progress|log|preset|prov)_[a-f0-9]{20}\b`?/gi
const identifierLink = new RegExp(`\\[([^\\]\\n]+)\\]\\(<?${identifier.source}>?\\)`, "gi")

type ReplyRun = Pick<AgentRun, "changes" | "references" | "steps"> & Partial<Pick<AgentRun, "novelId" | "novelTitle">>

export function agentReplySources(text: string, run: ReplyRun): AgentReference[] {
  const sources = new Map<string, AgentReference>()
  for (const { kind, id, title } of [...run.steps.flatMap(step => step.targets ?? []), ...run.references]) {
    if (title && title !== id && !sources.has(id)) sources.set(id, { kind, id, title })
  }
  const proposed = new Set(run.changes.flatMap(change => [change.id, change.targetId, change.appliedId]))
  return [...new Set([...text.matchAll(identifier)].map(([match]) => match.replaceAll("`", "")))]
    .flatMap(id => {
      const source = sources.get(id)
      return source && !proposed.has(id) ? [source] : []
    })
}

export function formatAgentReply(text: string, run?: ReplyRun): string {
  const titles = new Map<string, string>()
  if (run?.novelId && run.novelTitle) titles.set(run.novelId, run.novelTitle)
  for (const step of run?.steps ?? []) {
    for (const target of step.targets ?? []) if (target.title) titles.set(target.id, target.title)
  }
  for (const source of run?.references ?? []) if (source.title) titles.set(source.id, source.title)
  for (const change of run?.changes ?? []) {
    titles.set(change.id, change.title)
    if (change.targetId) titles.set(change.targetId, change.title)
    if (change.appliedId) titles.set(change.appliedId, change.title)
  }
  return displayAgentReply(text).replace(identifierLink, "$1").replace(identifier, match => {
    const id = match.replaceAll("`", "")
    const title = titles.get(id)
    return title && title !== id ? title : ""
  })
    .replace(/[（(]\s*[）)]/g, "")
}

/** Recover replies saved by older builds when a terminal tool call leaked into the summary. */
export function displayAgentReply(text: string): string {
  const parts = text.trimStart().split(/\r?\n\r?\n/)
  const first = parts[0]
  if (!first.startsWith("{")) return text
  try {
    const value = JSON.parse(first)
    const reply = terminalReply(value)
    return reply === undefined ? text : [reply, ...parts.slice(1)].join("\n\n")
  } catch {
    return text
  }
}

export function terminalReply(value: unknown): string | undefined {
  if (!value || typeof value !== "object" || !("calls" in value) || !Array.isArray(value.calls) || value.calls.length !== 1) return
  const [call] = value.calls
  if (call?.name === "respond" && typeof call.args?.message === "string" && call.args.message.trim()) {
    return call.args.message.trim()
  }
}
