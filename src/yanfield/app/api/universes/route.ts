import { handle, ok } from "@/lib/api-utils";
import { pickFields, readBody, requireString } from "@/app/api/_lib/http";
import type { Universe } from "@/lib/types";
import * as repo from "@/lib/universe/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const FIELDS = { name: "str", description: "str", rules: "str[]" } as const;

export const GET = handle(async () => ok({ items: repo.listUniverses() }));
export const POST = handle(async (request) => {
  const body = await readBody(request);
  const name = requireString(body, "name", "宇宙名称");
  const input = pickFields<Universe>(body, FIELDS);
  return ok(repo.createUniverse({ name, description: input.description ?? "", rules: input.rules ?? [] }), { status: 201 });
});
