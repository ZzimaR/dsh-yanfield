import { readBody } from "@/app/api/_lib/http";
import { hasActiveAiStreams } from "@/app/api/ai/sse";
import { ApiError, handle, notFound, ok } from "@/lib/api-utils";
import { assertSafeId } from "@/lib/memory/fs-safe";
import { rebuildBookMemoryFromDisk } from "@/lib/memory/ledger";
import { getNovel } from "@/lib/repo/manuscript";
import { tryAcquireWorkspaceMutationLock } from "@/lib/workspace/mutation-lock";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (request) => {
  const body = await readBody(request);
  const rawNovelId = typeof body.novelId === "string" ? body.novelId.trim() : "";
  if (!rawNovelId) {
    throw new ApiError("请提供有效作品 ID", 400);
  }

  let novelId: string;
  try {
    novelId = assertSafeId(rawNovelId, "novelId");
  } catch {
    throw new ApiError("作品 ID 包含非法字符", 400);
  }

  if (!getNovel(novelId)) {
    return notFound("作品不存在");
  }

  const lock = tryAcquireWorkspaceMutationLock(`memory-rebuild:${novelId}`);
  if (!lock) {
    throw new ApiError("工作区正在执行恢复或重建，请稍后再试", 409, {
      code: "WORKSPACE_BUSY",
      errors: [{ code: "WORKSPACE_MUTATION_IN_PROGRESS", path: "runtime.workspaceLock", message: "workspace mutation is in progress" }],
    });
  }

  try {
    if (hasActiveAiStreams()) {
      throw new ApiError("AI 正在生成，请等待结束或停止任务后再重建记忆索引", 409, {
        code: "WORKSPACE_BUSY",
        errors: [{ code: "WORKSPACE_BUSY_AI_STREAM", path: "runtime.aiStream", message: "cannot rebuild memory while AI stream is active" }],
      });
    }
    const syncToMainDb = body.syncToMainDb === false ? false : true;
    const report = rebuildBookMemoryFromDisk(novelId, { syncToMainDb });
    return ok(report);
  } finally {
    lock.release();
  }
});
