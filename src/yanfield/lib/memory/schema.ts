/**
 * 记忆引擎状态 Diff 与认知边提议的严格 Zod Schema 校验
 */
import { z } from "zod";
import type {
  MemoryEntityOp,
  MemoryHookPriority,
  MemoryHookState,
  MemoryKnowledgeConfidence,
  MemoryKnowledgeSourceType,
} from "@/lib/types";

export const entityOpSchema = z.object({
  op: z.enum(["set", "merge", "append", "remove", "delete"]),
  entity_id: z.string().trim().min(1),
  field: z.string().trim().min(1),
  old: z.unknown().optional(),
  new: z.unknown().optional(),
  value: z.unknown().optional(),
  evidence: z.string().max(400).optional(),
}).strict();

export const diffEntityRefInputSchema = z.object({
  entity_id: z.string().trim().min(1),
  access_type: z.enum(["read", "write", "mentioned"]),
}).strict();

export const proposedKnowledgeEdgeSchema = z.object({
  id: z.string().trim().min(1).optional(),
  character_id: z.string().trim().min(1),
  fact_id: z.string().trim().min(1).optional(),
  fact_code: z.string().trim().min(1).max(64).optional(),
  fact_summary: z.string().trim().min(1).max(160).optional(),
  is_secret: z.boolean().optional().default(true),
  source_type: z.enum(["initial", "witnessed", "heard", "deduced", "document"]),
  confidence: z.enum(["certain", "suspected", "misinformed"]).default("certain"),
  source_entity_id: z.string().trim().min(1).nullable().optional(),
  evidence_excerpt: z.string().max(400).nullable().optional(),
}).strict().refine(
  (item) => Boolean(item.fact_id || item.fact_summary),
  { message: "Each proposed knowledge edge must specify fact_id or fact_summary" },
);

export const proposedHookOpSchema = z.object({
  op: z.enum(["plant", "trigger", "close", "abandon"]),
  hook_id: z.string().trim().min(1).optional(),
  title: z.string().trim().min(1).max(120).optional(),
  description: z.string().trim().min(1).max(500).optional(),
  target_arc: z.string().trim().max(120).nullable().optional(),
  expected_payoff_seq: z.number().int().min(1).nullable().optional(),
  priority: z.enum(["low", "normal", "high"]).optional(),
  entity_ids: z.array(z.string().trim().min(1)).optional().default([]),
}).strict().refine(
  (item) => (item.op === "plant" ? Boolean(item.title && item.description) : Boolean(item.hook_id)),
  { message: "Hook plant requires title/description; trigger/close/abandon requires hook_id" },
);

export const chapterDiffProposalSchema = z.object({
  time_cursor_delta: z.string().trim().max(120).nullable().optional(),
  entity_ops: z.array(entityOpSchema).default([]),
  entity_refs: z.array(diffEntityRefInputSchema).optional().default([]),
  knowledge_edges: z.array(proposedKnowledgeEdgeSchema).optional().default([]),
  hooks: z.array(proposedHookOpSchema).optional().default([]),
  chapter_summary_200: z.string().trim().max(400).optional().default(""),
}).strict();

export type ChapterDiffProposal = z.infer<typeof chapterDiffProposalSchema>;
export type ProposedKnowledgeEdgeInput = {
  id?: string;
  character_id: string;
  fact_id?: string;
  fact_code?: string;
  fact_summary?: string;
  is_secret?: boolean;
  source_type: MemoryKnowledgeSourceType;
  confidence?: MemoryKnowledgeConfidence;
  source_entity_id?: string | null;
  evidence_excerpt?: string | null;
};

export type ProposedHookOpInput = {
  op: "plant" | "trigger" | "close" | "abandon";
  hook_id?: string;
  title?: string;
  description?: string;
  target_arc?: string | null;
  expected_payoff_seq?: number | null;
  priority?: MemoryHookPriority;
  entity_ids?: string[];
};

export function hookStateForOp(op: ProposedHookOpInput["op"]): MemoryHookState {
  switch (op) {
    case "plant": return "open";
    case "trigger": return "triggered";
    case "close": return "closed";
    case "abandon": return "abandoned";
  }
}

export function parseChapterDiffProposal(input: unknown): ChapterDiffProposal {
  const parsed = chapterDiffProposalSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const loc = issue?.path?.length ? issue.path.join(".") : "root";
    throw new Error(`Invalid chapter diff proposal at ${loc}: ${issue?.message ?? "validation failed"}`);
  }
  return parsed.data;
}

export function parseEntityOpsJson(raw: string): MemoryEntityOp[] {
  const json = JSON.parse(raw) as unknown;
  const parsed = z.array(entityOpSchema).safeParse(json);
  if (!parsed.success) {
    throw new Error(`Corrupt entity_ops_json: ${parsed.error.issues[0]?.message ?? "invalid array"}`);
  }
  return parsed.data;
}
