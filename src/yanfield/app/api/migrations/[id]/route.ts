import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { pickFields, readBody } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import type { MigrationEvent } from "@/lib/types";
import * as repo from "@/lib/universe/repo";
import { validMapScope } from "@/lib/universe/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { chapterId: "str|null", fromLocationId: "str|null", toLocationId: "str|null", storyTime: "str", note: "str" } as const;

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const item = repo.getMigration(params.id);
  return item ? ok(item) : notFound("迁徙事件不存在");
});
export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const current = repo.getMigration(params.id);
  if (!current) return notFound("迁徙事件不存在");
  const body = await readBody(request);
  if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) return bad("资料已有新修改，请重新打开并核对后保存", 409);
  const patch = pickFields<MigrationEvent>(body, FIELDS);
  if (patch.chapterId && core.getChapter(patch.chapterId)?.novelId !== current.novelId) return bad("章节不存在或不属于该作品");
  for (const id of [patch.fromLocationId, patch.toLocationId]) {
    if (!id) continue;
    const location = repo.getMapLocation(id);
    if (!location || !validMapScope(location, current.novelId)) return bad("地图节点不存在或不属于当前范围");
  }
  const from = patch.fromLocationId === undefined ? current.fromLocationId : patch.fromLocationId;
  const to = patch.toLocationId === undefined ? current.toLocationId : patch.toLocationId;
  if (!from && !to) return bad("迁徙至少需要起点或终点");
  if (!Object.keys(patch).length) return bad("没有可更新的字段");
  return ok(repo.updateMigration(params.id, patch));
});
export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  if (!repo.getMigration(params.id)) return notFound("迁徙事件不存在");
  repo.deleteMigration(params.id);
  return ok({ ok: true });
});
