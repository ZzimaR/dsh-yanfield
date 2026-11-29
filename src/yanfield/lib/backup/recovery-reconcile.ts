import { readdir, rm, stat } from "node:fs/promises";
import path from "node:path";
import { getRecoveryManifest, recoveryRoot } from "./recovery-service";
import { reconcileRecoveryManifest, transitionRecoveryManifest, writeRecoveryManifestAtomic } from "./recovery-journal";
import { compensateRestoreJournal } from "./recovery-transaction";
import { resumeRecoveryRollback } from "./recovery-rollback";

async function exists(target: string): Promise<boolean> {
  try { await stat(target); return true } catch { return false }
}

/** Cold-start/read-time reconciliation. Failures remain visible in the recovery list. */
export async function reconcileRecoveryJournals(): Promise<{ reconciled: number }> {
  const root = recoveryRoot()
  let names: string[] = []
  try { names = await readdir(root) } catch { return { reconciled: 0 } }
  let reconciled = 0
  for (const id of names) {
    if (id.startsWith(".")) continue
    const dir = path.join(root, id)
    try {
      if (!(await stat(dir)).isDirectory()) continue
      const { manifest } = await getRecoveryManifest(id)
      if (manifest.status === "PREPARING") {
        if (manifest.phase === "APPLYING_RESTORE" && manifest.assetSafe) {
          await compensateRestoreJournal({
            recoveryId: id,
            dir,
            stagingDir: path.join(root, `.staging-${id}`),
            stagingAssets: path.join(root, `.staging-${id}`, "assets"),
            manifest,
          })
        } else {
          const failed = transitionRecoveryManifest(manifest, "FAILED_RECONCILED", "FAILED")
          await writeRecoveryManifestAtomic(dir, failed)
        }
        reconciled++
        continue
      }
      const action = reconcileRecoveryManifest(manifest, {
        dbExists: await exists(path.join(dir, "db.sqlite")),
        postRestoreExists: await exists(path.join(dir, "post-restore")),
      })
      if (action.action === "REVERT_TO_READY") {
        const ready = transitionRecoveryManifest(manifest, "READY", "DONE")
        await writeRecoveryManifestAtomic(dir, ready)
        reconciled++
      } else if (action.action === "RESUME_ROLLBACK") {
        await resumeRecoveryRollback(id)
        reconciled++
      } else if (action.action === "CLEAN_POST_RESTORE") {
        await rm(path.join(dir, "post-restore"), { recursive: true, force: true })
        reconciled++
      }
    } catch {
      // A corrupt or incomplete journal stays visible; never delete evidence silently.
    }
  }
  return { reconciled }
}
