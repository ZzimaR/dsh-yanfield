"use client";

import * as React from "react";
import { Check, CornerDownRight, GitBranch, Plus, RefreshCw, Save, Send, Square, Trash2 } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  Dialog,
  EmptyState,
  Input,
  Segmented,
  Select,
  Spinner,
  Textarea,
  useToast,
  type BadgeTone,
} from "@/components/ui/kit";
import {
  ApiError,
  apiDelete,
  apiGet,
  apiPatch,
  apiPost,
  streamSandbox,
  useApi,
} from "@/lib/client/api";
import { handToAssistant } from "@/lib/editor/hand-off";
import type { SelectionInfo } from "@/lib/editor/types";
import { getYanfieldLocale, useT, type Translate } from "@/lib/i18n";
import { cn, formatDateTime } from "@/lib/ui/cn";
import type { Chapter, SandboxBranch, SandboxFailedParticipant, StorySandbox } from "@/lib/types";
import { branchReference, buildBranchTree, continueFromBranch, isAbortError } from "./helpers";

type SandboxMode = "model" | "roundtable";

interface SandboxPanelProps {
  novelId: string;
  currentChapterId: string | null;
  chapters: Chapter[];
  selection: SelectionInfo;
  flush: () => Promise<void>;
  initialMode: SandboxMode;
  onHandoff: () => void;
}

const SANDBOX_STATUS_LABEL: Record<StorySandbox["status"], string> = {
  draft: "草稿",
  running: "运行中",
  complete: "已完成",
  failed: "失败",
  aborted: "已停止",
};

const BRANCH_STATUS_LABEL: Record<SandboxBranch["status"], string> = {
  active: "活跃",
  selected: "已选中",
  discarded: "已丢弃",
};

const BRANCH_SOURCE_LABEL: Record<SandboxBranch["source"], string> = {
  model: "模型",
  roundtable: "编剧圆桌",
  manual: "手动",
};

function messageOf(error: unknown, tr: Translate): string {
  return error instanceof Error ? tr(error.message) : tr("操作失败，请稍后重试。");
}

function sandboxTone(status: StorySandbox["status"]): BadgeTone {
  if (status === "complete") return "success";
  if (status === "running") return "accent";
  if (status === "failed") return "danger";
  if (status === "aborted") return "default";
  return "gold";
}

function branchTone(status: SandboxBranch["status"]): BadgeTone {
  if (status === "selected") return "success";
  if (status === "discarded") return "default";
  return "jade";
}

function upsertSandbox(items: StorySandbox[], next: StorySandbox): StorySandbox[] {
  return [next, ...items.filter((item) => item.id !== next.id)]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

function upsertBranch(items: SandboxBranch[], next: SandboxBranch): SandboxBranch[] {
  const exists = items.some((item) => item.id === next.id);
  return exists ? items.map((item) => item.id === next.id ? next : item) : [...items, next];
}

interface BranchCardProps {
  branch: SandboxBranch;
  temporary: boolean;
  selected: boolean;
  busy: boolean;
  stale: boolean;
  onSelect: () => void;
  onSave: () => void;
  onContinue: () => void;
  onHandoff: () => void;
  onSelectStatus: () => void;
  onDiscard: () => void;
  onRestore: () => void;
}

function BranchCard({
  branch,
  temporary,
  selected,
  busy,
  stale,
  onSelect,
  onSave,
  onContinue,
  onHandoff,
  onSelectStatus,
  onDiscard,
  onRestore,
}: BranchCardProps) {
  const tr = useT();
  return (
    <Card
      className={cn(
        "min-w-0 p-3 transition-colors",
        selected && "border-accent/35 bg-accent-soft/35",
        branch.status === "discarded" && "opacity-75",
      )}
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          aria-pressed={selected}
          aria-label={tr("选择分支 {label}", { label: branch.label })}
          onClick={onSelect}
        >
          <span className="block break-words text-[13px] font-semibold text-ink">{branch.label}</span>
          <span className="mt-1 block break-words text-[10.5px] text-ink-3">
            {tr(BRANCH_SOURCE_LABEL[branch.source])} · {formatDateTime(branch.createdAt)}
          </span>
        </button>
        <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
          {temporary ? <Badge tone="gold">{tr("未保存")}</Badge> : <Badge tone={branchTone(branch.status)}>{tr(BRANCH_STATUS_LABEL[branch.status])}</Badge>}
          {selected ? <Badge tone="accent">{tr("正在查看")}</Badge> : null}
        </div>
      </div>

      <div className="mt-3 space-y-2.5">
        <div>
          <p className="text-[10.5px] font-medium text-ink-3">{tr("分支前提")}</p>
          <p className="mt-1 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-ink-2">{branch.premise || tr("暂无分支前提")}</p>
        </div>
        <div>
          <p className="text-[10.5px] font-medium text-ink-3">{tr("分支后果")}</p>
          {branch.consequences.length ? (
            <ul className="mt-1 list-disc space-y-1 pl-4 text-[12px] leading-relaxed text-ink-2">
              {branch.consequences.map((item, index) => <li key={`${index}:${item}`} className="break-words">{item}</li>)}
            </ul>
          ) : <p className="mt-1 text-[12px] text-ink-4">{tr("暂无后果")}</p>}
        </div>
        <div>
          <p className="text-[10.5px] font-medium text-ink-3">{tr("分支推荐")}</p>
          <p className="mt-1 whitespace-pre-wrap break-words text-[12px] leading-relaxed text-ink-2">{branch.recommendation || tr("暂无推荐")}</p>
        </div>
      </div>

      {stale ? <p role="alert" className="mt-3 rounded-md border border-gold/30 bg-gold/5 px-2.5 py-2 text-[11px] leading-5 text-gold">{tr("推演结果已过期，请重新推演后再保存。")}</p> : null}

      <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line pt-2.5">
        {temporary ? <Button size="sm" variant="primary" icon={<Save className="size-3.5" aria-hidden />} loading={busy} disabled={busy || stale} onClick={onSave}>{tr("保存分支")}</Button> : null}
        <Button size="sm" variant="secondary" icon={<CornerDownRight className="size-3.5" aria-hidden />} disabled={busy} onClick={onContinue}>{tr("从此分支继续")}</Button>
        <Button size="sm" variant="ghost" icon={<Send className="size-3.5" aria-hidden />} disabled={busy} onClick={onHandoff}>{tr("送入 Agent")}</Button>
        {!temporary && branch.status !== "selected" && branch.status !== "discarded" ? (
          <Button size="sm" variant="ghost" icon={<Check className="size-3.5" aria-hidden />} loading={busy} disabled={busy} onClick={onSelectStatus}>{tr("设为选中")}</Button>
        ) : null}
        {!temporary && branch.status === "discarded" ? (
          <Button size="sm" variant="ghost" loading={busy} disabled={busy} onClick={onRestore}>{tr("恢复分支")}</Button>
        ) : null}
        {!temporary && branch.status !== "discarded" ? (
          <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" aria-hidden />} disabled={busy} onClick={onDiscard}>{tr("丢弃分支")}</Button>
        ) : null}
      </div>
    </Card>
  );
}

export function SandboxPanel({ novelId, currentChapterId, chapters, selection, flush, initialMode, onHandoff }: SandboxPanelProps) {
  const tr = useT();
  const { toast } = useToast();
  const sandboxesApi = useApi<{ items: StorySandbox[] }>(`/api/sandboxes?novelId=${encodeURIComponent(novelId)}`);
  const sandboxes = sandboxesApi.data?.items ?? [];
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const sandbox = sandboxes.find((item) => item.id === selectedId) ?? sandboxes[0] ?? null;
  const sandboxId = sandbox?.id ?? null;
  const sandboxIdRef = React.useRef(sandboxId);
  sandboxIdRef.current = sandboxId;

  const branchesApi = useApi<{ items: SandboxBranch[] }>(
    sandboxId ? `/api/sandboxes/${encodeURIComponent(sandboxId)}/branches?novelId=${encodeURIComponent(novelId)}` : null,
  );
  const branches = React.useMemo(
    () => (branchesApi.data?.items ?? []).filter((branch) => branch.sandboxId === sandboxId),
    [branchesApi.data, sandboxId],
  );
  const branchTree = React.useMemo(() => buildBranchTree(branches), [branches]);

  const [mode, setMode] = React.useState<SandboxMode>(initialMode);
  const [title, setTitle] = React.useState("");
  const [prompt, setPrompt] = React.useState("");
  const [chapterId, setChapterId] = React.useState<string | null>(currentChapterId);
  const [parentId, setParentId] = React.useState<string | null>(null);
  const [temporaryBranches, setTemporaryBranches] = React.useState<SandboxBranch[]>([]);
  const [failedParticipants, setFailedParticipants] = React.useState<SandboxFailedParticipant[]>([]);
  const [viewedBranchKey, setViewedBranchKey] = React.useState<string | null>(null);
  const [generating, setGenerating] = React.useState(false);
  const [settingsBusy, setSettingsBusy] = React.useState(false);
  const [createBusy, setCreateBusy] = React.useState(false);
  const [branchBusyId, setBranchBusyId] = React.useState<string | null>(null);
  const [progress, setProgress] = React.useState("");
  const [error, setError] = React.useState("");
  const [createOpen, setCreateOpen] = React.useState(false);
  const [newTitle, setNewTitle] = React.useState("");
  const [newPrompt, setNewPrompt] = React.useState("");
  const [newChapterId, setNewChapterId] = React.useState<string | null>(currentChapterId);
  const [deleteTarget, setDeleteTarget] = React.useState<StorySandbox | null>(null);
  const [deleting, setDeleting] = React.useState(false);
  const [discardTarget, setDiscardTarget] = React.useState<SandboxBranch | null>(null);
  const [discardTemporaryOpen, setDiscardTemporaryOpen] = React.useState(false);
  const [pendingSandboxId, setPendingSandboxId] = React.useState<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const aliveRef = React.useRef(true);

  const dirty = Boolean(sandbox && (
    title !== sandbox.title
    || prompt !== sandbox.prompt
    || chapterId !== sandbox.chapterId
  ));
  const currentChapter = chapters.find((chapter) => chapter.id === currentChapterId) ?? null;
  const parentOptions = branches.filter((branch) => branch.status !== "discarded");
  const staleTemporary = temporaryBranches.some((branch) => (
    Boolean(branch.inputFingerprint && sandbox && sandbox.inputFingerprint !== branch.inputFingerprint)
  ));

  React.useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  React.useEffect(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setGenerating(false);
    setSettingsBusy(false);
    setBranchBusyId(null);
    setTemporaryBranches([]);
    setFailedParticipants([]);
    setViewedBranchKey(null);
    setParentId(null);
    setProgress("");
    setError("");
  }, [sandboxId]);

  React.useEffect(() => {
    if (!sandbox) {
      setTitle("");
      setPrompt("");
      setChapterId(currentChapterId);
      return;
    }
    setTitle(sandbox.title);
    setPrompt(sandbox.prompt);
    setChapterId(sandbox.chapterId);
    // Only reset the form when the author switches records, not on every server refresh.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sandboxId]);

  React.useEffect(() => {
    if (parentId && !branches.some((branch) => branch.id === parentId && branch.status !== "discarded")) setParentId(null);
  }, [branches, parentId]);

  const mergeSandbox = React.useCallback((next: StorySandbox) => {
    if (!aliveRef.current) return;
    sandboxesApi.setData((current) => ({ items: upsertSandbox(current?.items ?? [], next) }));
  }, [sandboxesApi.setData]);

  const branchesRefreshRef = React.useRef(branchesApi.refresh);
  branchesRefreshRef.current = branchesApi.refresh;
  const refreshAll = React.useCallback(async () => {
    await Promise.all([
      sandboxesApi.refresh(),
      sandboxIdRef.current ? branchesRefreshRef.current() : Promise.resolve(),
    ]);
  }, [sandboxesApi.refresh]);

  const reportError = React.useCallback(async (cause: unknown, title: string) => {
    if (!aliveRef.current) return;
    if (cause instanceof ApiError && cause.status === 409) {
      await refreshAll();
      if (!aliveRef.current) return;
      toast({
        title: tr("保存冲突"),
        description: tr("沙盘或分支已有新修改，已刷新，请核对后再保存。"),
        tone: "error",
      });
      return;
    }
    toast({ title, description: messageOf(cause, tr), tone: "error" });
  }, [refreshAll, toast, tr]);

  function switchSandbox(id: string): void {
    if (id === sandboxId) return;
    abortRef.current?.abort();
    setSelectedId(id);
  }

  function requestSandboxSwitch(id: string): void {
    if (id === sandboxId) return;
    if (dirty) setPendingSandboxId(id);
    else switchSandbox(id);
  }

  function openCreate(): void {
    setNewTitle("");
    setNewPrompt(selection.empty ? "" : selection.text.slice(0, 12000));
    setNewChapterId(currentChapterId ?? sandbox?.chapterId ?? null);
    setCreateOpen(true);
  }

  async function createSandbox(): Promise<void> {
    if (createBusy) return;
    if (!newTitle.trim() || !newPrompt.trim()) {
      toast({ title: tr("请填写沙盘标题和剧情问题"), tone: "error" });
      return;
    }
    setCreateBusy(true);
    try {
      const created = await apiPost<StorySandbox>("/api/sandboxes", {
        novelId,
        title: newTitle.trim(),
        prompt: newPrompt.trim(),
        chapterId: newChapterId || null,
      });
      if (!aliveRef.current) return;
      mergeSandbox(created);
      setSelectedId(created.id);
      setCreateOpen(false);
      toast({ title: tr("沙盘已创建"), tone: "success" });
    } catch (cause) {
      await reportError(cause, tr("创建失败"));
    } finally {
      if (aliveRef.current) setCreateBusy(false);
    }
  }

  async function saveSettings(): Promise<StorySandbox | null> {
    if (!sandbox || settingsBusy) return null;
    if (!title.trim() || !prompt.trim()) {
      toast({ title: tr("请填写沙盘标题和剧情问题"), tone: "error" });
      return null;
    }
    if (!dirty) return sandbox;
    const target = sandbox;
    setSettingsBusy(true);
    try {
      const updated = await apiPatch<StorySandbox>(`/api/sandboxes/${encodeURIComponent(target.id)}?novelId=${encodeURIComponent(novelId)}`, {
        title: title.trim(),
        prompt: prompt.trim(),
        chapterId,
        expectedUpdatedAt: target.updatedAt,
      });
      if (!aliveRef.current || sandboxIdRef.current !== target.id) return null;
      mergeSandbox(updated);
      setTitle(updated.title);
      setPrompt(updated.prompt);
      setChapterId(updated.chapterId);
      toast({ title: tr("沙盘设置已保存"), tone: "success" });
      return updated;
    } catch (cause) {
      if (aliveRef.current && sandboxIdRef.current === target.id) await reportError(cause, tr("保存失败"));
      return null;
    } finally {
      if (aliveRef.current && sandboxIdRef.current === target.id) setSettingsBusy(false);
    }
  }

  async function generate(retryRoles?: string[]): Promise<void> {
    if (!sandbox || generating) return;
    const target = sandbox;
    const controller = new AbortController();
    abortRef.current = controller;
    setGenerating(true);
    setError("");
    if (!retryRoles?.length) setFailedParticipants([]);
    setProgress(tr("正在准备推演…"));
    try {
      await flush();
      if (!aliveRef.current) return;
      if (controller.signal.aborted) {
        setProgress("");
        toast({ title: tr("推演已停止"), tone: "default" });
        return;
      }
      const current = await saveSettings();
      if (!aliveRef.current) return;
      if (!current) {
        setProgress("");
        return;
      }
      if (controller.signal.aborted) {
        setProgress("");
        toast({ title: tr("推演已停止"), tone: "default" });
        return;
      }
      const latest = await apiGet<StorySandbox>(
        `/api/sandboxes/${encodeURIComponent(current.id)}?novelId=${encodeURIComponent(novelId)}`,
      );
      if (!aliveRef.current) return;
      if (controller.signal.aborted) {
        setProgress("");
        toast({ title: tr("推演已停止"), tone: "default" });
        return;
      }
      if (latest.updatedAt !== current.updatedAt) {
        throw new ApiError(tr("沙盘已有新修改，请刷新后重试。"), 409);
      }
      if (sandboxIdRef.current !== target.id) return;
      mergeSandbox(latest);
      if (!retryRoles?.length) setTemporaryBranches([]);
      if (!retryRoles?.length) setViewedBranchKey(null);
      await streamSandbox({ novelId, sandboxId: current.id, mode, locale: getYanfieldLocale(), expectedUpdatedAt: current.updatedAt, roles: retryRoles }, {
        signal: controller.signal,
        onEvent: (event) => {
          if (!aliveRef.current || controller.signal.aborted) return;
          if (event.type === "sandbox-start") {
            setProgress(mode === "roundtable" ? tr("主编、写手与设定编辑正在分别推演…") : tr("正在探索可能的剧情走向…"));
          } else if (event.type === "sandbox-progress") {
            setProgress(mode === "roundtable" ? tr("主编、写手与设定编辑正在分别推演…") : tr("正在探索可能的剧情走向…"));
          } else if (event.type === "sandbox-done") {
            mergeSandbox(event.sandbox);
            if (retryRoles?.length) {
              setTemporaryBranches((current) => {
                const labels = new Set(event.branches.map((branch) => branch.label));
                return [...current.filter((branch) => !labels.has(branch.label)), ...event.branches];
              });
              setFailedParticipants((current) => {
                const retried = new Set(retryRoles);
                return [...current.filter((item) => !retried.has(item.role)), ...event.failedParticipants];
              });
            } else {
              setTemporaryBranches(event.branches);
              setFailedParticipants(event.failedParticipants);
            }
            if (event.branches[0]) setViewedBranchKey(`temporary:${event.branches[0].id}`);
            setProgress("");
            if (event.failedParticipants.length) {
              toast({ title: tr("{count} 位角色生成失败", { count: event.failedParticipants.length }), tone: "error" });
            } else if (event.branches.length) {
              toast({ title: tr("已生成 {count} 条临时分支", { count: event.branches.length }), tone: "success" });
            }
          } else if (event.type === "error") {
            setError(tr(event.message));
            setProgress("");
          }
        },
      });
    } catch (cause) {
      if (!aliveRef.current || sandboxIdRef.current !== target.id) return;
      if (controller.signal.aborted || isAbortError(cause)) {
        setProgress("");
        toast({ title: tr("推演已停止"), tone: "default" });
      } else {
        const message = messageOf(cause, tr);
        setError(message);
        setProgress("");
        await reportError(cause, tr("推演失败"));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (aliveRef.current && sandboxIdRef.current === target.id) {
        setGenerating(false);
        if (controller.signal.aborted) await refreshAll();
      }
    }
  }

  function stopGeneration(): void {
    setProgress(tr("正在停止…"));
    abortRef.current?.abort();
  }

  function appendSelection(): void {
    if (selection.empty) return;
    const separator = prompt.trim() ? "\n\n" : "";
    const combined = `${prompt}${separator}${selection.text}`;
    if (combined.length > 12000) toast({ title: tr("剧情问题最多 12000 字，超出部分未加入。"), tone: "error" });
    setPrompt(combined.slice(0, 12000));
  }

  async function saveBranch(branch: SandboxBranch): Promise<void> {
    if (!sandbox || branchBusyId) return;
    if (branch.inputFingerprint && sandbox.inputFingerprint !== branch.inputFingerprint) {
      toast({ title: tr("推演结果已过期，请重新推演后再保存。"), tone: "error" });
      return;
    }
    const target = sandbox;
    setBranchBusyId(branch.id);
    try {
      const saved = await apiPost<SandboxBranch>(`/api/sandboxes/${encodeURIComponent(target.id)}/branches?novelId=${encodeURIComponent(novelId)}`, {
        parentId,
        label: branch.label,
        premise: branch.premise,
        consequences: branch.consequences,
        recommendation: branch.recommendation,
        status: "active",
        source: branch.source,
        inputFingerprint: branch.inputFingerprint || target.inputFingerprint,
        expectedUpdatedAt: target.updatedAt,
      });
      if (!aliveRef.current || sandboxIdRef.current !== target.id) return;
      branchesApi.setData((current) => ({ items: upsertBranch(current?.items ?? [], saved) }));
      setTemporaryBranches((current) => current.filter((item) => item.id !== branch.id));
      setViewedBranchKey(`saved:${saved.id}`);
      toast({ title: tr("分支已保存"), description: tr("分支已保存，可继续从此分支推演。"), tone: "success" });
    } catch (cause) {
      if (aliveRef.current && sandboxIdRef.current === target.id) await reportError(cause, tr("保存失败"));
    } finally {
      if (aliveRef.current) setBranchBusyId((current) => current === branch.id ? null : current);
    }
  }

  async function updateBranchStatus(branch: SandboxBranch, status: SandboxBranch["status"]): Promise<void> {
    if (!sandbox || branchBusyId) return;
    const targetSandbox = sandbox;
    setBranchBusyId(branch.id);
    try {
      const updated = await apiPatch<SandboxBranch>(`/api/sandbox-branches/${encodeURIComponent(branch.id)}?novelId=${encodeURIComponent(novelId)}`, {
        status,
        expectedUpdatedAt: branch.updatedAt,
      });
      if (!aliveRef.current || sandboxIdRef.current !== targetSandbox.id) return;
      branchesApi.setData((current) => ({
        items: (current?.items ?? []).map((item) => {
          if (item.id === updated.id) return updated;
          if (status === "selected" && item.sandboxId === updated.sandboxId && item.status === "selected") return { ...item, status: "active" };
          return item;
        }),
      }));
      setDiscardTarget(null);
      toast({
        title: status === "selected" ? tr("分支已设为选中") : status === "discarded" ? tr("分支已丢弃") : tr("分支已恢复"),
        tone: "success",
      });
      void branchesApi.refresh();
    } catch (cause) {
      if (!aliveRef.current || sandboxIdRef.current !== targetSandbox.id) return;
      if (cause instanceof ApiError && cause.status === 409) setDiscardTarget(null);
      await reportError(cause, tr("更新失败"));
    } finally {
      if (aliveRef.current) setBranchBusyId((current) => current === branch.id ? null : current);
    }
  }

  function continueBranch(branch: SandboxBranch, temporary: boolean): void {
    const next = continueFromBranch(prompt, branch, tr);
    setPrompt(next.prompt);
    setParentId(!temporary && branch.status !== "discarded" ? next.parentId : null);
    setError("");
    toast({
      title: tr("已把「{label}」的分支上下文填入剧情问题。", { label: branch.label }),
      description: next.truncated ? tr("分支材料较长，提问已截断到 12000 字。") : undefined,
    });
  }

  async function handoffBranch(branch: SandboxBranch): Promise<void> {
    if (!sandbox || branchBusyId) return;
    const target = sandbox;
    setBranchBusyId(branch.id);
    try {
      await flush();
      if (!aliveRef.current || sandboxIdRef.current !== target.id) return;
      const referenceChapterId = target.chapterId ?? currentChapterId;
      const referenceChapter = chapters.find((chapter) => chapter.id === referenceChapterId);
      handToAssistant({
        reference: referenceChapterId
          ? { type: "chapter", id: referenceChapterId, label: referenceChapter?.title ?? tr("当前章节") }
          : null,
        taskId: `sandbox:${target.id}:${branch.id}`,
        taskLabel: tr("剧情分支候选"),
        prompt: tr("请基于以下剧情分支给出可审阅的写作候选，说明依据与影响；先展示方案，不要自动改稿。"),
        scenePackText: branchReference(branch, tr),
        autoSend: false,
      });
      toast({ title: tr("已送入 Agent 候选；助手不会自动改稿。"), tone: "success" });
      onHandoff();
    } catch (cause) {
      if (aliveRef.current && sandboxIdRef.current === target.id) await reportError(cause, tr("无法交给助手"));
    } finally {
      if (aliveRef.current) setBranchBusyId((current) => current === branch.id ? null : current);
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!deleteTarget || deleting) return;
    const target = deleteTarget;
    setDeleting(true);
    try {
      const latest = await apiGet<StorySandbox>(
        `/api/sandboxes/${encodeURIComponent(target.id)}?novelId=${encodeURIComponent(novelId)}&expectedUpdatedAt=${encodeURIComponent(target.updatedAt)}`,
      );
      if (latest.updatedAt !== target.updatedAt) throw new ApiError(tr("沙盘已有新修改，请刷新后重试。"), 409);
      await apiDelete(`/api/sandboxes/${encodeURIComponent(target.id)}?novelId=${encodeURIComponent(novelId)}`, {
        expectedUpdatedAt: target.updatedAt,
      });
      if (!aliveRef.current) return;
      sandboxesApi.setData((current) => ({ items: (current?.items ?? []).filter((item) => item.id !== target.id) }));
      if (sandboxIdRef.current === target.id) setSelectedId(null);
      setDeleteTarget(null);
      toast({ title: tr("沙盘已删除"), tone: "success" });
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 409) setDeleteTarget(null);
      await reportError(cause, tr("删除失败"));
    } finally {
      if (aliveRef.current) setDeleting(false);
    }
  }

  const renderBranch = (branch: SandboxBranch, temporary: boolean) => {
    const key = `${temporary ? "temporary" : "saved"}:${branch.id}`;
    return (
      <BranchCard
        key={key}
        branch={branch}
        temporary={temporary}
        selected={viewedBranchKey === key}
        busy={branchBusyId === branch.id}
        stale={temporary && staleTemporary}
        onSelect={() => setViewedBranchKey(key)}
        onSave={() => void saveBranch(branch)}
        onContinue={() => continueBranch(branch, temporary)}
        onHandoff={() => void handoffBranch(branch)}
        onSelectStatus={() => void updateBranchStatus(branch, "selected")}
        onDiscard={() => setDiscardTarget(branch)}
        onRestore={() => void updateBranchStatus(branch, "active")}
      />
    );
  };

  const renderTree = (nodes: ReturnType<typeof buildBranchTree>, nested = false): React.ReactNode => nodes.map((node) => (
    <div key={node.branch.id} className={cn("min-w-0", nested && "border-l border-line pl-3")}>
      {renderBranch(node.branch, false)}
      {node.children.length ? <div className="mt-3 space-y-3">{renderTree(node.children, true)}</div> : null}
    </div>
  ));

  return (
    <div className="@container/sandbox min-w-0 space-y-4 p-3 sm:p-4">
      <Card className="p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-[14px] font-semibold text-ink"><GitBranch className="size-4 text-accent" aria-hidden />{mode === "roundtable" ? tr("编剧圆桌") : tr("剧情沙盘")}</h3>
            <p className="mt-1 max-w-3xl break-words text-[11.5px] leading-5 text-ink-3">
              {mode === "roundtable"
                ? tr("圆桌会邀请主编、写手与设定编辑分别推演；结果仍需你逐条保存。")
                : tr("用同一段剧情问题比较不同走向；生成结果先保留为临时分支，由你决定是否保存。")}
            </p>
          </div>
          <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" aria-hidden />} loading={sandboxesApi.loading} disabled={generating} onClick={() => void sandboxesApi.refresh()}>{tr("刷新沙盘")}</Button>
        </div>
      </Card>

      {sandboxesApi.error ? <p role="alert" className="text-[12px] text-danger">{sandboxesApi.error}</p> : null}

      {!sandbox && !sandboxesApi.loading ? (
        <EmptyState
          icon={<GitBranch className="size-5" />}
          title={tr("还没有沙盘")}
          description={tr("先创建一个沙盘，再输入剧情问题。")}
          action={<Button variant="primary" icon={<Plus className="size-4" aria-hidden />} onClick={openCreate}>{tr("新建沙盘")}</Button>}
        />
      ) : (
        <div className="grid min-w-0 gap-4 @min-[900px]/sandbox:grid-cols-[280px_minmax(0,1fr)]">
          <Card className="min-w-0 p-2.5">
            <div className="flex items-center justify-between gap-2 px-1 pb-2">
              <h4 className="text-[12px] font-medium text-ink-2">{tr("沙盘列表")}</h4>
              <Button size="sm" variant="ghost" icon={<Plus className="size-3.5" aria-hidden />} onClick={openCreate}>{tr("新建沙盘")}</Button>
            </div>
            {sandboxesApi.loading && !sandboxes.length ? <div className="flex justify-center py-6"><Spinner size="sm" /></div> : null}
            <div className="scroll-thin max-h-[52vh] space-y-1 overflow-y-auto @min-[900px]/sandbox:max-h-[68vh]">
              {sandboxes.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => requestSandboxSwitch(item.id)}
                  className={cn(
                    "w-full rounded-md border px-2.5 py-2 text-left transition-colors",
                    item.id === sandboxId ? "border-accent/30 bg-accent-soft" : "border-transparent hover:bg-surface-2",
                  )}
                >
                  <span className="flex min-w-0 items-start justify-between gap-2">
                    <span className="min-w-0 break-words text-[12px] font-medium text-ink">{item.title}</span>
                    <Badge tone={sandboxTone(item.status)} className="shrink-0">{tr(SANDBOX_STATUS_LABEL[item.status])}</Badge>
                  </span>
                  <span className="mt-1 block truncate text-[10px] text-ink-3">{formatDateTime(item.updatedAt)}</span>
                </button>
              ))}
            </div>
          </Card>

          {sandbox ? (
            <div className="min-w-0 space-y-4">
              <Card className="min-w-0 space-y-3 p-3.5">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="break-words text-[14px] font-semibold text-ink">{tr("沙盘设置")}</h3>
                    <p className="mt-1 break-words text-[10.5px] leading-5 text-ink-3">
                      {currentChapter ? `${tr("当前章节")}：${currentChapter.title}` : tr("可关联一章，让推演读取已保存正文与前文。")}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {dirty ? <Badge tone="gold">{tr("有未保存设置")}</Badge> : null}
                    <Button size="sm" variant="ghost" icon={<Trash2 className="size-3.5" aria-hidden />} disabled={generating || deleting} onClick={() => setDeleteTarget(sandbox)}>{tr("删除沙盘")}</Button>
                  </div>
                </div>
                <div className="grid gap-2.5 @min-[520px]/sandbox:grid-cols-2">
                  <Input label={tr("沙盘标题")} value={title} maxLength={120} disabled={generating} onChange={(event) => setTitle(event.target.value)} />
                  <Select
                    label={tr("关联章节")}
                    value={chapterId ?? ""}
                    disabled={generating}
                    onChange={(event) => setChapterId(event.target.value || null)}
                    options={[
                      { value: "", label: tr("不关联章节") },
                      ...chapters.map((chapter) => ({ value: chapter.id, label: chapter.title })),
                    ]}
                  />
                </div>
                <Textarea
                  label={tr("剧情问题")}
                  value={prompt}
                  maxLength={12000}
                  disabled={generating}
                  className="min-h-36"
                  placeholder={tr("描述想要比较的剧情走向、冲突或抉择")}
                  hint={tr("最多 {count} 字", { count: 12000 })}
                  onChange={(event) => setPrompt(event.target.value)}
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button size="sm" variant="ghost" icon={<CornerDownRight className="size-3.5" aria-hidden />} disabled={selection.empty || generating} onClick={appendSelection}>
                    {selection.empty ? tr("当前没有编辑器选区") : tr("引用当前选区（{count} 字）", { count: selection.text.length })}
                  </Button>
                  <Button size="sm" variant="secondary" icon={<Save className="size-3.5" aria-hidden />} loading={settingsBusy} disabled={!dirty || generating} onClick={() => void saveSettings()}>{tr("保存设置")}</Button>
                </div>
                <div className="grid gap-2.5 @min-[600px]/sandbox:grid-cols-[220px_minmax(0,1fr)]">
                  <div>
                    <p className="mb-1.5 text-[12px] font-medium text-ink-2">{tr("生成方式")}</p>
                    <Segmented
                      className={cn("w-full [&>button]:flex-1", generating && "pointer-events-none opacity-60")}
                      value={mode}
                      onChange={(value) => { if (!generating) setMode(value as SandboxMode) }}
                      options={[
                        { value: "model", label: tr("模型推演") },
                        { value: "roundtable", label: tr("圆桌推演") },
                      ]}
                    />
                  </div>
                  <Select
                    label={tr("父分支")}
                    value={parentId ?? ""}
                    onChange={(event) => setParentId(event.target.value || null)}
                    hint={tr("保存后的新分支会挂在所选父分支下。")}
                    options={[
                      { value: "", label: tr("无父分支") },
                      ...parentOptions.map((branch) => ({ value: branch.id, label: branch.label })),
                    ]}
                  />
                </div>
                <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
                  {generating ? (
                    <Button size="sm" variant="danger" icon={<Square className="size-3.5" aria-hidden />} onClick={stopGeneration}>{tr("停止")}</Button>
                  ) : (
                    <Button size="sm" variant="primary" icon={<GitBranch className="size-3.5" aria-hidden />} disabled={!title.trim() || !prompt.trim()} onClick={() => void generate()}>{tr("开始推演")}</Button>
                  )}
                  {progress ? <span role="status" className="flex min-w-0 items-center gap-2 text-[11px] text-ink-3">{generating ? <Spinner size="sm" /> : null}<span className="break-words">{progress}</span></span> : null}
                </div>
                {error ? <p role="alert" className="whitespace-pre-wrap break-words rounded-md border border-danger/25 bg-danger/5 px-3 py-2 text-[11.5px] text-danger">{error}</p> : null}
                {sandbox.error && !generating ? <p className="whitespace-pre-wrap break-words text-[11px] text-danger">{tr(sandbox.error)}</p> : null}
              </Card>

              <section className="min-w-0 space-y-2.5" aria-labelledby="sandbox-temporary-title">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 id="sandbox-temporary-title" className="text-[13px] font-semibold text-ink">{tr("本次推演（未保存）")}</h4>
                    <p className="mt-1 break-words text-[10.5px] leading-5 text-ink-3">{tr("临时分支只有点击“保存分支”后才会写入；切换沙盘或关闭工作台会清空。")}</p>
                  </div>
                  {temporaryBranches.length ? <Button size="sm" variant="ghost" onClick={() => setDiscardTemporaryOpen(true)}>{tr("丢弃本次结果")}</Button> : null}
                </div>
                {failedParticipants.length ? (
                  <div role="alert" className="rounded-md border border-danger/25 bg-danger/5 px-3 py-2 text-[11.5px] leading-5 text-ink-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-danger">{tr("{count} 位角色生成失败", { count: failedParticipants.length })}</span>
                      {failedParticipants.some((item) => item.retryable) && !generating ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={<RefreshCw className="size-3.5" aria-hidden />}
                          onClick={() => void generate(failedParticipants.filter((item) => item.retryable).map((item) => item.role))}
                        >
                          {tr("重试失败角色")}
                        </Button>
                      ) : null}
                    </div>
                    <ul className="mt-1 space-y-0.5">
                      {failedParticipants.map((item) => (
                        <li key={`${item.role}:${item.errorCode}`} className="break-words">
                          <span className="font-medium">{item.role}</span>
                          <span className="text-ink-3"> · {item.errorCode}</span>
                          {item.error ? <span className="text-ink-3"> · {tr(item.error)}</span> : null}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {temporaryBranches.length ? (
                  <div className="space-y-3">{temporaryBranches.map((branch) => renderBranch(branch, true))}</div>
                ) : (
                  <div className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[11.5px] leading-5 text-ink-3">
                    {generating ? tr("正在生成临时分支…") : tr("开始推演后，临时分支会显示在这里。")}
                  </div>
                )}
              </section>

              <section className="min-w-0 space-y-2.5" aria-labelledby="sandbox-saved-title">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <div>
                    <h4 id="sandbox-saved-title" className="text-[13px] font-semibold text-ink">{tr("已保存分支")}</h4>
                    <p className="mt-1 break-words text-[10.5px] leading-5 text-ink-3">{tr("选中状态始终唯一，切换选中会自动取消上一分支。")}</p>
                  </div>
                  <Badge tone="jade">{tr("{count} 条已保存分支", { count: branches.length })}</Badge>
                </div>
                {branchesApi.error ? <p role="alert" className="text-[11.5px] text-danger">{branchesApi.error}</p> : null}
                {branchesApi.loading && !branches.length ? <div className="flex justify-center py-6"><Spinner size="sm" /></div> : null}
                {!branchesApi.loading && !branches.length ? (
                  <div className="rounded-lg border border-dashed border-line px-3 py-6 text-center text-[11.5px] leading-5 text-ink-3">{tr("生成临时分支后逐条保存，再用父分支继续推演。")}</div>
                ) : (
                  <div className="space-y-3">{renderTree(branchTree)}</div>
                )}
              </section>
            </div>
          ) : null}
        </div>
      )}

      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title={tr("新建剧情沙盘")}
        description={tr("创建后即可开始推演")}
        width={560}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateOpen(false)}>{tr("取消")}</Button>
            <Button variant="primary" loading={createBusy} disabled={!newTitle.trim() || !newPrompt.trim()} onClick={() => void createSandbox()}>{tr("创建沙盘")}</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Input label={tr("沙盘标题")} value={newTitle} maxLength={120} placeholder={tr("例如：主角是否交出密信")} onChange={(event) => setNewTitle(event.target.value)} />
          <Select
            label={tr("关联章节")}
            value={newChapterId ?? ""}
            onChange={(event) => setNewChapterId(event.target.value || null)}
            options={[{ value: "", label: tr("不关联章节") }, ...chapters.map((chapter) => ({ value: chapter.id, label: chapter.title }))]}
          />
          <Textarea label={tr("剧情问题")} value={newPrompt} maxLength={12000} className="min-h-36" placeholder={tr("描述想要比较的剧情走向、冲突或抉择")} onChange={(event) => setNewPrompt(event.target.value)} />
        </div>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={tr("删除这个沙盘？")}
        description={tr("沙盘、已保存分支与临时推演结果都会被删除，正文不会改变。")}
        confirmText={tr("删除沙盘")}
        danger
        loading={deleting}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      />

      <ConfirmDialog
        open={discardTemporaryOpen}
        title={tr("丢弃本次推演结果？")}
        description={tr("尚未保存的临时分支会被清空，已保存分支和正文不会改变。")}
        confirmText={tr("丢弃本次结果")}
        danger
        onClose={() => setDiscardTemporaryOpen(false)}
        onConfirm={() => {
          setTemporaryBranches([]);
          setFailedParticipants([]);
          setViewedBranchKey(null);
          setDiscardTemporaryOpen(false);
          toast({ title: tr("本次结果已丢弃"), tone: "default" });
        }}
      />

      <ConfirmDialog
        open={Boolean(discardTarget)}
        title={tr("丢弃这条分支？")}
        description={tr("分支会从当前树中搁置，可随时恢复；正文不会改变。")}
        confirmText={tr("丢弃分支")}
        danger
        loading={Boolean(discardTarget && branchBusyId === discardTarget.id)}
        onClose={() => setDiscardTarget(null)}
        onConfirm={() => { if (discardTarget) void updateBranchStatus(discardTarget, "discarded") }}
      />

      <ConfirmDialog
        open={Boolean(pendingSandboxId)}
        title={tr("放弃未保存的沙盘设置？")}
        description={tr("切换沙盘会丢失当前尚未保存的设置。")}
        confirmText={tr("继续切换")}
        danger
        onClose={() => setPendingSandboxId(null)}
        onConfirm={() => { if (pendingSandboxId) switchSandbox(pendingSandboxId); setPendingSandboxId(null) }}
      />
    </div>
  );
}
