import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = process.cwd();
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p1-reconcile-"));
process.env.YANFIELD_DB_PATH = path.join(dir, "reconcile.db");
process.env.YANFIELD_IN_DSH = "0";
delete process.env.YANFIELD_SECRET_KEY;
const stamp = "2026-01-01T00:00:00.000Z";
let closeDatabase;

try {
  const outfile = path.join(dir, "reconcile.mjs");
  const nextStub = path.join(dir, "next-server.mjs");
  await writeFile(nextStub, "export const NextResponse = { json: (body, init) => ({ status: init?.status ?? 200, body }) };\n");
  await build({
    stdin: {
      contents: [
        'export { reconcileInterruptedRuns } from "@/lib/db/runtime-reconcile"',
        'export { getDb, closeDatabase } from "@/lib/db"',
      ].join("\n"),
      resolveDir: root,
      sourcefile: "reconcile-entry.ts",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    alias: { "@": path.join(root, "src/yanfield"), "next/server": nextStub },
    logLevel: "silent",
  });
  const { reconcileInterruptedRuns, getDb, closeDatabase: close } = await import(pathToFileURL(outfile).href);
  closeDatabase = close;
  const db = getDb();
  db.prepare("INSERT INTO novels (id,title,created_at,updated_at) VALUES (?,?,?,?)").run("novel_1", "Reconcile", stamp, stamp);
  db.prepare("INSERT INTO chat_sessions (id,novel_id,created_at,updated_at) VALUES (?,?,?,?)").run("session_1", "novel_1", stamp, stamp);
  db.prepare("INSERT INTO chat_messages (id,session_id,role,content,status,error,created_at) VALUES (?,?,?,?,?,?,?)")
    .run("message_1", "session_1", "assistant", "partial text", "streaming", "", stamp);
  const run = {
    id: "run_1", novelId: "novel_1", chapterId: null, request: "keep writing", status: "running",
    summary: "partial summary", error: "", steps: [{ id: "step_1", tool: "read", status: "running", detail: "" }],
    changes: [], references: [], usage: { promptTokens: 1, completionTokens: 1 }, model: "m", provider: "p",
    preview: "", createdAt: stamp, updatedAt: stamp,
  };
  db.prepare("INSERT INTO agent_runs (id,novel_id,data,created_at) VALUES (?,?,?,?)")
    .run(run.id, run.novelId, JSON.stringify(run), stamp);
  db.prepare("INSERT INTO audit_reports (id,novel_id,title,status,source,summary,findings,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)")
    .run("report_1", "novel_1", "Audit", "running", "rules", "partial", "[]", stamp, stamp);

  const first = reconcileInterruptedRuns("2026-02-02T00:00:00.000Z");
  assert.deepEqual(first, { runs: 1, messages: 1, reports: 1 });

  const storedRun = JSON.parse(db.prepare("SELECT data FROM agent_runs WHERE id='run_1'").get().data);
  assert.equal(storedRun.status, "aborted");
  assert.equal(storedRun.errorCode, "PROCESS_RESTART_INTERRUPTED");
  assert.equal(storedRun.reconciledAt, "2026-02-02T00:00:00.000Z");
  assert.equal(storedRun.updatedAt, "2026-02-02T00:00:00.000Z");
  assert.equal(storedRun.summary, "partial summary");
  assert.equal(storedRun.steps[0].status, "error");
  assert.equal(storedRun.answering, undefined);

  const message = db.prepare("SELECT content,status,error FROM chat_messages WHERE id='message_1'").get();
  assert.equal(message.status, "aborted");
  assert.equal(message.content, "partial text");
  assert.match(message.error, /PROCESS_RESTART_INTERRUPTED/);

  const report = db.prepare("SELECT status,error,updated_at FROM audit_reports WHERE id='report_1'").get();
  assert.equal(report.status, "error");
  assert.match(report.error, /PROCESS_RESTART_INTERRUPTED/);
  assert.equal(report.updated_at, "2026-02-02T00:00:00.000Z");

  assert.deepEqual(reconcileInterruptedRuns("2026-03-03T00:00:00.000Z"), { runs: 0, messages: 0, reports: 0 });
  assert.deepEqual(db.prepare("PRAGMA foreign_key_check").all(), []);

  closeDatabase();
  console.log("P1 runtime reconcile: ok");
} finally {
  closeDatabase?.();
  await rm(dir, { recursive: true, force: true });
}
