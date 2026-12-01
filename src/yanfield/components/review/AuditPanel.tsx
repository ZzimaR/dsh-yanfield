"use client";

import * as React from "react";
import { ClipboardCheck, Send, Square, Trash2 } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Select,
  Spinner,
  useToast,
  type BadgeTone,
} from "@/components/ui/kit";
import {
  ApiError,
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  streamAiAudit,
  useApi,
} from "@/lib/client/api";
import { handToAssistant } from "@/lib/editor/hand-off";
import { getYanfieldLocale, useT, type Translate } from "@/lib/i18n";
import { cn } from "@/lib/ui/cn";
import type {
  AuditFinding,
  AuditFindingKind,
  AuditFindingStatus,
  AuditReport,
  AuditSeverity,
  Chapter,
} from "@/lib/types";

interface AuditPanelProps {
  novelId: string;
  currentChapterId: string | null;
  chapters: Chapter[];
  flush: () => Promise<void>;
  onHandoff: () => void;
}

type AuditMode = "rules" | "model" | "hybrid";
type AuditScope = "chapter" | "book";

const SEVERITY_LABEL: Record<AuditSeverity, string> = {
  info: "提示",
  warning: "警告",
  critical: "严重",
};

const SEVERITY_TONE: Record<AuditSeverity, BadgeTone> = {
  info: "default",
  warning: "gold",
  critical: "danger",
};

const KIND_LABEL: Record<AuditFindingKind, string> = {
  continuity: "连续性",
  timeline: "时间线",
  foreshadow: "伏笔",
  spoiler: "剧透",
  setting: "设定",
  character: "角色",
};

const FINDING_STATUS_LABEL: Record<AuditFindingStatus, string> = {
  open: "待处理",
  resolved: "已解决",
  dismissed: "已忽略",
};

const REPORT_STATUS_LABEL: Record<AuditReport["status"], string> = {
  running: "运行中",
  complete: "已完成",
  partial: "部分完成",
  aborted: "已停止",
  error: "失败",
};

const REPORT_SOURCE_LABEL: Record<AuditReport["source"], string> = {
  rules: "规则",
  model: "模型",
  mixed: "混合",
};

function messageOf(error: unknown, tr: Translate): string {
  return error instanceof Error ? tr(error.message) : tr("操作失败，请稍后重试。");
}

function isRuleFinding(report: AuditReport, finding: AuditFinding): boolean {
  return report.source === "rules" || finding.id.startsWith("rule-");
}

function findingCopy(report: AuditReport, finding: AuditFinding, field: "title" | "detail" | "suggestion", tr: Translate): string {
  const value = finding[field];
  if (!isRuleFinding(report, finding)) return value;
  if (finding.code === "archive-conflict" && field === "detail") return value;
  if (finding.code === "reveal-before-chapter" && field === "detail") {
    return tr("“{name}”出现在第 {chapterOrder} 章，但计划从第 {revealAtChapter} 章开始揭示。", {
      name: finding.params.name,
      chapterOrder: finding.params.chapterOrder,
      revealAtChapter: finding.params.reveal,
    });
  }
  return tr(value);
}

function auditReference(report: AuditReport, finding: AuditFinding, tr: Translate): string {
  const evidence = finding.evidence.map((item, index) => [
    tr("证据 {index}", { index: index + 1 }),
    `${item.sourceTitle || item.sourceId}${item.chapterId ? ` · ${tr("章节")} ${item.chapterId}` : ""}`,
    item.quote,
  ].join("\n")).join("\n\n");
  const material = [
    `${tr("审计问题")}\n${findingCopy(report, finding, "title", tr)}`,
    `${tr("问题说明")}\n${findingCopy(report, finding, "detail", tr)}`,
    evidence,
    `${tr("修改建议")}\n${findingCopy(report, finding, "suggestion", tr)}`,
  ].filter(Boolean).join("\n\n");
  return material.length > 11_500 ? `${material.slice(0, 11_500)}\n${tr("（参考材料已截断）")}` : material;
}

export function AuditPanel({ novelId, currentChapterId, chapters, flush, onHandoff }: AuditPanelProps) {
  const tr = useT();
  const { toast } = useToast();
  const reportsApi = useApi<{ items: AuditReport[] }>(`/api/audit/reports?novelId=${encodeURIComponent(novelId)}`);
  const reports = reportsApi.data?.items ?? [];
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const selected = reports.find((report) => report.id === selectedId) ?? reports[0] ?? null;
  const [scope, setScope] = React.useState<AuditScope>(currentChapterId ? "chapter" : "book");
  const [mode, setMode] = React.useState<AuditMode>("rules");
  const [severity, setSeverity] = React.useState<"all" | AuditSeverity>("all");
  const [kind, setKind] = React.useState<"all" | AuditFindingKind>("all");
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState("");
  const [error, setError] = React.useState("");
  const [findingBusyId, setFindingBusyId] = React.useState<string | null>(null);
  const [deleteReport, setDeleteReport] = React.useState<AuditReport | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const abortRef = React.useRef<AbortController | null>(null);
  const aliveRef = React.useRef(true);

  React.useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  React.useEffect(() => {
    if (!currentChapterId) setScope("book");
  }, [currentChapterId]);

  const mergeReport = React.useCallback((report: AuditReport) => {
    if (!aliveRef.current) return;
    setSelectedId(report.id);
    reportsApi.setData((current) => {
      const items = current?.items ?? [];
      const existing = items.find((item) => item.id === report.id);
      if (report.status === "running" && existing && existing.status !== "running") return { items };
      return { items: [report, ...items.filter((item) => item.id !== report.id)] };
    });
  }, [reportsApi.setData]);

  const loadReport = React.useCallback(async (id: string) => {
    const report = await apiGet<AuditReport>(`/api/audit/reports/${encodeURIComponent(id)}?novelId=${encodeURIComponent(novelId)}`);
    if (aliveRef.current) mergeReport(report);
  }, [mergeReport, novelId]);

  async function runAudit(): Promise<void> {
    if (busy) return;
    if (scope === "chapter" && !currentChapterId) {
      toast({ title: tr("请先选择章节"), tone: "error" });
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setBusy(true);
    setError("");
    setProgress("");
    let runningId: string | null = null;
    const chapterId = scope === "chapter" ? currentChapterId : null;
    try {
      // Rule and model audits both read the saved manuscript, not the editor's local draft.
      await flush();
      if (controller.signal.aborted || !aliveRef.current) return;
      if (mode === "rules") {
        const report = await apiPost<AuditReport>("/api/audit/reports", {
          novelId,
          chapterId,
          title: tr("吃书体检"),
        });
        if (!aliveRef.current) return;
        mergeReport(report);
      } else {
        await streamAiAudit({ novelId, chapterId, mode, locale: getYanfieldLocale() }, {
          signal: controller.signal,
          onEvent: (event) => {
            if (!aliveRef.current) return;
            if (event.type === "audit-start") {
              runningId = event.reportId;
              setSelectedId(runningId);
              setProgress(tr("体检已启动…"));
              void loadReport(runningId).catch(() => undefined);
            } else if (event.type === "audit-progress") {
              setProgress(event.text);
            } else if (event.type === "audit-done") {
              mergeReport(event.report);
              setProgress("");
            } else if (event.type === "error") {
              setError(tr(event.message));
            }
          },
        });
      }
      if (aliveRef.current) void reportsApi.refresh();
    } catch (runError) {
      if (!aliveRef.current) return;
      if (controller.signal.aborted || (runError instanceof Error && runError.name === "AbortError")) {
        setProgress(tr("体检已停止。"));
      } else {
        const message = messageOf(runError, tr);
        setError(message);
        toast({ title: tr("体检失败"), description: message, tone: "error" });
      }
      if (runningId) void loadReport(runningId).catch(() => undefined);
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (aliveRef.current) setBusy(false);
    }
  }

  function stopAudit(): void {
    setProgress(tr("正在停止…"));
    abortRef.current?.abort();
  }

  async function setFindingStatus(finding: AuditFinding, status: AuditFindingStatus): Promise<void> {
    if (!selected || findingBusyId) return;
    setFindingBusyId(finding.id);
    try {
      const findings = selected.findings.map((item) => item.id === finding.id ? { ...item, status } : item);
      const updated = await apiPatch<AuditReport>(`/api/audit/reports/${encodeURIComponent(selected.id)}?novelId=${encodeURIComponent(novelId)}`, {
        findings,
        expectedUpdatedAt: selected.updatedAt,
      });
      reportsApi.setData((current) => ({
        items: (current?.items ?? []).map((item) => item.id === updated.id ? updated : item),
      }));
      toast({ title: status === "resolved" ? tr("问题已标记为解决") : tr("问题已标记为忽略"), tone: "success" });
    } catch (updateError) {
      if (updateError instanceof ApiError && updateError.status === 409) {
        await reportsApi.refresh();
        toast({ title: tr("保存冲突"), description: tr("报告已有新修改，已刷新，请核对后再标记。"), tone: "error" });
      } else {
        toast({ title: tr("操作失败"), description: messageOf(updateError, tr), tone: "error" });
      }
    } finally {
      setFindingBusyId(null);
    }
  }

  function sendFinding(finding: AuditFinding): void {
    if (!selected) return;
    const chapterId = finding.chapterId ?? selected.chapterId;
    const chapter = chapters.find((item) => item.id === chapterId);
    handToAssistant({
      reference: chapterId ? { type: "chapter", id: chapterId, label: chapter?.title ?? tr("当前章节") } : null,
      taskId: `audit:${selected.id}:${finding.id}`,
      taskLabel: tr("生成修改候选"),
      autoSend: false,
      prompt: tr("请针对以下审计问题给出可审阅的修改候选，说明依据与影响；先展示方案，不要自动改稿。"),
      scenePackText: auditReference(selected, finding, tr),
    });
    onHandoff();
  }

  async function confirmDeleteReport(): Promise<void> {
    if (!deleteReport || deleting) return;
    setDeleting(true);
    try {
      await apiDelete(`/api/audit/reports/${encodeURIComponent(deleteReport.id)}?novelId=${encodeURIComponent(novelId)}`);
      reportsApi.setData((current) => ({ items: (current?.items ?? []).filter((item) => item.id !== deleteReport.id) }));
      if (selectedId === deleteReport.id) setSelectedId(null);
      setDeleteReport(null);
      toast({ title: tr("报告已删除"), tone: "success" });
    } catch (deleteError) {
      toast({ title: tr("删除失败"), description: messageOf(deleteError, tr), tone: "error" });
    } finally {
      setDeleting(false);
    }
  }

  const findings = selected?.findings.filter((finding) =>
    (severity === "all" || finding.severity === severity)
    && (kind === "all" || finding.kind === kind),
  ) ?? [];
  const currentChapter = chapters.find((chapter) => chapter.id === currentChapterId);

  return (
    <div data-yf-layout="audit" className="@container/audit space-y-4 p-3 @min-[640px]/audit:p-4">
      <Card className="space-y-3 p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-[14px] font-semibold text-ink"><ClipboardCheck className="size-4 text-accent" aria-hidden />{tr("吃书体检")}</h3>
            <p className="mt-1 text-[12px] leading-relaxed text-ink-3">{tr("规则检查、模型检查与混合检查只生成问题清单，不会直接修改正文。")}</p>
          </div>
          <Button variant="ghost" size="sm" loading={reportsApi.loading} onClick={() => void reportsApi.refresh()}>{tr("刷新报告")}</Button>
        </div>
        <div className="grid gap-2.5 @min-[640px]/audit:grid-cols-2 @min-[900px]/audit:grid-cols-4">
          <Select
            label={tr("检查范围")}
            value={scope}
            onChange={(event) => setScope(event.target.value as AuditScope)}
            options={[
              { value: "chapter", label: currentChapter?.title ?? tr("当前章节"), disabled: !currentChapterId },
              { value: "book", label: tr("全书") },
            ]}
          />
          <Select
            label={tr("检查方式")}
            value={mode}
            onChange={(event) => setMode(event.target.value as AuditMode)}
            options={[
              { value: "rules", label: tr("规则审计") },
              { value: "model", label: tr("模型审计") },
              { value: "hybrid", label: tr("混合审计") },
            ]}
          />
          <div className="flex items-end gap-2 @min-[640px]/audit:col-span-2 @min-[900px]/audit:col-span-1">
            <Button className="flex-1" variant="primary" loading={busy} disabled={busy} onClick={() => void runAudit()}>
              {mode === "rules" ? <ClipboardCheck className="size-4" aria-hidden /> : <Send className="size-4" aria-hidden />}
              {tr("开始体检")}
            </Button>
            {busy && mode !== "rules" ? <Button variant="secondary" icon={<Square className="size-3.5" aria-hidden />} onClick={stopAudit}>{tr("停止")}</Button> : null}
          </div>
        </div>
        {progress ? <div role="status" className="flex items-center gap-2 rounded-md border border-line bg-surface-2 px-3 py-2 text-[12px] text-ink-2"><Spinner size="sm" />{progress}</div> : null}
        {error ? <p role="alert" className="rounded-md border border-danger/25 bg-danger/5 px-3 py-2 text-[12px] text-danger">{error}</p> : null}
        {reportsApi.error ? <p role="alert" className="text-[12px] text-danger">{reportsApi.error}</p> : null}
      </Card>

      {reports.length === 0 ? (
        <EmptyState
          icon={<ClipboardCheck className="size-5" />}
          title={tr("还没有体检报告")}
          description={tr("选择当前章或全书，运行一次体检后在这里查看证据与建议。")}
        />
      ) : (
        <div className="grid min-w-0 gap-4 @min-[760px]/audit:grid-cols-[270px_minmax(0,1fr)]">
          <Card className="p-2.5" >
            <h4 className="px-1 pb-2 text-[12px] font-medium text-ink-2">{tr("历史报告")}</h4>
            <div className="scroll-thin max-h-72 space-y-1 overflow-y-auto @min-[760px]/audit:max-h-[60vh]">
              {reports.map((report) => (
                <button
                  key={report.id}
                  type="button"
                  onClick={() => setSelectedId(report.id)}
                  className={cn(
                    "w-full rounded-md border px-2.5 py-2 text-left transition-colors",
                    selected?.id === report.id ? "border-accent/30 bg-accent-soft" : "border-transparent hover:bg-surface-2",
                  )}
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="min-w-0 truncate text-[12px] font-medium text-ink">{report.source === "rules" ? tr(report.title) : report.title}</span>
                    <Badge tone={report.status === "complete" ? "success" : report.status === "running" ? "accent" : report.status === "error" ? "danger" : "default"}>{tr(REPORT_STATUS_LABEL[report.status])}</Badge>
                  </span>
                  <span className="mt-1 block truncate text-[10.5px] text-ink-3">{tr(REPORT_SOURCE_LABEL[report.source])} · {tr("{count} 个问题", { count: report.findings.length })}</span>
                </button>
              ))}
            </div>
          </Card>

          {selected ? (
            <div className="min-w-0 space-y-3">
              <Card className="p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="break-words text-[14px] font-semibold text-ink">{selected.source === "rules" ? tr(selected.title) : selected.title}</h3>
                    <p className="mt-1 text-[11px] text-ink-3">{tr("{source} · {time}", { source: tr(REPORT_SOURCE_LABEL[selected.source]), time: new Date(selected.createdAt).toLocaleString(getYanfieldLocale() === "en" ? "en-US" : "zh-CN") })}</p>
                  </div>
                  <Button variant="ghost" size="sm" icon={<Trash2 className="size-3.5" />} onClick={() => setDeleteReport(selected)}>{tr("删除报告")}</Button>
                </div>
                {selected.summary ? <p className="mt-2 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-ink-2">{selected.summary}</p> : null}
                {selected.error ? <p className="mt-2 whitespace-pre-wrap break-words text-[12px] text-danger">{tr(selected.error)}</p> : null}
                <div className="mt-3 grid gap-2 @min-[640px]/audit:grid-cols-2">
                  <Select label={tr("严重度筛选")} value={severity} onChange={(event) => setSeverity(event.target.value as "all" | AuditSeverity)} options={[
                    { value: "all", label: tr("全部严重度") },
                    ...(Object.keys(SEVERITY_LABEL) as AuditSeverity[]).map((value) => ({ value, label: tr(SEVERITY_LABEL[value]) })),
                  ]} />
                  <Select label={tr("类别筛选")} value={kind} onChange={(event) => setKind(event.target.value as "all" | AuditFindingKind)} options={[
                    { value: "all", label: tr("全部类别") },
                    ...(Object.keys(KIND_LABEL) as AuditFindingKind[]).map((value) => ({ value, label: tr(KIND_LABEL[value]) })),
                  ]} />
                </div>
              </Card>

              {findings.length === 0 ? (
                <EmptyState title={tr("没有符合筛选条件的问题")} description={tr("可以调整严重度或类别筛选。")} className="py-10" />
              ) : (
                <div className="space-y-3">
                  {findings.map((finding) => {
                    const ruleFinding = isRuleFinding(selected, finding);
                    return (
                      <Card key={finding.id} className="min-w-0 p-3.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge tone={SEVERITY_TONE[finding.severity]}>{tr(SEVERITY_LABEL[finding.severity])}</Badge>
                          <Badge>{tr(KIND_LABEL[finding.kind])}</Badge>
                          <Badge tone={finding.status === "resolved" ? "success" : "default"}>{tr(FINDING_STATUS_LABEL[finding.status])}</Badge>
                          <span className="ml-auto text-[11px] tabular-nums text-ink-3">{tr("置信度 {value}%", { value: finding.confidence })}</span>
                        </div>
                        <h4 className="mt-2 break-words text-[13.5px] font-semibold text-ink">{findingCopy(selected, finding, "title", tr)}</h4>
                        <p className="mt-1.5 whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-ink-2">{findingCopy(selected, finding, "detail", tr)}</p>
                        <div className="mt-3 rounded-md border border-line bg-surface-2/60 p-2.5">
                          <p className="text-[11px] font-medium text-ink-2">{tr("修改建议")}</p>
                          <p className="mt-1 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-ink-2">{findingCopy(selected, finding, "suggestion", tr)}</p>
                        </div>
                        {finding.evidence.length ? (
                          <details className="mt-3 rounded-md border border-line px-2.5 py-2">
                            <summary className="cursor-pointer text-[11.5px] font-medium text-ink-2">{tr("证据（{count}）", { count: finding.evidence.length })}</summary>
                            <div className="mt-2 space-y-2">
                              {finding.evidence.map((evidence, index) => (
                                <div key={`${evidence.sourceId}:${index}`} className="min-w-0 rounded-sm bg-surface-2 p-2.5">
                                  <p className="break-words text-[10.5px] font-medium text-ink-3">{ruleFinding && !evidence.sourceTitle ? tr("档案") : evidence.sourceTitle || evidence.sourceId}</p>
                                  <blockquote className="mt-1 whitespace-pre-wrap break-words border-l-2 border-accent/30 pl-2.5 text-[12px] leading-relaxed text-ink-2">{evidence.quote}</blockquote>
                                </div>
                              ))}
                            </div>
                          </details>
                        ) : null}
                        <div className="mt-3 flex flex-wrap gap-2">
                          <Button size="sm" variant="primary" icon={<Send className="size-3.5" />} onClick={() => sendFinding(finding)}>{tr("生成修改候选")}</Button>
                          {finding.status !== "resolved" ? <Button size="sm" loading={findingBusyId === finding.id} onClick={() => void setFindingStatus(finding, "resolved")}>{tr("标记已解决")}</Button> : null}
                          {finding.status !== "dismissed" ? <Button size="sm" variant="ghost" loading={findingBusyId === finding.id} onClick={() => void setFindingStatus(finding, "dismissed")}>{tr("标记为忽略")}</Button> : null}
                          {finding.status !== "open" ? <Button size="sm" variant="ghost" loading={findingBusyId === finding.id} onClick={() => void setFindingStatus(finding, "open")}>{tr("重新打开")}</Button> : null}
                        </div>
                      </Card>
                    );
                  })}
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}

      <ConfirmDialog
        open={Boolean(deleteReport)}
        title={tr("删除这份体检报告？")}
        description={tr("报告与其中的问题状态将被永久删除，正文不会改变。")}
        confirmText={tr("删除报告")}
        danger
        loading={deleting}
        onClose={() => setDeleteReport(null)}
        onConfirm={() => void confirmDeleteReport()}
      />
    </div>
  );
}
