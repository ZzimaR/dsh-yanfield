import { bad, handle, ok } from "@/lib/api-utils";
import { pickFields, readBody, requireString } from "@/app/api/_lib/http";
import type { UniverseMember } from "@/lib/types";
import * as repo from "@/lib/universe/repo";
import { requireNovel, requireUniverse } from "@/lib/universe/validation";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  requireUniverse(params.id);
  return ok({ items: repo.listMembers(params.id) });
});
export const POST = handle<{ id: string }>(async (request, { params }) => {
  requireUniverse(params.id);
  const body = await readBody(request);
  const novelId = requireString(body, "novelId", "novelId");
  requireNovel(novelId);
  if (repo.listMembers(params.id).some((member) => member.novelId === novelId)) return bad("作品已在该宇宙中");
  const input = pickFields<UniverseMember>(body, { note: "str" });
  return ok(repo.addMember(params.id, novelId, input.note ?? ""), { status: 201 });
});
