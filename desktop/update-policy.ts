/** Pure Desktop update policy. No Electron imports so it can be unit-tested. */

export const DEFAULT_AUTO_CHECK_UPDATE_DELAY_MS = 10_000;
export const UPDATE_CHECK_TIMEOUT_MS = 7_000;

export interface DesktopUpdatePreferences {
  autoCheckUpdates: boolean;
}

export const DEFAULT_DESKTOP_UPDATE_PREFERENCES: DesktopUpdatePreferences = { autoCheckUpdates: false };

export type UpdateCheckStatus = "offline" | "up-to-date" | "update-available" | "unsupported" | "error";

export interface UpdateCheckResult {
  status: UpdateCheckStatus;
  code?: "UPDATE_OFFLINE" | "UPDATE_TIMEOUT" | "UPDATE_FAILED" | "UPDATE_UNSUPPORTED";
  version?: string;
}

export function parseDesktopUpdatePreferences(value: unknown): DesktopUpdatePreferences {
  if (!value || typeof value !== "object" || Array.isArray(value)) return { ...DEFAULT_DESKTOP_UPDATE_PREFERENCES };
  const candidate = value as Record<string, unknown>;
  return { autoCheckUpdates: candidate.autoCheckUpdates === true };
}

export function shouldScheduleAutoUpdateCheck(input: {
  preferences: DesktopUpdatePreferences;
  packaged: boolean;
  online: boolean;
}): boolean {
  return input.preferences.autoCheckUpdates === true && input.packaged && input.online;
}

async function withTimeout<T>(operation: () => Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      Promise.resolve().then(operation),
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error("update check timeout"), { code: "UPDATE_TIMEOUT" })), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function performUpdateCheck(input: {
  online: boolean;
  currentVersion: string;
  check: () => Promise<unknown>;
  timeoutMs?: number;
}): Promise<UpdateCheckResult> {
  if (!input.online) return { status: "offline", code: "UPDATE_OFFLINE" };
  try {
    const result = await withTimeout(input.check, input.timeoutMs ?? UPDATE_CHECK_TIMEOUT_MS) as {
      updateInfo?: { version?: unknown };
    } | null | undefined;
    const version = typeof result?.updateInfo?.version === "string" ? result.updateInfo.version : undefined;
    return version && version !== input.currentVersion
      ? { status: "update-available", version }
      : { status: "up-to-date" };
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error && error.code === "UPDATE_TIMEOUT"
      ? "UPDATE_TIMEOUT"
      : "UPDATE_FAILED";
    return { status: "error", code };
  }
}

export interface AutoUpdateScheduler {
  armed: boolean;
  cancel: () => void;
}

export function createAutoUpdateScheduler(input: {
  preferences: DesktopUpdatePreferences;
  packaged: boolean;
  isOnline: () => boolean;
  delayMs?: number;
  currentVersion: string;
  check: () => Promise<unknown>;
  setTimer?: (callback: () => void, delayMs: number) => unknown;
  clearTimer?: (timer: unknown) => void;
  onResult?: (result: UpdateCheckResult) => void;
}): AutoUpdateScheduler {
  const setTimer = input.setTimer ?? ((callback, delayMs) => setTimeout(callback, delayMs));
  const clearTimer = input.clearTimer ?? ((timer) => clearTimeout(timer as ReturnType<typeof setTimeout>));
  if (!shouldScheduleAutoUpdateCheck({ preferences: input.preferences, packaged: input.packaged, online: input.isOnline() })) {
    return { armed: false, cancel: () => undefined };
  }
  const delayMs = Math.max(0, Math.min(60_000, Math.floor(input.delayMs ?? DEFAULT_AUTO_CHECK_UPDATE_DELAY_MS)));
  const timer = setTimer(() => {
    void performUpdateCheck({
      online: input.isOnline(),
      currentVersion: input.currentVersion,
      check: input.check,
    }).then((result) => input.onResult?.(result));
  }, delayMs);
  return { armed: true, cancel: () => clearTimer(timer) };
}
