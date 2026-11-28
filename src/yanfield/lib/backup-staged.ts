/**
 * In-memory staging for backup files handed to the app by the desktop shell
 * (.yanfield file association / "Open backup…" menu). The shell stages bytes
 * here, then points the renderer at /api/backup/staged/:id; the import dialog
 * still previews and confirms before anything is written.
 *
 * Entries are unguessable ids with a short TTL and a small cap; nothing is
 * persisted. In the DSH plugin the store stays empty and the route 404s.
 */
import { randomUUID } from "node:crypto";
import { MAX_BACKUP_FILE } from "@/lib/backup-format";

export interface StagedBackup {
  name: string;
  bytes: Buffer;
  expiresAt: number;
}

const TTL_MS = 10 * 60 * 1000;
const MAX_ENTRIES = 5;
const staged = new Map<string, StagedBackup>();

export function stageBackup(name: string, bytes: Buffer): string {
  if (bytes.length === 0 || bytes.length > MAX_BACKUP_FILE) {
    throw new Error("备份文件为空或过大");
  }
  const now = Date.now();
  for (const [id, entry] of staged) {
    if (entry.expiresAt <= now) staged.delete(id);
  }
  while (staged.size >= MAX_ENTRIES) {
    const oldest = staged.keys().next().value;
    if (oldest === undefined) break;
    staged.delete(oldest);
  }
  const id = randomUUID();
  staged.set(id, { name, bytes, expiresAt: now + TTL_MS });
  return id;
}

export function getStagedBackup(id: string): StagedBackup | undefined {
  const entry = staged.get(id);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    staged.delete(id);
    return undefined;
  }
  return entry;
}
