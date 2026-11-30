import { bad, handle, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import { tx } from "@/lib/db";
import { sha256 } from "@/lib/provenance/hash";
import { buildTrialPack, validateTrialCommentImport } from "@/lib/reader/trial";
import { relocateComment, type RelocateResult } from "@/lib/reader/relocate";
import * as review from "@/lib/review/repo";
import type { ReaderComment, TrialComment } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ORPHAN_PREFIX = "【原段未找到，请手动定位】\n";

function sameComment(existing: ReaderComment, comment: TrialComment): boolean {
  const body = existing.body.startsWith(ORPHAN_PREFIX) ? existing.body.slice(ORPHAN_PREFIX.length) : existing.body;
  return existing.chapterId === comment.chapterId
    && body === comment.body && existing.authorName === comment.authorName && existing.status === comment.status;
}

export const POST = handle(async (request) => {
  const body = await readBody(request);
  const novelId = typeof body.novelId === "string" ? body.novelId : "";
  const tree = core.getNovelTree(novelId, true);
  if (!tree) return bad("作品不存在", 404);
  const chapters = tree.volumes.flatMap((volume) => volume.chapters).concat(tree.looseChapters);
  if (chapters.length > 500) return bad("试读包章节数量超过上限");
  const pack = buildTrialPack({ novelId, title: tree.novel.title, chapters });
  let imported;
  try { imported = validateTrialCommentImport(body, pack) } catch (error) { return bad(error instanceof Error ? error.message : "批注文件无效") }
  const ids = new Map(imported.comments.map((comment) => [comment.id, `rc_${sha256(`${novelId}:${comment.chapterId}:${comment.id}`).slice(0, 24)}`]));
  const chapterById = new Map(pack.chapters.map((chapter) => [chapter.id, chapter]));
  const chapterHashes = new Map(pack.chapters.map((chapter) => [chapter.id, chapter.contentHash]));
  const ready: Array<{ comment: TrialComment; relocation: RelocateResult }> = [];
  let skipped = 0;
  for (const comment of imported.comments) {
    const existing = review.getReaderCommentByExternal(novelId, comment.id);
    if (existing) {
      const expectedParent = comment.parentId ? review.getReaderCommentByExternal(novelId, comment.parentId)?.id ?? ids.get(comment.parentId)! : null;
      if (sameComment(existing, comment) && existing.parentId === expectedParent) { skipped += 1; continue; }
      return bad("批注 ID 已存在但内容不同，请手动处理冲突", 409);
    }
    const chapter = chapterById.get(comment.chapterId)!;
    const relocation = relocateComment({ text: chapter.contentText, paragraphs: chapter.paragraphs ?? [], comment });
    ready.push({ comment, relocation });
  }
  const ordered = [...ready].sort((a, b) => Number(Boolean(a.comment.parentId)) - Number(Boolean(b.comment.parentId)));
  tx(() => {
    for (const { comment, relocation } of ordered) {
      const parent = comment.parentId ? review.getReaderCommentByExternal(novelId, comment.parentId) : undefined;
      const orphaned = relocation.mode === "orphan";
      review.createReaderComment({
        id: ids.get(comment.id)!,
        novelId,
        chapterId: comment.chapterId,
        parentId: comment.parentId ? parent?.id ?? ids.get(comment.parentId)! : null,
        startOffset: relocation.startOffset,
        endOffset: relocation.endOffset,
        quote: relocation.quote,
        body: orphaned && !comment.body.startsWith(ORPHAN_PREFIX) ? ORPHAN_PREFIX + comment.body : comment.body,
        authorName: comment.authorName,
        externalId: comment.id,
        contentHash: relocation.anchorState === "valid" ? chapterHashes.get(comment.chapterId)! : "",
        anchorState: relocation.anchorState,
        status: comment.status,
      });
    }
  });
  const relocated = ready.filter(({ relocation }) => relocation.mode === "paragraph" || relocation.mode === "fuzzy").length;
  const orphaned = ready.filter(({ relocation }) => relocation.mode === "orphan").length;
  const exact = ready.filter(({ relocation }) => relocation.mode === "exact").length;
  return ok({ imported: ready.length, skipped, relocated, orphaned, exact });
});
