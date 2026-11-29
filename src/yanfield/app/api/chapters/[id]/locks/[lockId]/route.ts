import { handle, notFound, ok } from "@/lib/api-utils";
import { deleteChapterLock, getChapterLock } from "@/lib/locks/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const DELETE = handle<{ id: string; lockId: string }>(async (_request, { params }) => {
  const lock = getChapterLock(params.lockId);
  if (!lock || lock.chapterId !== params.id) return notFound("锁定金句不存在");
  deleteChapterLock(params.lockId);
  return ok({ ok: true });
});
