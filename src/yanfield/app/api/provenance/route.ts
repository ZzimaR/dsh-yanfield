import { bad, handle, ok } from "@/lib/api-utils";
import { queryParam, readBody, requireQueryParam, requireString } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import { getChapterVersion } from "@/lib/db/chapter-versions";
import { tx } from "@/lib/db";
import { buildProvenanceManifest } from "@/lib/provenance/hash";
import * as review from "@/lib/review/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (request) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  if (!core.getNovel(novelId)) return bad("作品不存在", 404);
  return ok({ items: review.listProvenanceManifests(novelId, queryParam(request, "chapterId") || undefined) });
});
export const POST = handle(async (request) => {
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "novelId");
  const chapterId = requireString(body, "chapterId", "chapterId");
  const chapter = core.getChapter(chapterId);
  if (!chapter || chapter.novelId !== novelId) return bad("章节不存在或不属于该作品");
  const versionId = typeof body.versionId === "string" && body.versionId ? body.versionId : null;
  let content = chapter.content;
  let sourceUpdatedAt = chapter.updatedAt;
  if (versionId) {
    const version = getChapterVersion(chapterId, versionId);
    if (!version) return bad("章节版本不存在");
    content = version.content;
    sourceUpdatedAt = version.createdAt;
  }
  if (!versionId && body.expectedUpdatedAt !== chapter.updatedAt) return bad("资料已有新修改，请重新打开并核对后保存", 409);
  return ok(tx(() => {
    const previous = review.listProvenanceManifests(novelId, chapterId).at(-1);
    const built = buildProvenanceManifest({
      novelId,
      chapterId,
      chapterTitle: chapter.title,
      versionId,
      sequence: (previous?.sequence ?? 0) + 1,
      previousHash: previous?.manifestHash ?? null,
      contentHtml: content,
      sourceUpdatedAt,
    });
    return review.createProvenanceManifest({
      novelId,
      chapterId,
      versionId,
      sequence: built.manifest.sequence,
      contentHash: built.manifest.contentHash,
      previousHash: built.manifest.previousHash,
      manifestHash: built.manifestHash,
      manifest: built.manifest,
      contentText: built.text,
    });
  }), { status: 201 });
});
