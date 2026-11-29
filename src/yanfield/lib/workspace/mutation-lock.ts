/**
 * Process-wide single-flight lock for operations that replace the workspace
 * database or asset directory. AI streams check this before starting so a
 * restore/rollback cannot race a newly accepted generation request.
 */

export interface WorkspaceMutationLock {
  id: string;
  owner: string;
  acquiredAt: number;
  release: () => boolean;
}

let active: WorkspaceMutationLock | null = null;

export function isWorkspaceMutationLocked(): boolean {
  return active !== null;
}

export function workspaceMutationSnapshot(): { id: string; owner: string; acquiredAt: number } | null {
  return active ? { id: active.id, owner: active.owner, acquiredAt: active.acquiredAt } : null;
}

export function tryAcquireWorkspaceMutationLock(owner: string): WorkspaceMutationLock | null {
  if (active) return null;
  const lock: WorkspaceMutationLock = {
    id: `wml_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    owner,
    acquiredAt: Date.now(),
    release: () => releaseWorkspaceMutationLock(lock.id),
  };
  active = lock;
  return lock;
}

export function releaseWorkspaceMutationLock(id: string): boolean {
  if (!active || active.id !== id) return false;
  active = null;
  return true;
}
