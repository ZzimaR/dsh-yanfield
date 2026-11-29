import { handle, ok } from "@/lib/api-utils";
import { listRecoveryEntries } from "@/lib/backup/recovery-service";
import { reconcileRecoveryJournals } from "@/lib/backup/recovery-reconcile";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async () => {
  await reconcileRecoveryJournals();
  return ok({ items: await listRecoveryEntries() });
});
