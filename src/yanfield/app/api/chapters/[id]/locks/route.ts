import { bad, handle, notFound, ok } from "@/lib/api-utils";
import * as core from "@/lib/repo";
import { createChapterLock, deleteStaleChapterLocks, getChapterLockView, listChapterLockViews } from "@/lib/locks/repo";
import { resolveLockStatus } from "@/lib/locks/guard";
import { readBody, requireString } from "@/app/api/_lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const chapter = core.getChapter(params.id);
  if (!chapter) return notFound("章节不存在");
  const items = listChapterLockViews(params.id)
    .map((lock) => ({ ...lock, status: resolveLockStatus(lock, chapter.content) }));
  return ok({ items });
});

export const POST = handle<{ id: string }>(async (request, { params }) => {
  const chapter = core.getChapter(params.id);
  if (!chapter) return notFound("章节不存在");
  const body = await readBody(request);
  const quote = requireString(body, "quote", "锁定句");
  const prefix = typeof body.prefix === "string" ? body.prefix : undefined;
  const suffix = typeof body.suffix === "string" ? body.suffix : undefined;
  if ((prefix && prefix.length > 40) || (suffix && suffix.length > 40)) return bad("前后文锚点不能超过 40 字");
  const lock = createChapterLock({ novelId: chapter.novelId, chapterId: chapter.id, quote, prefix, suffix });
  return ok(getChapterLockView(lock.id), { status: 201 });
});

export const DELETE = handle<{ id: string }>(async (request, { params }) => {
  const chapter = core.getChapter(params.id);
  if (!chapter) return notFound("章节不存在");
  if (new URL(request.url).searchParams.get("status") !== "stale") {
    return bad("仅支持清理已漂移的锁", 400);
  }
  return ok({ deleted: deleteStaleChapterLocks(params.id) });
});
