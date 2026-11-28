import { ApiError, handle, ok, readJson } from "@/lib/api-utils";
import { backupDirectory, getBackupSchedule, nextBackupAt, saveBackupSchedule } from "@/lib/backup-schedule";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async () => {
  const schedule = getBackupSchedule();
  return ok({ schedule, nextRunAt: nextBackupAt(schedule), directory: backupDirectory() });
});

export const PATCH = handle(async (request) => {
  if (!request.headers.get("content-type")?.includes("application/json")) throw new ApiError("需要 JSON 请求", 415);
  const body = await readJson<Record<string, unknown>>(request);
  const schedule = saveBackupSchedule({
    ...(typeof body.enabled === "boolean" ? { enabled: body.enabled } : {}),
    ...(body.frequency === "daily" || body.frequency === "weekly" ? { frequency: body.frequency } : {}),
    ...(typeof body.time === "string" ? { time: body.time } : {}),
    ...(typeof body.retention === "number" ? { retention: body.retention } : {}),
  });
  return ok({ schedule, nextRunAt: nextBackupAt(schedule), directory: backupDirectory() });
});
