import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { tx } from "@/lib/db";
import { deleteChapterWithLinks } from "@/lib/db/chapter-deletion";
import * as repo from "@/lib/repo";
import type { Chapter } from "@/lib/types";
import { countWords } from "@/app/api/_lib/text";
import { CHAPTER_STATUSES, pickEnum, pickFields, readBody, readOptionalBody, type FieldSpec } from "@/app/api/_lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHAPTER_FIELDS: FieldSpec = {
  title: "str",
  content: "str",
  summary: "str",
  notes: "str",
  orderIndex: "num",
  wordCount: "num",
};

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const chapter = repo.getChapter(params.id);
  if (!chapter) return notFound("章节不存在");
  return ok(chapter);
});

export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const body = await readBody(request);
  const patch = pickFields<Chapter>(body, CHAPTER_FIELDS);
  const status = pickEnum(body, "status", CHAPTER_STATUSES, "章节状态");
  if (status) patch.status = status;
  if (typeof patch.title === "string") {
    patch.title = patch.title.trim();
    if (!patch.title) return bad("章节标题不能为空");
  }
  if (Object.keys(patch).length === 0) return bad("没有可更新的字段");
  if (typeof patch.content === "string") {
    // 正文变化时字数以服务端 countWords 为准，忽略客户端上报值
    patch.wordCount = countWords(patch.content);
  } else if (patch.wordCount !== undefined) {
    patch.wordCount = Math.max(0, Math.round(patch.wordCount));
  }
  return tx(() => {
    const current = repo.getChapter(params.id);
    if (!current) return notFound("章节不存在");
    if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) {
      return bad("章节已有新修改。请复制需要保留的内容，再打开已保存版本合并。", 409);
    }
    const next = repo.updateChapter(params.id, patch);
    if (typeof patch.content === "string" && patch.content !== current.content) {
      repo.markArchivesStaleAfter(current.novelId, current.id);
    } else if (patch.title !== undefined && patch.title !== current.title) repo.markArchiveStale(current.id)
    if (patch.orderIndex !== undefined && patch.orderIndex !== current.orderIndex) repo.markArchivesStaleAfter(current.novelId)
    return ok(next);
  });
});

export const DELETE = handle<{ id: string }>(async (request, { params }) => {
  const { expectedUpdatedAt } = await readOptionalBody(request)
  return tx(() => {
    const chapter = repo.getChapter(params.id)
    if (!chapter) return notFound("章节不存在")
    if (expectedUpdatedAt !== undefined && expectedUpdatedAt !== chapter.updatedAt) {
      return bad("章节已有新修改，请重新打开后再操作", 409)
    }
    repo.markArchivesStaleAfter(chapter.novelId, chapter.id)
    deleteChapterWithLinks(chapter)
    return ok({ ok: true })
  })
})
