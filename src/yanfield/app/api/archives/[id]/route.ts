import { pickFields, readBody, requireString } from "@/app/api/_lib/http"
import { bad, handle, notFound, ok } from "@/lib/api-utils"
import { tx } from "@/lib/db"
import type { StoryArchive } from "@/lib/types"
import * as repo from "@/lib/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const archive = repo.getArchive(params.id);
  if (!archive) return notFound("档案不存在");
  return ok(archive);
});

export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const body = await readBody(request)
  const novelId = requireString(body, "novelId", "novelId")
  const expected = requireString(body, "expectedUpdatedAt")
  const edits = pickFields<StoryArchive>(body, { chapterSummary: "str" })
  for (const key of repo.archiveListKeys) {
    if (body[key] === undefined) continue
    if (!Array.isArray(body[key])) return bad("档案中的列表字段必须是数组")
    Object.assign(edits, { [key]: body[key] })
  }
  if (!Object.keys(edits).length) return bad("没有可更新的字段")
  return tx(() => {
    const archive = repo.getArchive(params.id)
    if (!archive || archive.novelId !== novelId) return notFound("档案不存在")
    if (archive.updatedAt !== expected) return bad("档案已有新修改，请保留你的修改后重新打开", 409)
    return ok(repo.editArchive(archive, edits))
  })
})

export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  if (!repo.getArchive(params.id)) return notFound("档案不存在");
  repo.deleteArchive(params.id);
  return ok({ ok: true });
});
