import { handle, ok } from "@/lib/api-utils";
import { listRecoveryEntries } from "@/lib/backup/recovery-service";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = handle(async () => ok({ items: await listRecoveryEntries() }));
