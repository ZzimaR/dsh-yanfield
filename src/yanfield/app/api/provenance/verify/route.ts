import { bad, handle, ok } from "@/lib/api-utils";
import { readBody, requireString } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import { verifyProvenanceChain } from "@/lib/provenance/hash";
import * as review from "@/lib/review/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (request) => {
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "novelId");
  const chapterId = requireString(body, "chapterId", "chapterId");
  if (!core.getNovel(novelId)) return bad("作品不存在", 404);
  if (core.getChapter(chapterId)?.novelId !== novelId) return bad("章节不存在或不属于该作品");
  const entries = review.listProvenanceManifests(novelId, chapterId);
  return ok({ count: entries.length, ...verifyProvenanceChain(entries) });
});
