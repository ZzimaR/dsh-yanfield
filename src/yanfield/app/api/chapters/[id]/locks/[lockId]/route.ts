import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { deleteChapterLock, getChapterLock, getChapterLockView, rebindChapterLock } from "@/lib/locks/repo";
import { readBody } from "@/app/api/_lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const PATCH = handle<{ id: string; lockId: string }>(async (request, { params }) => {
  const lock = getChapterLock(params.lockId);
  if (!lock || lock.chapterId !== params.id) return notFound("锁定金句不存在");
  const body = await readBody(request);
  const quote = typeof body.quote === "string" ? body.quote : undefined;
  const prefix = typeof body.prefix === "string" ? body.prefix : undefined;
  const suffix = typeof body.suffix === "string" ? body.suffix : undefined;
  if ((prefix && prefix.length > 40) || (suffix && suffix.length > 40)) return bad("前后文锚点不能超过 40 字");
  rebindChapterLock(params.lockId, { quote, prefix, suffix });
  return ok(getChapterLockView(params.lockId));
});

export const DELETE = handle<{ id: string; lockId: string }>(async (_request, { params }) => {
  const lock = getChapterLock(params.lockId);
  if (!lock || lock.chapterId !== params.id) return notFound("锁定金句不存在");
  deleteChapterLock(params.lockId);
  return ok({ ok: true });
});
