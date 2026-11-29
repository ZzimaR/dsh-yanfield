import { ApiError, handle, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { hasActiveAiStreams } from "@/app/api/ai/sse";
import { rollbackRecovery } from "@/lib/backup/recovery-rollback";
import { tryAcquireWorkspaceMutationLock } from "@/lib/workspace/mutation-lock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle<{ id: string }>(async (request, { params }) => {
  const lock = tryAcquireWorkspaceMutationLock(`recovery-rollback:${params.id}`);
  if (!lock) {
    throw new ApiError("工作区正在恢复或回滚，请稍后再试", 409, {
      code: "WORKSPACE_BUSY",
      errors: [{ code: "WORKSPACE_MUTATION_IN_PROGRESS", path: "runtime.workspaceLock", message: "workspace mutation is in progress" }],
    });
  }
  try {
    if (hasActiveAiStreams()) {
      throw new ApiError("AI 正在运行，请等待结束或停止任务后再回滚", 409, {
        code: "WORKSPACE_BUSY",
        errors: [{ code: "WORKSPACE_BUSY_AI_STREAM", path: "runtime.aiStream", message: "cannot roll back while an AI stream is active" }],
      });
    }
    const body = await readBody(request);
    if (body.confirm !== true) {
      throw new ApiError("回滚会替换当前书库与资产，请明确确认", 409, {
        code: "RECOVERY_STATE_CONFLICT",
        errors: [{ code: "RECOVERY_CONFIRM_REQUIRED", path: `recovery.${params.id}.status`, message: "explicit rollback confirmation is required" }],
      });
    }
    return ok(await rollbackRecovery(params.id));
  } finally {
    lock.release();
  }
});
