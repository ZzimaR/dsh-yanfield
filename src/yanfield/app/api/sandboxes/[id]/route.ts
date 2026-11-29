import { bad, handle, notFound, ok } from "@/lib/api-utils";
import { pickFields, readBody, requireQueryParam, requireString } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import * as repo from "@/lib/sandbox/repo";
import type { StorySandbox } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { chapterId: "str|null", title: "str", prompt: "str" } as const;

export const GET = handle<{ id: string }>(async (request, { params }) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const item = repo.getSandbox(params.id);
  return item && item.novelId === novelId ? ok(item) : notFound("沙盘不存在");
});
export const PATCH = handle<{ id: string }>(async (request, { params }) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const current = repo.getSandbox(params.id);
  if (!current || current.novelId !== novelId) return notFound("沙盘不存在");
  const body = await readBody(request);
  if (body.expectedUpdatedAt !== undefined && body.expectedUpdatedAt !== current.updatedAt) return bad("资料已有新修改，请重新打开并核对后保存", 409);
  const patch = pickFields<StorySandbox>(body, FIELDS);
  if (patch.title !== undefined && (!patch.title.trim() || patch.title.length > 120)) return bad("沙盘标题不能为空且不能超过 120 字");
  if (patch.prompt !== undefined && (!patch.prompt.trim() || patch.prompt.length > 12000)) return bad("剧情问题不能为空且不能超过 12000 字");
  if (patch.chapterId && core.getChapter(patch.chapterId)?.novelId !== novelId) return bad("章节不存在或不属于该作品");
  if (!Object.keys(patch).length) return bad("没有可更新的字段");
  if (current.status === "running" && (patch.prompt !== undefined || patch.chapterId !== undefined)) return bad("沙盘正在生成，请等待或停止当前任务", 409);
  const invalidatesInput = patch.prompt !== undefined || patch.chapterId !== undefined;
  return ok(repo.updateSandbox(params.id, { ...patch, title: patch.title?.trim(), prompt: patch.prompt?.trim(), ...(invalidatesInput ? { inputFingerprint: "", contextSnapshot: "" } : {}) }));
});
export const DELETE = handle<{ id: string }>(async (request, { params }) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  const item = repo.getSandbox(params.id);
  if (!item || item.novelId !== novelId) return notFound("沙盘不存在");
  const body = await readBody(request);
  if (requireString(body, "expectedUpdatedAt", "expectedUpdatedAt") !== item.updatedAt) return bad("资料已有新修改，请重新打开并核对后保存", 409);
  repo.deleteSandbox(params.id);
  return ok({ ok: true });
});
