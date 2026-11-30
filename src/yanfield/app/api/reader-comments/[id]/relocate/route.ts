import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { readBody } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import { normalizeManuscript, sha256 } from "@/lib/provenance/hash";
import { trialParagraphs } from "@/lib/reader/trial";
import { relocateComment } from "@/lib/reader/relocate";
import * as review from "@/lib/review/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle<{ id: string }>(async (request, { params }) => {
  const body = await readBody(request);
  const novelId = typeof body.novelId === "string" ? body.novelId : "";
  if (!novelId) return bad("缺少 novelId");
  const comment = review.getReaderComment(params.id);
  if (!comment || comment.novelId !== novelId) return notFound("批注不存在");
  const chapter = core.getChapter(comment.chapterId);
  if (!chapter || chapter.novelId !== novelId) return notFound("章节不存在");
  const text = normalizeManuscript(chapter.content);
  const result = relocateComment({
    text,
    paragraphs: trialParagraphs(text),
    comment,
  });
  return ok(review.relocateReaderComment(comment.id, {
    startOffset: result.startOffset,
    endOffset: result.endOffset,
    quote: result.quote,
    contentHash: result.anchorState === "valid" ? sha256(text) : "",
    anchorState: result.anchorState,
  }));
});
