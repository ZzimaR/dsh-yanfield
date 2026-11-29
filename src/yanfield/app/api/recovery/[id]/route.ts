import { ApiError, handle, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import { cleanupRecovery, getRecoveryEntry } from "@/lib/backup/recovery-service";
import { tryAcquireWorkspaceMutationLock } from "@/lib/workspace/mutation-lock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  return ok(await getRecoveryEntry(params.id));
});

export const DELETE = handle<{ id: string }>(async (request, { params }) => {
  const lock = tryAcquireWorkspaceMutationLock(`recovery-cleanup:${params.id}`);
  if (!lock) {
    throw new ApiError("工作区正在恢复或回滚，请稍后再试", 409, {
      code: "WORKSPACE_BUSY",
      errors: [{ code: "WORKSPACE_MUTATION_IN_PROGRESS", path: "runtime.workspaceLock", message: "workspace mutation is in progress" }],
    });
  }
  try {
    const body = await readBody(request);
    return ok(await cleanupRecovery(params.id, body.abandon === true));
  } finally {
    lock.release();
  }
});
