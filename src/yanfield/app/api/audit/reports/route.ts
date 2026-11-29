import { bad, handle, ok } from "@/lib/api-utils";
import { pickFields, queryParam, readBody, requireQueryParam, requireString } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import { runRuleAudit } from "@/lib/audit/rules";
import { sha256 } from "@/lib/provenance/hash";
import * as review from "@/lib/review/repo";
import type { AuditReport } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { chapterId: "str|null", title: "str", status: "str", source: "str", summary: "str", findings: "json", provider: "str", model: "str", inputFingerprint: "str", error: "str" } as const;

export const GET = handle(async (request) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  if (!core.getNovel(novelId)) return bad("作品不存在", 404);
  return ok({ items: review.listAuditReports(novelId, queryParam(request, "chapterId") || undefined) });
});
export const POST = handle(async (request) => {
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "novelId");
  const title = requireString(body, "title", "审计报告标题");
  const tree = core.getNovelTree(novelId, true);
  if (!tree) return bad("作品不存在", 404);
  const chapterId = typeof body.chapterId === "string" ? body.chapterId : null;
  if (chapterId) {
    const chapter = tree.volumes.flatMap((volume) => volume.chapters).concat(tree.looseChapters).find((item) => item.id === chapterId);
    if (!chapter) return bad("章节不存在或不属于该作品");
  }
  const chapters = tree.volumes.flatMap((volume) => volume.chapters).concat(tree.looseChapters);
  const findings = runRuleAudit({
    novelId,
    chapters,
    blueprints: core.listBlueprints(novelId),
    archives: core.listArchives(novelId),
    foreshadows: core.listForeshadows(novelId),
    characters: core.listCharacters(novelId),
    world: core.listWorld(novelId),
  }).filter((finding) => !chapterId || finding.chapterId === null || finding.chapterId === chapterId);
  const report = review.createAuditReport({
    novelId,
    chapterId,
    title,
    status: "complete",
    source: "rules",
    summary: "",
    findings,
    provider: "",
    model: "",
    inputFingerprint: sha256(JSON.stringify(chapters.map((chapter) => [chapter.id, chapter.updatedAt]))),
    error: "",
  });
  return ok(report, { status: 201 });
});
