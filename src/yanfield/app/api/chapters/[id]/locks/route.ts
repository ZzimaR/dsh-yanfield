import { handle, notFound, ok } from "@/lib/api-utils";
import * as core from "@/lib/repo";
import { createChapterLock, listChapterLocks } from "@/lib/locks/repo";
import { resolveLockStatus } from "@/lib/locks/guard";
import { readBody, requireString } from "@/app/api/_lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const chapter = core.getChapter(params.id);
  if (!chapter) return notFound("章节不存在");
  const items = listChapterLocks(params.id)
    .map((lock) => ({ ...lock, status: resolveLockStatus(lock, chapter.content) }));
  return ok({ items });
});

export const POST = handle<{ id: string }>(async (request, { params }) => {
  const chapter = core.getChapter(params.id);
  if (!chapter) return notFound("章节不存在");
  const body = await readBody(request);
  const quote = requireString(body, "quote", "锁定句");
  return ok(createChapterLock({ novelId: chapter.novelId, chapterId: chapter.id, quote }), { status: 201 });
});
