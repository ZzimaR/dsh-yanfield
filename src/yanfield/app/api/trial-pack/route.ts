import { bad, handle } from "@/lib/api-utils";
import { requireQueryParam } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import { buildTrialPack } from "@/lib/reader/trial";
import { safeFileName } from "@/app/api/_lib/export";
import { assertExternalTextSafe } from "@/lib/review/export-safety";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async (request) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const tree = core.getNovelTree(novelId, true);
  if (!tree) return bad("作品不存在", 404);
  const chapters = tree.volumes.flatMap((volume) => volume.chapters).concat(tree.looseChapters);
  if (chapters.length > 500) return bad("试读包章节数量超过上限");
  const pack = buildTrialPack({ novelId, title: tree.novel.title, chapters });
  const body = JSON.stringify(pack, null, 2);
  try { assertExternalTextSafe(body) } catch (error) { return bad(error instanceof Error ? error.message : "导出内容包含敏感信息") }
  const fileName = `${safeFileName(tree.novel.title)}-trial.json`;
  return new Response(body, { status: 200, headers: {
    "content-type": "application/json; charset=utf-8",
    "content-disposition": `attachment; filename="yanfield-trial.json"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    "cache-control": "no-store",
  } });
});
