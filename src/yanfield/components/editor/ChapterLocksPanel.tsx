"use client";

import * as React from "react";
import { LockKeyhole, RotateCcw, Trash2 } from "lucide-react";
import { Badge, Button, Card, Spinner, useToast } from "@/components/ui/kit";
import { apiDelete, apiPatch, useApi } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { ChapterLockView } from "@/lib/types";

interface ChapterLocksPanelProps {
  chapterId: string;
  active: boolean;
}

export function ChapterLocksPanel({ chapterId, active }: ChapterLocksPanelProps) {
  const tr = useT();
  const { toast } = useToast();
  const locks = useApi<{ items: ChapterLockView[] }>(
    active && chapterId ? `/api/chapters/${chapterId}/locks` : null,
    [chapterId, active],
  );
  const [busy, setBusy] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!active) return;
    const refresh = () => void locks.refresh();
    window.addEventListener("yanfield:chapter-locks-changed", refresh);
    return () => window.removeEventListener("yanfield:chapter-locks-changed", refresh);
  }, [active, locks.refresh]);

  const items = locks.data?.items ?? [];
  const stale = items.filter((lock) => lock.status === "stale");

  async function unlock(lock: ChapterLockView): Promise<void> {
    if (busy) return;
    setBusy(lock.id);
    try {
      await apiDelete(`/api/chapters/${chapterId}/locks/${lock.id}`);
      toast({ title: tr("已解除锁定"), tone: "success" });
      await locks.refresh();
      window.dispatchEvent(new CustomEvent("yanfield:chapter-locks-changed"));
    } catch (error) {
      toast({
        title: tr("解除失败"),
        description: error instanceof Error ? error.message : tr("请稍后重试"),
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  }

  async function relock(lock: ChapterLockView): Promise<void> {
    if (busy) return;
    setBusy(lock.id);
    try {
      await apiPatch(`/api/chapters/${chapterId}/locks/${lock.id}`, { quote: lock.quote });
      toast({ title: tr("已重新锁定"), tone: "success" });
      await locks.refresh();
      window.dispatchEvent(new CustomEvent("yanfield:chapter-locks-changed"));
    } catch (error) {
      toast({
        title: tr("重新锁定失败"),
        description: error instanceof Error ? error.message : tr("请重新划选原句"),
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  }

  async function cleanup(): Promise<void> {
    if (busy || !stale.length) return;
    setBusy("cleanup");
    try {
      const result = await apiDelete<{ deleted: number }>(`/api/chapters/${chapterId}/locks?status=stale`);
      toast({ title: tr("已清理 {count} 条失效锁", { count: result.deleted }), tone: "success" });
      await locks.refresh();
      window.dispatchEvent(new CustomEvent("yanfield:chapter-locks-changed"));
    } catch (error) {
      toast({
        title: tr("清理失败"),
        description: error instanceof Error ? error.message : tr("请稍后重试"),
        tone: "error",
      });
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
            <LockKeyhole className="size-3.5 text-gold" aria-hidden />
            {tr("锁定金句")}
          </h3>
          <p className="mt-1 text-[11px] leading-5 text-ink-3">
            {tr("锁定句会逐字保留；AI 改写若破坏锁定句，会在写入前被拒绝。")}
          </p>
        </div>
        <Badge tone={stale.length ? "gold" : items.length ? "jade" : "default"}>{items.length}</Badge>
      </div>

      {locks.loading ? (
        <div className="flex items-center gap-2 py-2 text-[11px] text-ink-3"><Spinner size="sm" />{tr("正在读取锁定金句…")}</div>
      ) : locks.error ? (
        <p role="alert" className="rounded-md border border-danger/25 bg-danger/5 px-3 py-2 text-[11px] text-danger">{locks.error}</p>
      ) : items.length ? (
        <div className="space-y-2">
          {items.map((lock) => (
            <div key={lock.id} className="rounded-lg border border-line bg-surface p-2.5">
              <p className="whitespace-pre-wrap break-words font-serif text-[12.5px] leading-6 text-ink">「{lock.quote}」</p>
              <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                <Badge tone={lock.status === "active" ? "jade" : "gold"}>
                  {lock.status === "active" ? tr("生效中") : tr("已失效")}
                </Badge>
                {lock.ambiguous ? <span className="text-[10.5px] text-ink-3">{tr("第 {count} 处", { count: lock.occurrenceIndex + 1 })}</span> : null}
                {lock.paragraphIndex >= 0 ? <span className="text-[10.5px] text-ink-3">{tr("第 {count} 段", { count: lock.paragraphIndex + 1 })}</span> : null}
                {lock.status === "stale" ? (
                  <span className="text-[10.5px] text-ink-3">{tr("原文已改动，重新锁定或解锁后再继续。")}</span>
                ) : null}
                <div className="ml-auto flex items-center gap-1">
                  {lock.status === "stale" ? (
                    <Button size="sm" variant="ghost" icon={<RotateCcw className="size-3.5" />} loading={busy === lock.id} disabled={Boolean(busy)} onClick={() => void relock(lock)}>
                      {tr("重新锁定")}
                    </Button>
                  ) : null}
                  <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} loading={busy === lock.id} disabled={Boolean(busy)} onClick={() => void unlock(lock)}>
                    {tr("解锁")}
                  </Button>
                </div>
              </div>
            </div>
          ))}
          {stale.length ? (
            <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" />} loading={busy === "cleanup"} disabled={Boolean(busy)} onClick={() => void cleanup()}>
              {tr("清理失效锁")}
            </Button>
          ) : null}
        </div>
      ) : (
        <p className="rounded-md border border-dashed border-line bg-surface-2/40 px-3 py-3 text-[11px] leading-5 text-ink-3">
          {tr("在正文中划选一句，点选区工具条的「锁定金句」。")}
        </p>
      )}
    </Card>
  );
}
