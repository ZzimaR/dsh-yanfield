"use client";

import * as React from "react";
import { Download, Fingerprint, RefreshCw, ShieldCheck, Trash2 } from "lucide-react";
import { Badge, Button, Card, ConfirmDialog, EmptyState, Select, Spinner, useToast } from "@/components/ui/kit";
import { apiDelete, apiGet, apiPost, useApi } from "@/lib/client/api";
import { useT, type Translate } from "@/lib/i18n";
import { formatDateTime } from "@/lib/ui/cn";
import type { Chapter, ProvenanceManifest } from "@/lib/types";
import { downloadReviewJson } from "./download";

interface ProvenancePanelProps {
  novelId: string;
  currentChapterId: string | null;
  chapters: Chapter[];
  flush: () => Promise<void>;
}

interface Verification {
  valid: boolean;
  count: number;
  brokenAt?: number;
}

function messageOf(error: unknown, tr: Translate): string {
  return error instanceof Error ? tr(error.message) : tr("操作失败，请稍后重试。");
}

export function ProvenancePanel({ novelId, currentChapterId, chapters, flush }: ProvenancePanelProps) {
  const tr = useT();
  const { toast } = useToast();
  const [chapterId, setChapterId] = React.useState<string | null>(currentChapterId ?? chapters[0]?.id ?? null);
  const [generating, setGenerating] = React.useState(false);
  const [exporting, setExporting] = React.useState(false);
  const [verifying, setVerifying] = React.useState(false);
  const [verification, setVerification] = React.useState<Verification | null>(null);
  const [verifyError, setVerifyError] = React.useState("");
  const [deleteEntry, setDeleteEntry] = React.useState<ProvenanceManifest | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const selectedChapter = chapters.find((chapter) => chapter.id === chapterId) ?? null;
  const manifestsApi = useApi<{ items: ProvenanceManifest[] }>(
    chapterId ? `/api/provenance?novelId=${encodeURIComponent(novelId)}&chapterId=${encodeURIComponent(chapterId)}` : null,
  );
  const entries = React.useMemo(
    () => [...(manifestsApi.data?.items ?? [])].sort((a, b) => a.sequence - b.sequence),
    [manifestsApi.data],
  );

  React.useEffect(() => {
    if (currentChapterId) setChapterId(currentChapterId);
  }, [currentChapterId]);

  React.useEffect(() => {
    if (!chapterId || !chapters.some((chapter) => chapter.id === chapterId)) setChapterId(chapters[0]?.id ?? null);
  }, [chapterId, chapters]);

  const verify = React.useCallback(async (silent = false) => {
    if (!chapterId) return;
    if (!silent) setVerifying(true);
    setVerifyError("");
    try {
      const result = await apiPost<Verification>("/api/provenance/verify", { novelId, chapterId });
      setVerification(result);
    } catch (verifyFailure) {
      setVerification(null);
      setVerifyError(messageOf(verifyFailure, tr));
      if (!silent) toast({ title: tr("验证失败"), description: messageOf(verifyFailure, tr), tone: "error" });
    } finally {
      if (!silent) setVerifying(false);
    }
  }, [chapterId, novelId, toast, tr]);

  React.useEffect(() => {
    setVerification(null);
    if (!chapterId) return;
    let cancelled = false;
    void apiPost<Verification>("/api/provenance/verify", { novelId, chapterId }).then((result) => {
      if (!cancelled) setVerification(result);
    }).catch((error) => {
      if (!cancelled) setVerifyError(messageOf(error, tr));
    });
    return () => { cancelled = true; };
  }, [chapterId, manifestsApi.data, novelId, tr]);

  async function generate(): Promise<void> {
    if (!chapterId || generating) return;
    setGenerating(true);
    try {
      // The editor owns unsaved prose. Save it before reading the selected chapter revision.
      await flush();
      const chapter = await apiGet<Chapter>(`/api/chapters/${encodeURIComponent(chapterId)}`);
      const created = await apiPost<ProvenanceManifest>("/api/provenance", {
        novelId,
        chapterId,
        expectedUpdatedAt: chapter.updatedAt,
      });
      manifestsApi.setData((current) => ({
        items: [...(current?.items ?? []).filter((item) => item.id !== created.id), created],
      }));
      await manifestsApi.refresh();
      toast({ title: tr("存证已生成"), description: tr("已为「{title}」记录第 {sequence} 条本地存证。", { title: chapter.title, sequence: created.sequence }), tone: "success" });
    } catch (generateError) {
      toast({ title: tr("存证生成失败"), description: messageOf(generateError, tr), tone: "error" });
    } finally {
      setGenerating(false);
    }
  }

  async function exportJson(): Promise<void> {
    if (!chapterId || exporting) return;
    setExporting(true);
    try {
      const params = new URLSearchParams({ novelId, chapterId });
      await downloadReviewJson(`/api/provenance/export?${params.toString()}`, `${selectedChapter?.title ?? "yanfield"}-provenance.json`);
      toast({ title: tr("存证 JSON 已导出"), tone: "success" });
    } catch (exportError) {
      toast({ title: tr("导出失败"), description: messageOf(exportError, tr), tone: "error" });
    } finally {
      setExporting(false);
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!deleteEntry || deleting) return;
    setDeleting(true);
    try {
      await apiDelete(`/api/provenance/${encodeURIComponent(deleteEntry.id)}?novelId=${encodeURIComponent(novelId)}`);
      manifestsApi.setData((current) => ({ items: (current?.items ?? []).filter((item) => item.id !== deleteEntry.id) }));
      setDeleteEntry(null);
      await manifestsApi.refresh();
      toast({ title: tr("存证记录已删除"), tone: "success" });
    } catch (deleteError) {
      toast({ title: tr("删除失败"), description: messageOf(deleteError, tr), tone: "error" });
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-4 p-3 sm:p-4">
      <Card className="border-gold/30 bg-gold/5 p-3.5">
        <p className="flex items-start gap-2 text-[12px] leading-relaxed text-ink-2">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-gold" aria-hidden />
          <span>{tr("本地完整性证据，不等于公证、可信时间戳或原创认证。它不证明作者身份、创作时间或权利归属。")}</span>
        </p>
      </Card>

      <Card className="space-y-3 p-3.5">
        <div className="grid gap-2.5 sm:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_auto_auto]">
          <Select
            label={tr("存证章节")}
            value={chapterId ?? ""}
            onChange={(event) => setChapterId(event.target.value || null)}
            placeholder={tr("请选择章节")}
            options={chapters.map((chapter) => ({ value: chapter.id, label: chapter.title }))}
          />
          <Button variant="primary" icon={<Fingerprint className="size-4" />} loading={generating} disabled={!chapterId || generating} onClick={() => void generate()}>{tr("生成本地存证")}</Button>
          <Button icon={<Download className="size-4" />} loading={exporting} disabled={!chapterId || exporting} onClick={() => void exportJson()}>{tr("导出 JSON")}</Button>
        </div>
        <p className="text-[11px] leading-relaxed text-ink-3">{tr("生成前会先保存当前编辑器草稿，再读取所选章节的已保存正文与版本时间。")}</p>
      </Card>

      {!chapterId ? (
        <EmptyState icon={<Fingerprint className="size-5" />} title={tr("请先选择章节")} description={tr("这部作品还没有可用于存证的章节。")} />
      ) : (
        <>
          <Card className="flex flex-wrap items-center justify-between gap-3 p-3.5">
            <div className="min-w-0">
              <h3 className="truncate text-[14px] font-semibold text-ink">{selectedChapter?.title ?? tr("未命名章节")}</h3>
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-ink-3">
                <span>{tr("{count} 条存证", { count: entries.length })}</span>
                {verifying ? <span className="inline-flex items-center gap-1"><Spinner size="sm" />{tr("正在验证…")}</span> : null}
                {!verifying && verification ? (
                  <Badge tone={verification.valid ? "success" : "danger"}>
                    {verification.valid ? tr("存证链完整") : tr("存证链在第 {sequence} 条断开", { sequence: verification.brokenAt ?? 0 })}
                  </Badge>
                ) : null}
              </div>
            </div>
            <Button size="sm" icon={<RefreshCw className="size-3.5" />} loading={verifying} onClick={() => void verify()}>{tr("重新验证")}</Button>
          </Card>
          {verifyError ? <p role="alert" className="text-[12px] text-danger">{verifyError}</p> : null}
          {manifestsApi.error ? <p role="alert" className="text-[12px] text-danger">{manifestsApi.error}</p> : null}

          {entries.length === 0 ? (
            <EmptyState icon={<Fingerprint className="size-5" />} title={tr("本章还没有存证")} description={tr("生成第一条存证后，这里会显示正文哈希与前后链接。")} />
          ) : (
            <ol className="space-y-3">
              {entries.map((entry) => (
                <li key={entry.id} className="relative pl-7">
                  <span className="absolute left-0 top-4 flex size-6 items-center justify-center rounded-full border border-line bg-surface text-[10px] tabular-nums text-ink-3">{entry.sequence}</span>
                  <Card className="min-w-0 p-3.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="text-[12.5px] font-medium text-ink">{tr("存证 #{sequence}", { sequence: entry.sequence })}</h4>
                        <p className="mt-1 text-[10.5px] text-ink-3">{formatDateTime(entry.createdAt)} · {tr("{words} 字", { words: entry.manifest.wordCount })}</p>
                      </div>
                      <Button variant="ghost" size="sm" icon={<Trash2 className="size-3.5" />} onClick={() => setDeleteEntry(entry)}>{tr("删除记录")}</Button>
                    </div>
                    <dl className="mt-3 space-y-2 text-[11px]">
                      <div>
                        <dt className="font-medium text-ink-3">{tr("正文哈希（SHA-256）")}</dt>
                        <dd><code className="mt-1 block break-all rounded-sm bg-surface-2 px-2 py-1.5 font-mono text-[10.5px] text-ink-2">{entry.contentHash}</code></dd>
                      </div>
                      <div>
                        <dt className="font-medium text-ink-3">{tr("前一条存证哈希")}</dt>
                        <dd><code className="mt-1 block break-all font-mono text-[10.5px] text-ink-3">{entry.previousHash ?? tr("链起点")}</code></dd>
                      </div>
                      <div>
                        <dt className="font-medium text-ink-3">{tr("本条清单哈希")}</dt>
                        <dd><code className="mt-1 block break-all font-mono text-[10.5px] text-ink-3">{entry.manifestHash}</code></dd>
                      </div>
                    </dl>
                    <details className="mt-3 border-t border-line pt-2">
                      <summary className="cursor-pointer text-[11px] font-medium text-ink-2">{tr("查看存证正文")}</summary>
                      <pre className="scroll-thin mt-2 max-h-52 overflow-auto whitespace-pre-wrap break-words rounded-sm bg-surface-2 p-2.5 text-[11px] leading-relaxed text-ink-2">{entry.contentText || tr("（空正文）")}</pre>
                    </details>
                  </Card>
                </li>
              ))}
            </ol>
          )}
        </>
      )}

      <ConfirmDialog
        open={Boolean(deleteEntry)}
        title={tr("删除这条存证记录？")}
        description={tr("只能删除最新一条存证；删除后无法撤销，正文不会改变。")}
        confirmText={tr("删除记录")}
        danger
        loading={deleting}
        onClose={() => setDeleteEntry(null)}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
