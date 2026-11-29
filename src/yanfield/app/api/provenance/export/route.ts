import { bad, handle } from "@/lib/api-utils";
import { queryParam, requireQueryParam } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import { verifyProvenanceChain } from "@/lib/provenance/hash";
import * as review from "@/lib/review/repo";
import { safeFileName } from "@/app/api/_lib/export";
import { assertExternalTextSafe } from "@/lib/review/export-safety";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (request) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const novel = core.getNovel(novelId);
  if (!novel) return bad("作品不存在", 404);
  const chapterId = queryParam(request, "chapterId") || undefined;
  if (chapterId && core.getChapter(chapterId)?.novelId !== novelId) return bad("章节不存在或不属于该作品");
  const entries = review.listProvenanceManifests(novelId, chapterId);
  const chapterIds = [...new Set(entries.map((entry) => entry.chapterId))];
  const chains = chapterIds.map((id) => {
    const chain = entries.filter((entry) => entry.chapterId === id);
    return {
      chapterId: id,
      chapterTitle: core.getChapter(id)?.title ?? chain[0]?.manifest.chapterTitle ?? "",
      valid: verifyProvenanceChain(chain).valid,
      entries: chain,
    };
  });
  const body = JSON.stringify({
    format: "yanfield-provenance",
    version: 1,
    canonicalization: "yanfield-text-v1",
    hashAlgorithm: "SHA-256",
    novelId,
    title: novel.title,
    exportedAt: new Date().toISOString(),
    notice: "仅用于本地完整性校验，不证明作者身份、原创性、创作时间或权利归属，也不等同于公证或可信时间戳。Local integrity evidence only; not proof of authorship, originality, creation time, ownership, notarization, or a trusted timestamp.",
    chains,
  }, null, 2);
  try { assertExternalTextSafe(body) } catch (error) { return bad(error instanceof Error ? error.message : "导出内容包含敏感信息") }
  const fileName = `${safeFileName(novel.title)}-provenance.json`;
  return new Response(body, { status: 200, headers: {
    "content-type": "application/json; charset=utf-8",
    "content-disposition": `attachment; filename="yanfield-provenance.json"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    "cache-control": "no-store",
  } });
});
