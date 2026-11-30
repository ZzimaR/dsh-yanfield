import { ApiError, handle, ok } from "@/lib/api-utils";
import { readOptionalBody } from "@/app/api/_lib/http";
import { hasActiveAiStreams } from "@/app/api/ai/sse";
import { pruneRecoveryEntries } from "@/lib/backup/recovery-service";
import { tryAcquireWorkspaceMutationLock } from "@/lib/workspace/mutation-lock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (request) => {
  const lock = tryAcquireWorkspaceMutationLock("recovery-prune");
  if (!lock) {
    throw new ApiError("工作区正在恢复或回滚，请稍后再试", 409, {
      code: "WORKSPACE_BUSY",
      errors: [{ code: "WORKSPACE_MUTATION_IN_PROGRESS", path: "runtime.workspaceLock", message: "workspace mutation is in progress" }],
    });
  }
  try {
    if (hasActiveAiStreams()) {
      throw new ApiError("AI 正在运行，请等待结束或停止任务后再清理恢复日志", 409, {
        code: "WORKSPACE_BUSY",
        errors: [{ code: "WORKSPACE_BUSY_AI_STREAM", path: "runtime.aiStream", message: "cannot prune recovery journals while an AI stream is active" }],
      });
    }
    const body = await readOptionalBody(request);
    const keep = typeof body.keep === "number" ? body.keep : undefined;
    const olderThanDays = typeof body.olderThanDays === "number" ? body.olderThanDays : undefined;
    return ok(await pruneRecoveryEntries({ keep, olderThanDays }));
  } finally {
    lock.release();
  }
});
