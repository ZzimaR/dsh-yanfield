import { handle, notFound, ok } from "@/lib/api-utils";
import { getWorkspaceRevision } from "@/lib/db";
import { readAssetBytes, removeAssetFile } from "@/lib/universe/assets";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const result = await readAssetBytes(params.id);
  if (!result) return notFound("资产不存在或已损坏");
  return new Response(new Uint8Array(result.bytes), {
    status: 200,
    headers: {
      "content-type": result.asset.mime,
      "content-length": String(result.asset.size),
      "cache-control": "private, no-store, max-age=0, must-revalidate",
      "expires": "0",
      "pragma": "no-cache",
      "x-yanfield-revision": getWorkspaceRevision(),
      "x-content-type-options": "nosniff",
    },
  });
});
export const DELETE = handle<{ id: string }>(async (_request, { params }) => {
  await removeAssetFile(params.id);
  return ok({ ok: true });
});
