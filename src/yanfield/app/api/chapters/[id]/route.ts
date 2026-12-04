import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { tx } from "@/lib/db";
import * as repo from "@/lib/repo";
import { notifyMemoryChapterContentEditedIfIndexed } from "@/lib/memory/repo";
import { hasBookMemoryDb } from "@/lib/memory/db";
import { evaluateExtractionThrottle } from "@/lib/memory/extractor";
import type { Chapter } from "@/lib/types";
import { countWords } from "@/app/api/_lib/text";
import { countProvenanceByChapter } from "@/lib/review/repo";
import { hasChapterLocks, reanchorChapterLocks, type LockReanchorSummary } from "@/lib/locks/repo";
import { CHAPTER_STATUSES, pickEnum, pickFields, readBody, type FieldSpec } from "@/app/api/_lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const CHAPTER_FIELDS: FieldSpec = {
  title: "str",
  content: "str",
  summary: "str",
  notes: "str",
  orderIndex: "num",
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
  }
  return tx(() => {
    const current = repo.getChapter(params.id);
    if (!current) return notFound("章节不存在");
    if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) {
      return bad("章节已有新修改。请复制需要保留的内容，再打开已保存版本合并。", 409);
    }
    const next = repo.updateChapter(params.id, patch);
    let lockSummary: LockReanchorSummary | undefined;
    let memoryExtractionHint: Record<string, unknown> | undefined;
    if (typeof patch.content === "string" && patch.content !== current.content) {
      repo.markArchiveStale(params.id);
      repo.markArchivesStaleAfter(current.novelId, current.orderIndex);
      lockSummary = reanchorChapterLocks(params.id);
      notifyMemoryChapterContentEditedIfIndexed(current.novelId, params.id, next.content, next.title);
      if (hasBookMemoryDb(current.novelId)) {
        try {
          const throttle = evaluateExtractionThrottle(current.novelId, params.id, "auto_switch");
          memoryExtractionHint = {
            autoExtractOnLeave: Boolean(repo.getSettings().memoryAutoExtractOnLeave),
            ...throttle,
          };
        } catch {
          /* ignore if chapter is not yet indexed in memory.db */
        }
      }
    }
    return ok({
      ...next,
      ...(lockSummary ? { lockSummary } : {}),
      ...(memoryExtractionHint ? { memoryExtractionHint } : {}),
    });
  });
});

export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  if (!repo.getChapter(params.id)) return notFound("章节不存在");
  if (hasChapterLocks(params.id)) return bad("该章有锁定金句，请先解锁或导出备份", 409);
  if (countProvenanceByChapter(params.id)) return bad("章节存在本地存证，请先导出或删除存证记录");
  repo.deleteChapter(params.id);
  return ok({ ok: true });
});
