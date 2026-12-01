"use client";

import * as React from "react";
import { Clock3, FolderOpen, Play } from "lucide-react";
import { Button, Card, Spinner, Switch, useToast } from "@/components/ui/kit";
import { apiPatch, apiPost, useApi } from "@/lib/client/api";
import { useLocale, useT } from "@/lib/i18n";
import type { BackupSchedule } from "@/lib/backup-schedule";

interface ScheduleResponse {
  schedule: BackupSchedule;
  nextRunAt: string | null;
  directory: string;
}

export function BackupScheduleSection() {
  const tr = useT();
  const locale = useLocale();
  const { toast } = useToast();
  const api = useApi<ScheduleResponse>("/api/backup/schedule");
  const [running, setRunning] = React.useState(false);
  const schedule = api.data?.schedule;

  const update = async (patch: Partial<BackupSchedule>) => {
    if (!schedule) return;
    try {
      const next = await apiPatch<ScheduleResponse>("/api/backup/schedule", patch);
      api.setData(next);
    } catch (cause) {
      toast({ title: tr("保存定时备份设置失败"), description: cause instanceof Error ? cause.message : tr("请稍后再试"), tone: "error" });
    }
  };

  const runNow = async () => {
    setRunning(true);
    try {
      const result = await apiPost<ScheduleResponse & { file?: string }>("/api/backup/schedule/run", { action: "run" });
      api.setData(result);
      toast({ title: tr("备份已生成"), description: result.file, tone: "success" });
    } catch (cause) {
      toast({ title: tr("备份失败"), description: cause instanceof Error ? cause.message : tr("请稍后再试"), tone: "error" });
    } finally {
      setRunning(false);
    }
  };

  const openFolder = async () => {
    try {
      await apiPost("/api/backup/schedule/run", { action: "open-folder" });
    } catch (cause) {
      toast({ title: tr("无法打开备份文件夹"), description: cause instanceof Error ? cause.message : tr("请稍后再试"), tone: "error" });
    }
  };

  if (!schedule) return null;
  return (
    <Card className="p-4">
      <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
        <Clock3 className="size-3.5 text-ink-3" aria-hidden />
        {tr("定时备份")}
      </h3>
      <p className="mt-1.5 text-[12px] leading-6 text-ink-2">
        {tr("按计划自动生成整库备份并保留最近若干份。定时备份不包含 API Key；完整迁移请使用上方的手动加密备份。")}
      </p>
      <div className="mt-3 space-y-3">
        <Switch checked={schedule.enabled} onChange={(checked) => void update({ enabled: checked })} label={tr("启用定时备份")} hint={tr("应用运行时每分钟检查一次计划")} />
        <div className="grid gap-3 @min-[640px]/settings:grid-cols-3">
          <label className="block text-[11.5px] text-ink-3">
            {tr("频率")}
            <select
              className="mt-1 h-9 w-full rounded-md border border-line bg-surface px-2 text-[12px] text-ink"
              value={schedule.frequency}
              onChange={(event) => void update({ frequency: event.target.value === "weekly" ? "weekly" : "daily" })}
            >
              <option value="daily">{tr("每天")}</option>
              <option value="weekly">{tr("每周")}</option>
            </select>
          </label>
          <label className="block text-[11.5px] text-ink-3">
            {tr("执行时间")}
            <input
              type="time"
              className="mt-1 h-9 w-full rounded-md border border-line bg-surface px-2 text-[12px] text-ink"
              value={schedule.time}
              onChange={(event) => void update({ time: event.target.value })}
            />
          </label>
          <label className="block text-[11.5px] text-ink-3">
            {tr("保留份数")}
            <select
              className="mt-1 h-9 w-full rounded-md border border-line bg-surface px-2 text-[12px] text-ink"
              value={schedule.retention}
              onChange={(event) => void update({ retention: Number(event.target.value) })}
            >
              {[3, 7, 14, 30].map((count) => <option key={count} value={count}>{tr("最近 {count} 份", { count })}</option>)}
            </select>
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" icon={running ? <Spinner size="sm" /> : <Play className="size-3.5" />} loading={running} onClick={() => void runNow()}>
            {tr("立即备份")}
          </Button>
          <Button variant="ghost" size="sm" icon={<FolderOpen className="size-3.5" />} onClick={() => void openFolder()}>
            {tr("打开备份文件夹")}
          </Button>
        </div>
        <p className="text-[10.5px] leading-5 text-ink-3">
          {schedule.lastRunAt
            ? tr("上次备份：{time}", { time: new Date(schedule.lastRunAt).toLocaleString(locale === "en" ? "en-US" : "zh-CN") })
            : tr("尚未执行过定时备份。")}
          {api.data?.nextRunAt ? ` · ${tr("下次：{time}", { time: new Date(api.data.nextRunAt).toLocaleString(locale === "en" ? "en-US" : "zh-CN") })}` : ""}
        </p>
        {api.error ? <p className="text-[11px] text-danger">{api.error}</p> : null}
      </div>
    </Card>
  );
}
