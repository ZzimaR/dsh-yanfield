import fs from "node:fs";
import { ApiError, handle, ok, readJson } from "@/lib/api-utils";
import { backupDirectory, runBackupNow } from "@/lib/backup-schedule";
import { openFolder } from "@/app/api/_lib/open-folder";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = handle(async (request) => {
  if (!request.headers.get("content-type")?.includes("application/json")) throw new ApiError("需要 JSON 请求", 415);
  const body = await readJson<{ action?: unknown }>(request);
  if (body.action === "run") {
    const schedule = await runBackupNow();
    return ok({ schedule, file: schedule.lastFile });
  }
  if (body.action === "open-folder") {
    const directory = backupDirectory();
    fs.mkdirSync(directory, { recursive: true });
    try {
      await openFolder(directory);
      return ok({ opened: directory });
    } catch {
      throw new ApiError(`无法打开备份文件夹，请手动前往：${directory}`, 500);
    }
  }
  throw new ApiError("不支持的操作", 400);
});
