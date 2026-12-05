/**
 * Scheduled local backups for the standalone / desktop app.
 *
 * Schedule state lives in its own app_settings key so it does not change the
 * user settings schema. Scheduled backups intentionally exclude API keys;
 * full encrypted migration backups remain a manual action.
 */
import fs from "node:fs"
import path from "node:path"
import { randomUUID } from "node:crypto"
import { ApiError } from "@/lib/api-utils"
import { BACKUP_EXTENSION } from "@/lib/backup-format"
import { createSnapshot } from "@/lib/db/backup"
import { encodeBackupAsync } from "@/lib/db/backup-file"
import { get, getDbPath, nowIso, run } from "@/lib/db"
import { tryAcquireWorkspaceMutationLock } from "@/lib/workspace/mutation-lock"

const KEY = "backup-schedule"

export interface BackupSchedule {
  enabled: boolean
  frequency: "daily" | "weekly"
  time: string
  retention: number
  lastRunAt?: string
  lastFile?: string
}

const DEFAULT_SCHEDULE: BackupSchedule = { enabled: false, frequency: "daily", time: "02:00", retention: 7 }

function row(): Record<string, unknown> | undefined {
  return get("SELECT value FROM app_settings WHERE key = ?", [KEY]) as Record<string, unknown> | undefined
}

function parse(value: unknown): BackupSchedule {
  const raw = value && typeof value === "object" ? value as Record<string, unknown> : {}
  return {
    enabled: raw.enabled === true,
    frequency: raw.frequency === "weekly" ? "weekly" : "daily",
    time: typeof raw.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(raw.time) ? raw.time : DEFAULT_SCHEDULE.time,
    retention: typeof raw.retention === "number" && Number.isInteger(raw.retention) ? Math.min(30, Math.max(1, raw.retention)) : DEFAULT_SCHEDULE.retention,
    ...(typeof raw.lastRunAt === "string" ? { lastRunAt: raw.lastRunAt } : {}),
    ...(typeof raw.lastFile === "string" ? { lastFile: raw.lastFile } : {}),
  }
}

export function getBackupSchedule(): BackupSchedule {
  const value = row()?.value
  if (typeof value !== "string") return { ...DEFAULT_SCHEDULE }
  try { return parse(JSON.parse(value)) } catch { return { ...DEFAULT_SCHEDULE } }
}

export function saveBackupSchedule(input: Partial<BackupSchedule>): BackupSchedule {
  if (input.enabled !== undefined && typeof input.enabled !== "boolean") throw new ApiError("enabled 必须是布尔值", 400)
  if (input.frequency !== undefined && input.frequency !== "daily" && input.frequency !== "weekly") throw new ApiError("frequency 必须是 daily 或 weekly", 400)
  if (input.time !== undefined && (typeof input.time !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(input.time))) throw new ApiError("time 必须是 HH:MM", 400)
  if (input.retention !== undefined && (!Number.isInteger(input.retention) || input.retention < 1 || input.retention > 30)) throw new ApiError("retention 必须是 1 至 30", 400)
  const current = getBackupSchedule()
  const next = parse({
    ...current,
    enabled: input.enabled ?? current.enabled,
    frequency: input.frequency ?? current.frequency,
    time: input.time ?? current.time,
    retention: input.retention ?? current.retention,
    ...(input.lastRunAt ? { lastRunAt: input.lastRunAt } : {}),
    ...(input.lastFile ? { lastFile: input.lastFile } : {}),
  })
  run("INSERT INTO app_settings (key,value,updated_at) VALUES (?,?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=excluded.updated_at", [KEY, JSON.stringify(next), nowIso()])
  return next
}

export function backupDirectory(): string {
  return path.join(path.dirname(getDbPath()), "backups")
}

export function nextBackupAt(schedule: BackupSchedule, now = new Date()): string | null {
  if (!schedule.enabled) return null
  const [hour, minute] = schedule.time.split(":").map(Number)
  const base = schedule.lastRunAt ? new Date(schedule.lastRunAt) : new Date(now)
  const next = new Date(base)
  next.setHours(hour, minute, 0, 0)
  if (next <= base) next.setDate(next.getDate() + (schedule.frequency === "weekly" ? 7 : 1))
  return next.toISOString()
}

function prune(dir: string, retention: number): void {
  const files = fs.readdirSync(dir)
    .filter((name) => name.startsWith("yanfield-schedule-") && name.endsWith(BACKUP_EXTENSION))
    .map((name) => ({ name, mtime: fs.statSync(path.join(dir, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime)
  for (const file of files.slice(retention)) fs.rmSync(path.join(dir, file.name), { force: true })
}

let inFlight: Promise<BackupSchedule> | null = null

export function runBackupNow(): Promise<BackupSchedule> {
  if (inFlight) return inFlight
  const lock = tryAcquireWorkspaceMutationLock("scheduled-backup")
  if (!lock) {
    return Promise.reject(new ApiError("工作区正在恢复或回滚，暂时不能执行备份", 409, {
      code: "WORKSPACE_BUSY",
      errors: [{ code: "WORKSPACE_MUTATION_IN_PROGRESS", path: "runtime.workspaceLock", message: "workspace mutation is in progress" }],
    }))
  }
  inFlight = (async () => {
    try {
      const schedule = getBackupSchedule()
      const dir = backupDirectory()
      await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 })
      const snapshot = await createSnapshot(null, false, undefined)
      const file = await encodeBackupAsync(snapshot, "")
      const stamp = snapshot.createdAt.replace(/[:.]/g, "-")
      const filename = `yanfield-schedule-${stamp}-${randomUUID().slice(0, 8)}${BACKUP_EXTENSION}`
      const target = path.join(dir, filename)
      const temp = `${target}.tmp`
      await fs.promises.writeFile(temp, file, { mode: 0o600 })
      await fs.promises.rename(temp, target)
      prune(dir, schedule.retention)
      return saveBackupSchedule({ lastRunAt: snapshot.createdAt, lastFile: filename })
    } finally {
      lock.release()
    }
  })().finally(() => { inFlight = null })
  return inFlight
}

/** Check once a minute; the timer is unref'd so it never keeps the CLI alive. */
export function startBackupScheduler(): () => void {
  let checking = false
  const tick = async () => {
    if (checking) return
    checking = true
    try {
      const schedule = getBackupSchedule()
      const next = nextBackupAt(schedule)
      if (next && Date.now() >= new Date(next).getTime()) await runBackupNow()
    } catch (error) {
      console.error("[yanfield] scheduled backup failed:", error instanceof Error ? error.message : String(error))
    } finally {
      checking = false
    }
  }
  const timer = setInterval(() => { void tick() }, 60_000)
  timer.unref()
  void tick()
  return () => clearInterval(timer)
}
