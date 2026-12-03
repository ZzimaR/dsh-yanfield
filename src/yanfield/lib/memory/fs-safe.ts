/**
 * 记忆引擎磁盘存储安全原语：
 * 1) 白名单 ID 校验（阻断路径穿越与非法文件名）；
 * 2) path.resolve 根目录越界拦截；
 * 3) 同目录临时文件 + wx + 原子 rename 落盘。
 */
import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;

export function assertSafeId(id: string, label = "id"): string {
  if (typeof id !== "string") {
    throw new Error(`Invalid ${label} for memory workspace: expected string`);
  }
  const trimmed = id.trim();
  if (!SAFE_ID_RE.test(trimmed)) {
    throw new Error(`Invalid ${label} for memory workspace: ${id}`);
  }
  return trimmed;
}

export function resolveWithinRoot(rootDir: string, ...segments: string[]): string {
  const resolvedRoot = path.resolve(rootDir);
  if (segments.length === 0) return resolvedRoot;
  for (const seg of segments) {
    if (typeof seg !== "string" || seg.length === 0 || seg.includes("\0")) {
      throw new Error(`Invalid path segment for memory workspace: ${String(seg)}`);
    }
    const normalized = seg.replace(/\\/g, "/");
    if (path.isAbsolute(seg) || /^[A-Za-z]:/.test(seg) || normalized.split("/").some((part) => !part || part === "." || part === "..")) {
      throw new Error(`Path segment escapes root (${resolvedRoot}): ${seg}`);
    }
  }
  const resolved = path.resolve(resolvedRoot, ...segments);
  if (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error(`Resolved path escapes root (${resolvedRoot}): ${segments.join("/")}`);
  }
  return resolved;
}

const RETRYABLE_FS_CODES = new Set(["EPERM", "EBUSY", "EACCES"]);
const RENAME_BACKOFF_MS = [15, 30, 60, 120] as const;
const SLEEP_BUFFER = new Int32Array(new SharedArrayBuffer(4));

function sleepMsSync(ms: number): void {
  Atomics.wait(SLEEP_BUFFER, 0, 0, ms);
}

function renameWithWindowsRetry(tempPath: string, targetPath: string): void {
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(tempPath, targetPath);
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code ?? "";
      if (attempt < RENAME_BACKOFF_MS.length && RETRYABLE_FS_CODES.has(code)) {
        sleepMsSync(RENAME_BACKOFF_MS[attempt]);
        continue;
      }
      throw error;
    }
  }
}

export function atomicWriteTextFile(targetPath: string, content: string): void {
  const resolvedTarget = path.resolve(targetPath);
  const dir = path.dirname(resolvedTarget);
  fs.mkdirSync(dir, { recursive: true });
  const tempPath = `${resolvedTarget}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tempPath, content, { encoding: "utf8", flag: "wx", mode: 0o600 });
    renameWithWindowsRetry(tempPath, resolvedTarget);
  } catch (error) {
    try {
      fs.rmSync(tempPath, { force: true });
    } catch {
      /* best-effort temp cleanup */
    }
    throw error;
  }
}

export function atomicWriteJsonFile(targetPath: string, value: unknown): void {
  atomicWriteTextFile(targetPath, `${JSON.stringify(value, null, 2)}\n`);
}
