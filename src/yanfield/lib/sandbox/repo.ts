import { all, get, nowIso, parseJson, run, toJson, tx, type Row } from "@/lib/db";
import { uid } from "@/lib/ui/cn";
import type { SandboxBranch, StorySandbox } from "@/lib/types";

const s = (value: unknown, fallback = ""): string => typeof value === "string" ? value : value == null ? fallback : String(value);
function patchRow(table: string, id: string, columns: Record<string, string>, data: Record<string, unknown>, jsonKeys: string[] = []): void {
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [key, column] of Object.entries(columns)) {
    let value = data[key];
    if (value === undefined) continue;
    if (jsonKeys.includes(key) && value !== null && typeof value !== "string") value = toJson(value);
    sets.push(`"${column}" = ?`);
    values.push(value);
  }
  if (!sets.length) return;
  sets.push("updated_at = ?");
  values.push(nowIso(), id);
  run(`UPDATE ${table} SET ${sets.join(",")} WHERE id = ?`, values);
}
function sandboxFromRow(row: Row): StorySandbox {
  return { id: s(row.id), novelId: s(row.novel_id), chapterId: row.chapter_id ? s(row.chapter_id) : null, title: s(row.title), prompt: s(row.prompt), status: s(row.status, "draft") as StorySandbox["status"], error: s(row.error), inputFingerprint: s(row.input_fingerprint), contextSnapshot: s(row.context_snapshot), createdAt: s(row.created_at), updatedAt: s(row.updated_at) };
}
function branchFromRow(row: Row): SandboxBranch {
  return { id: s(row.id), novelId: s(row.novel_id), sandboxId: s(row.sandbox_id), parentId: row.parent_id ? s(row.parent_id) : null, label: s(row.label), premise: s(row.premise), consequences: parseJson<string[]>(row.consequences, []), recommendation: s(row.recommendation), status: s(row.status, "active") as SandboxBranch["status"], source: s(row.source, "model") as SandboxBranch["source"], inputFingerprint: s(row.input_fingerprint), createdAt: s(row.created_at), updatedAt: s(row.updated_at) };
}
const SANDBOX_COLS = { chapterId: "chapter_id", title: "title", prompt: "prompt", status: "status", error: "error", inputFingerprint: "input_fingerprint", contextSnapshot: "context_snapshot" };
const BRANCH_COLS = { parentId: "parent_id", label: "label", premise: "premise", consequences: "consequences", recommendation: "recommendation", status: "status", source: "source" };

export function recoverInterruptedSandboxes(): void {
  run("UPDATE story_sandboxes SET status = 'aborted', error = '生成中断' WHERE status = 'running'");
}

export function listSandboxes(novelId: string): StorySandbox[] {
  return all<Row>("SELECT * FROM story_sandboxes WHERE novel_id = ? ORDER BY updated_at DESC", [novelId]).map(sandboxFromRow);
}
export function getSandbox(id: string): StorySandbox | undefined {
  const row = get<Row>("SELECT * FROM story_sandboxes WHERE id = ?", [id]);
  return row ? sandboxFromRow(row) : undefined;
}
export function createSandbox(input: Omit<StorySandbox, "id" | "createdAt" | "updatedAt"> & { id?: string }): StorySandbox {
  const now = nowIso();
  const row: StorySandbox = { id: input.id ?? uid("sandbox"), ...input, createdAt: now, updatedAt: now };
  run("INSERT INTO story_sandboxes (id,novel_id,chapter_id,title,prompt,status,error,input_fingerprint,context_snapshot,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)", [row.id, row.novelId, row.chapterId, row.title, row.prompt, row.status, row.error, row.inputFingerprint, row.contextSnapshot, now, now]);
  return row;
}
export function updateSandbox(id: string, input: Partial<Pick<StorySandbox, "chapterId" | "title" | "prompt" | "status" | "error" | "inputFingerprint" | "contextSnapshot">>): StorySandbox {
  patchRow("story_sandboxes", id, SANDBOX_COLS, input as Record<string, unknown>);
  return getSandbox(id)!;
}
export function deleteSandbox(id: string): void { run("DELETE FROM story_sandboxes WHERE id = ?", [id]); }

export function listBranches(sandboxId: string): SandboxBranch[] {
  return all<Row>("SELECT * FROM sandbox_branches WHERE sandbox_id = ? ORDER BY created_at,rowid", [sandboxId]).map(branchFromRow);
}
export function getBranch(id: string): SandboxBranch | undefined {
  const row = get<Row>("SELECT * FROM sandbox_branches WHERE id = ?", [id]);
  return row ? branchFromRow(row) : undefined;
}
export function createBranch(input: Omit<SandboxBranch, "id" | "createdAt" | "updatedAt"> & { id?: string }): SandboxBranch {
  const now = nowIso();
  const row: SandboxBranch = { id: input.id ?? uid("branch"), ...input, createdAt: now, updatedAt: now };
  run("INSERT INTO sandbox_branches (id,novel_id,sandbox_id,parent_id,label,premise,consequences,recommendation,status,source,input_fingerprint,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)", [row.id, row.novelId, row.sandboxId, row.parentId, row.label, row.premise, toJson(row.consequences), row.recommendation, row.status, row.source, row.inputFingerprint, now, now]);
  return row;
}
export function updateBranch(id: string, input: Partial<Pick<SandboxBranch, "parentId" | "label" | "premise" | "consequences" | "recommendation" | "status" | "source">>): SandboxBranch {
  patchRow("sandbox_branches", id, BRANCH_COLS, input as Record<string, unknown>, ["consequences"]);
  return getBranch(id)!;
}
export function deleteBranch(id: string): void { run("DELETE FROM sandbox_branches WHERE id = ?", [id]); }
export function selectBranch(id: string): SandboxBranch {
  const branch = getBranch(id);
  if (!branch) throw new Error("分支不存在");
  tx(() => {
    run("UPDATE sandbox_branches SET status = 'active', updated_at = ? WHERE sandbox_id = ? AND status = 'selected'", [nowIso(), branch.sandboxId]);
    run("UPDATE sandbox_branches SET status = 'selected', updated_at = ? WHERE id = ?", [nowIso(), id]);
  });
  return getBranch(id)!;
}
