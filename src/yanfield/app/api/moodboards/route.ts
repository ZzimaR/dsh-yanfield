import { bad, handle, ok } from "@/lib/api-utils";
import { pickFields, readBody, requireQueryParam, requireString } from "@/app/api/_lib/http";
import type { Moodboard } from "@/lib/types";
import * as repo from "@/lib/universe/repo";
import { requireNovel } from "@/lib/universe/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { title: "str", description: "str" } as const;

export const GET = handle(async (request) => {
  const novelId = requireQueryParam(request, "novelId", "novelId");
  requireNovel(novelId);
  return ok({ items: repo.listBoards(novelId) });
});
export const POST = handle(async (request) => {
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "novelId");
  const title = requireString(body, "title", "情绪板标题");
  requireNovel(novelId);
  const input = pickFields<Moodboard>(body, FIELDS);
  return ok(repo.createBoard(novelId, { title, description: input.description ?? "" }), { status: 201 });
});
