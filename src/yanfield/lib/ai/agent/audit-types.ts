import type { Passage } from "@/lib/editor/passage"

export const topics = ["character", "knowledge", "time", "place", "object", "world", "thread"] as const
export type Topic = typeof topics[number]
export const topicLabels: Record<Topic, string> = {
  character: "人物状态", knowledge: "知情范围", time: "时间线", place: "空间位置",
  object: "物品去向", world: "世界观规则", thread: "伏笔回收",
}

export interface AuditRequest {
  from: number
  to: number
  firstId: string
  lastId: string
  topics: Topic[]
}
export const decisions = ["open", "intentional", "ignored", "resolved"] as const
export type Decision = typeof decisions[number]
export interface Finding {
  id: string
  category: Topic
  severity: "conflict" | "possible" | "advice"
  reason: string
  suggestion: string
  evidence: Passage[]
  decision: Decision
}

export interface AuditReport {
  findings: Finding[]
  through: number
  memory: string
  unverified: number
  omitted?: number
}

export const auditBatchSize = 8
