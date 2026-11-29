import { bad, handle, ok } from "@/lib/api-utils";
import { pickFields, readBody, requireQueryParam, requireString } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import * as repo from "@/lib/sandbox/repo";
import type { StorySandbox } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { chapterId: "str|null", title: "str", prompt: "str" } as const;

export const GET = handle(async (request) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  if (!core.getNovel(novelId)) return bad("作品不存在", 404);
  return ok({ items: repo.listSandboxes(novelId) });
});
export const POST = handle(async (request) => {
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "novelId");
  const title = requireString(body, "title", "沙盘标题");
  const prompt = requireString(body, "prompt", "剧情问题");
  if (!core.getNovel(novelId)) return bad("作品不存在", 404);
  const input = pickFields<StorySandbox>(body, FIELDS);
  if (title.length > 120 || prompt.length > 12000) return bad("沙盘标题或剧情问题过长");
  if (input.chapterId && core.getChapter(input.chapterId)?.novelId !== novelId) return bad("章节不存在或不属于该作品");
  return ok(repo.createSandbox({ novelId, chapterId: input.chapterId ?? null, title, prompt, status: "draft", error: "", inputFingerprint: "", contextSnapshot: "" }), { status: 201 });
});
