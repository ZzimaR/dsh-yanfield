import type { Translate } from "@/lib/i18n";
import type { SandboxBranch } from "@/lib/types";

export interface BranchTreeNode {
  branch: SandboxBranch;
  children: BranchTreeNode[];
}

/** Build a stable forest while tolerating orphaned parents and malformed cycles. */
export function buildBranchTree(branches: SandboxBranch[]): BranchTreeNode[] {
  const byId = new Map(branches.map((branch) => [branch.id, branch]));
  const children = new Map<string | null, SandboxBranch[]>();
  for (const branch of branches) {
    const parentId = branch.parentId && byId.has(branch.parentId) && branch.parentId !== branch.id
      ? branch.parentId
      : null;
    const siblings = children.get(parentId) ?? [];
    siblings.push(branch);
    children.set(parentId, siblings);
  }

  const visited = new Set<string>();
  const visit = (branch: SandboxBranch, path: Set<string>): BranchTreeNode => {
    visited.add(branch.id);
    if (path.has(branch.id)) return { branch, children: [] };
    const nextPath = new Set(path);
    nextPath.add(branch.id);
    return {
      branch,
      children: (children.get(branch.id) ?? [])
        .filter((child) => !visited.has(child.id))
        .map((child) => visit(child, nextPath)),
    };
  };

  const roots = (children.get(null) ?? [])
    .filter((branch) => !visited.has(branch.id))
    .map((branch) => visit(branch, new Set()));
  for (const branch of branches) {
    if (!visited.has(branch.id)) roots.push(visit(branch, new Set()));
  }
  return roots;
}

function capped(text: string, max: number, suffix: string): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(0, max - suffix.length))}${suffix}`;
}

/** UI labels are translated; branch content remains exactly what the author/model wrote. */
export function branchReference(branch: SandboxBranch, tr: Translate): string {
  const consequences = branch.consequences.length
    ? branch.consequences.map((item, index) => `${index + 1}. ${item}`).join("\n")
    : tr("暂无后果");
  const raw = [
    `${tr("分支名称")}：${branch.label}`,
    `${tr("分支前提")}：${branch.premise || tr("暂无分支前提")}`,
    `${tr("分支后果")}：\n${consequences}`,
    `${tr("分支推荐")}：${branch.recommendation || tr("暂无推荐")}`,
  ].join("\n\n");
  return capped(raw, 9000, tr("（分支材料已截断）"));
}

export function continueFromBranch(
  prompt: string,
  branch: SandboxBranch,
  tr: Translate,
): { prompt: string; parentId: string | null; truncated: boolean } {
  const instruction = tr("请从「{label}」这条分支继续推演，保持其前提与后果，并提出新的走向。", { label: branch.label });
  const combined = [prompt.trim(), instruction, branchReference(branch, tr)].filter(Boolean).join("\n\n");
  const suffix = tr("（提问已截断）");
  const next = capped(combined, 12000, suffix);
  return { prompt: next, parentId: branch.id, truncated: next.length < combined.length };
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && (error.name === "AbortError" || error.message.toLowerCase().includes("abort"));
}
