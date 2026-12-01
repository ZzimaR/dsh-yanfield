import { getDb } from "@/lib/db";
import type { AgentRun } from "@/lib/ai/agent/types";

const ERROR_CODE = "PROCESS_RESTART_INTERRUPTED";
const RUN_MESSAGE = "应用重启，本次生成已中断";
const CHAT_MESSAGE = "应用重启，本次生成已中断（PROCESS_RESTART_INTERRUPTED）";
const AUDIT_MESSAGE = "应用重启，本次体检已中断（PROCESS_RESTART_INTERRUPTED）";

function terminalStatus(status: unknown): boolean {
  return status === "ready" || status === "complete" || status === "aborted" || status === "error";
}

/**
 * Converge run-time rows left behind by a process crash to the table's existing
 * legal terminal states. Zero schema changes: agent_runs keeps status in JSON,
 * chat_messages and audit_reports use their existing status/error columns.
 */
export function reconcileInterruptedRuns(now = new Date().toISOString()): { runs: number; messages: number; reports: number } {
  const db = getDb();
  let runs = 0;
  let messages = 0;
  let reports = 0;
  db.exec("BEGIN IMMEDIATE");
  try {
    const candidateRuns = db.prepare(
      "SELECT id, data FROM agent_runs WHERE data LIKE '%\"status\":\"running\"%' OR data LIKE '%\"status\":\"streaming\"%'",
    ).all() as Array<{ id: string; data: string }>;
    const updateRun = db.prepare("UPDATE agent_runs SET data = ? WHERE id = ?");
    for (const row of candidateRuns) {
      let run: AgentRun;
      try {
        run = JSON.parse(row.data) as AgentRun;
      } catch {
        continue;
      }
      if (terminalStatus(run.status)) continue;
      run.status = "aborted";
      run.errorCode = ERROR_CODE;
      run.error ||= RUN_MESSAGE;
      run.reconciledAt = now;
      run.updatedAt = now;
      delete run.answering;
      for (const step of run.steps ?? []) {
        if (step.status === "running") {
          step.status = "error";
          step.detail ||= RUN_MESSAGE;
        }
      }
      updateRun.run(JSON.stringify(run), row.id);
      runs += 1;
    }

    const streamingMessages = db.prepare("SELECT id FROM chat_messages WHERE status = 'streaming'").all() as Array<{ id: string }>;
    const updateMessage = db.prepare(
      "UPDATE chat_messages SET status = 'aborted', error = CASE WHEN error = '' THEN ? ELSE error END WHERE id = ?",
    );
    for (const row of streamingMessages) {
      updateMessage.run(CHAT_MESSAGE, row.id);
      messages += 1;
    }

    const runningReports = db.prepare("SELECT id FROM audit_reports WHERE status = 'running'").all() as Array<{ id: string }>;
    const updateReport = db.prepare(
      "UPDATE audit_reports SET status = 'error', error = CASE WHEN error = '' THEN ? ELSE error END, updated_at = ? WHERE id = ?",
    );
    for (const row of runningReports) {
      updateReport.run(AUDIT_MESSAGE, now, row.id);
      reports += 1;
    }

    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
  return { runs, messages, reports };
}
