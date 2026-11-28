/**
 * GET /api/backup/staged/:id
 * Serves a backup file staged by the desktop shell (file association handoff).
 * The store is in-memory and empty unless the shell staged something, so this
 * is a 404 in the DSH plugin and the plain standalone server.
 */
import { ApiError, handle } from "@/lib/api-utils";
import { getStagedBackup } from "@/lib/backup-staged";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle<{ id: string }>(async (_request, { params }) => {
  const entry = getStagedBackup(params.id);
  if (!entry) throw new ApiError("备份不存在或已过期", 404);
  return new Response(new Uint8Array(entry.bytes), {
    headers: {
      "content-type": "application/octet-stream",
      "content-disposition": 'attachment; filename="backup.yanfield"',
      "x-backup-name": encodeURIComponent(entry.name),
      "cache-control": "no-store",
    },
  });
});
