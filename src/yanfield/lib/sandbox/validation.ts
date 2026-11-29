import * as repo from "./repo";

export function branchWouldCreateCycle(parentId: string | null, branchId: string, sandboxId: string): boolean {
  const seen = new Set<string>();
  let current = parentId;
  while (current) {
    if (current === branchId || seen.has(current)) return true;
    const branch = repo.getBranch(current);
    if (!branch || branch.sandboxId !== sandboxId) return true;
    seen.add(current);
    current = branch.parentId;
  }
  return false;
}
