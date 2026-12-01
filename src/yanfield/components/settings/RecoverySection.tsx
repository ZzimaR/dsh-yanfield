"use client";

import * as React from "react";
import { Pin, RefreshCw, RotateCcw, Trash2, TriangleAlert } from "lucide-react";
import type { RecoveryEntry } from "@/lib/backup-format";
import {
  apiDelete,
  apiPatch,
  apiPost,
  notifyBackupRestored,
  useApi,
} from "@/lib/client/api";
import { setWorkspaceRevision } from "@/lib/client/workspace-revision";
import { useLocale, useT } from "@/lib/i18n";
import { Badge, Button, Card, ConfirmDialog, IconButton, Skeleton, useToast } from "@/components/ui/kit";

interface RecoveryListResponse {
  items: RecoveryEntry[];
}

interface RecoveryRollbackResult {
  recoveryId: string;
  status: "ROLLED_BACK";
  workspaceRevision: string;
}

type Confirmation =
  | { kind: "rollback"; entry: RecoveryEntry }
  | { kind: "delete"; entry: RecoveryEntry }
  | { kind: "prune" };

const STATUS_LABELS: Record<RecoveryEntry["status"], string> = {
  PREPARING: "准备中",
  READY: "可回滚",
  ROLLING_BACK: "正在回滚",
  ROLLED_BACK: "已回滚",
  FAILED_RECONCILED: "已对账失败",
  CLEANED: "已清理",
  LEGACY: "遗留快照",
  CORRUPT: "清单损坏",
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** index;
  return `${value >= 10 || index === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[index]}`;
}

function statusTone(status: RecoveryEntry["status"]): "default" | "accent" | "gold" | "danger" | "success" {
  if (status === "READY") return "success";
  if (status === "PREPARING" || status === "ROLLING_BACK" || status === "LEGACY") return "gold";
  if (status === "FAILED_RECONCILED" || status === "CORRUPT") return "danger";
  return "default";
}

export function RecoverySection({ prepare }: { prepare: () => Promise<void> }) {
  const tr = useT();
  const locale = useLocale();
  const { toast } = useToast();
  const list = useApi<RecoveryListResponse>("/api/recovery");
  const [confirmation, setConfirmation] = React.useState<Confirmation | null>(null);
  const [busy, setBusy] = React.useState<string | null>(null);
  const inFlight = React.useRef(false);
  const entries = list.data?.items ?? [];

  const closeConfirmation = () => {
    if (!inFlight.current) setConfirmation(null);
  };

  async function run(key: string, action: () => Promise<void>, success?: { title: string; description?: string }) {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(key);
    try {
      await action();
      if (success) toast({ title: success.title, description: success.description, tone: "success" });
    } catch (cause) {
      toast({
        title: tr("操作失败"),
        description: cause instanceof Error ? cause.message : tr("请稍后再试。"),
        tone: "error",
      });
    } finally {
      inFlight.current = false;
      setBusy(null);
      setConfirmation(null);
    }
  }

  function togglePin(entry: RecoveryEntry) {
    const pinned = !entry.pinned;
    void run(`pin:${entry.recoveryId}`, async () => {
      const updated = await apiPatch<RecoveryEntry>(`/api/recovery/${encodeURIComponent(entry.recoveryId)}`, { pinned });
      list.setData(current => current
        ? { ...current, items: current.items.map(item => item.recoveryId === entry.recoveryId ? updated : item) }
        : { items: [updated] });
    }, {
      title: pinned ? tr("已固定恢复日志") : tr("已取消固定"),
      description: pinned ? tr("批量清理会跳过这条恢复日志。") : undefined,
    });
  }

  function rollback(entry: RecoveryEntry) {
    void run(`rollback:${entry.recoveryId}`, async () => {
      await prepare();
      const result = await apiPost<RecoveryRollbackResult>(`/api/recovery/${encodeURIComponent(entry.recoveryId)}/rollback`, { confirm: true });
      setWorkspaceRevision(result.workspaceRevision);
      notifyBackupRestored();
    }, {
      title: tr("回滚完成"),
      description: tr("书库与图片已回到选定的恢复点。"),
    });
  }

  function remove(entry: RecoveryEntry) {
    void run(`delete:${entry.recoveryId}`, async () => {
      await apiDelete(`/api/recovery/${encodeURIComponent(entry.recoveryId)}`, {
        abandon: entry.status === "READY" || entry.legacySnapshot,
      });
      await list.refresh();
    }, { title: tr("恢复日志已删除") });
  }

  async function pruneWithResult() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy("prune");
    try {
      const result = await apiPost<{ removed: number; freedBytes: number }>("/api/recovery/prune", {});
      await list.refresh();
      toast({
        title: tr("过期恢复日志已清理"),
        description: tr("已清理 {count} 条，释放 {bytes}。", { count: result.removed, bytes: formatBytes(result.freedBytes) }),
        tone: "success",
      });
    } catch (cause) {
      toast({ title: tr("操作失败"), description: cause instanceof Error ? cause.message : tr("请稍后再试。"), tone: "error" });
    } finally {
      inFlight.current = false;
      setBusy(null);
      setConfirmation(null);
    }
  }

  const confirm = confirmation?.kind === "rollback" ? confirmation.entry : null;
  const deleting = confirmation?.kind === "delete" ? confirmation.entry : null;

  return (
    <Card className="p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
            <RotateCcw className="size-3.5 text-ink-3" aria-hidden />
            {tr("恢复日志")}
          </h3>
          <p className="mt-1.5 text-[12px] leading-6 text-ink-2">
            {tr("整库恢复前会保存数据库与图片。可固定重要恢复点，或回滚、清理日志。")}
          </p>
        </div>
        <div className="ml-auto flex shrink-0 flex-wrap gap-2">
          <IconButton label={tr("刷新恢复日志")} disabled={Boolean(busy)} onClick={() => void list.refresh()}>
            <RefreshCw className="size-3.5" />
          </IconButton>
          <Button variant="ghost" size="sm" disabled={!entries.length || Boolean(busy)} onClick={() => setConfirmation({ kind: "prune" })}>
            {tr("清理过期")}
          </Button>
        </div>
      </div>

      {list.loading && !list.data ? (
        <div className="mt-3 space-y-2">
          <Skeleton className="h-20 w-full" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : list.error ? (
        <div role="alert" className="mt-3 rounded-md border border-danger/25 bg-danger/5 p-3 text-[12px] text-danger">
          <p>{tr("恢复日志加载失败：{error}", { error: list.error })}</p>
          <Button variant="ghost" size="sm" className="mt-2" onClick={() => void list.refresh()}>{tr("重试")}</Button>
        </div>
      ) : entries.length === 0 ? (
        <p className="mt-3 rounded-md border border-dashed border-line px-3 py-5 text-center text-[12px] text-ink-3">
          {tr("暂无恢复日志。完成一次整库恢复后，这里会出现可回滚的恢复点。")}
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-line/70">
          {entries.map(entry => {
            const active = ["PREPARING", "ROLLING_BACK"].includes(entry.status);
            const rollbackDisabled = !entry.canRollback || active || Boolean(busy);
            const rollbackHint = !entry.assetSafe
              ? tr("此恢复点没有资产安全日志，不能回滚")
              : entry.status !== "READY"
                ? tr("当前状态不可回滚")
                : tr("回滚到此恢复点");
            const createdAt = new Date(entry.createdAt);
            const time = Number.isFinite(createdAt.getTime())
              ? createdAt.toLocaleString(locale === "zh" ? "zh-CN" : "en-US")
              : entry.createdAt;
            return (
              <li key={entry.recoveryId} className="flex flex-col gap-3 py-3 @min-[640px]/settings:flex-row @min-[640px]/settings:items-start">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="break-all text-[12.5px] font-medium text-ink">{entry.sourceBackupName || entry.recoveryId}</span>
                    <Badge tone={statusTone(entry.status)}>{tr(STATUS_LABELS[entry.status])}</Badge>
                    {entry.pinned ? <Badge tone="accent">{tr("已固定")}</Badge> : null}
                    {!entry.assetSafe ? <Badge tone="gold">{entry.legacySnapshot ? tr("遗留裸快照") : tr("资产不安全")}</Badge> : null}
                  </div>
                  <p className="mt-1 text-[11px] leading-5 text-ink-3">
                    {time}{" · "}{tr("{count} 个资产 · 数据库 {bytes}", { count: entry.assetCount, bytes: formatBytes(entry.dbSizeBytes) })}
                    {entry.sourceSchema ? ` · ${tr("Schema v{version}", { version: entry.sourceSchema })}` : ""}
                  </p>
                  {entry.status === "CORRUPT" ? (
                    <p className="mt-1 flex items-center gap-1 text-[11px] text-danger">
                      <TriangleAlert className="size-3" aria-hidden />
                      {entry.corruptError?.code ?? tr("恢复日志无法使用")}
                    </p>
                  ) : null}
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  {!entry.legacySnapshot && entry.status !== "CORRUPT" ? (
                    <IconButton
                      label={entry.pinned ? tr("取消固定恢复日志") : tr("固定恢复日志")}
                      active={entry.pinned}
                      size="sm"
                      disabled={active || Boolean(busy)}
                      onClick={() => togglePin(entry)}
                    >
                      <Pin className="size-3.5" />
                    </IconButton>
                  ) : null}
                  <Button
                    variant="danger"
                    size="sm"
                    title={rollbackHint}
                    disabled={rollbackDisabled}
                    onClick={() => setConfirmation({ kind: "rollback", entry })}
                  >
                    {tr("回滚")}
                  </Button>
                  <IconButton
                    label={tr("删除恢复日志")}
                    size="sm"
                    disabled={!entry.canCleanup || active || Boolean(busy)}
                    onClick={() => setConfirmation({ kind: "delete", entry })}
                  >
                    <Trash2 className="size-3.5" />
                  </IconButton>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={Boolean(confirm)}
        danger
        loading={Boolean(busy)}
        title={tr("回滚到此恢复点")}
        confirmText={tr("回滚")}
        description={confirm
          ? tr("将用「{name}」替换当前书库与图片。当前状态会先保存到恢复目录，完成后页面回到书架。", { name: confirm.sourceBackupName || confirm.recoveryId })
          : undefined}
        onConfirm={() => { if (confirm) rollback(confirm); }}
        onClose={closeConfirmation}
      />

      <ConfirmDialog
        open={Boolean(deleting)}
        danger
        loading={Boolean(busy)}
        title={tr("删除恢复日志")}
        confirmText={tr("删除")}
        description={deleting
          ? deleting.pinned
            ? tr("这条日志已固定。删除后仍无法恢复，是否确认删除「{name}」？", { name: deleting.sourceBackupName || deleting.recoveryId })
            : tr("删除后无法恢复。是否确认删除「{name}」？", { name: deleting.sourceBackupName || deleting.recoveryId })
          : undefined}
        onConfirm={() => { if (deleting) remove(deleting); }}
        onClose={closeConfirmation}
      />

      <ConfirmDialog
        open={confirmation?.kind === "prune"}
        danger
        loading={Boolean(busy)}
        title={tr("清理过期恢复日志")}
        confirmText={tr("清理过期")}
        description={tr("会清理过期日志和已结束的旧日志；已固定、最新 3 条和最新一条可回滚日志始终保留。")}
        onConfirm={() => void pruneWithResult()}
        onClose={closeConfirmation}
      />
    </Card>
  );
}
