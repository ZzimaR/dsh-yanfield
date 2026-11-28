import { bad, handle, ok } from "@/lib/api-utils";
import { pickFields, readBody, requireQueryParam, requireString } from "@/app/api/_lib/http";
import * as core from "@/lib/repo";
import type { StoryItem } from "@/lib/types";
import * as repo from "@/lib/universe/repo";
import { requireNovel } from "@/lib/universe/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { sourceWorldId: "str|null", name: "str", description: "str", tags: "str[]" } as const;

export const GET = handle(async (request) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  requireNovel(novelId);
  return ok({ items: repo.listItems(novelId) });
});
export const POST = handle(async (request) => {
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "novelId");
  const name = requireString(body, "name", "道具名称");
  requireNovel(novelId);
  const input = pickFields<StoryItem>(body, FIELDS);
  if (input.sourceWorldId) {
    const source = core.getWorld(input.sourceWorldId);
    if (source?.novelId !== novelId || source.category !== "item") return bad("来源道具设定不存在或不属于该作品");
  }
  return ok(repo.createItem(novelId, { sourceWorldId: input.sourceWorldId ?? null, name, description: input.description ?? "", tags: input.tags ?? [] }), { status: 201 });
});
