"use client";

import * as React from "react";
import { Download, FileJson, LocateFixed, MessageSquarePlus, RefreshCw, Reply, Upload } from "lucide-react";
import { Badge, Button, Card, ConfirmDialog, EmptyState, Input, Select, Spinner, Textarea, useToast } from "@/components/ui/kit";
import { ApiError, apiDelete, apiPatch, apiPost, notifyDataChanged, useApi } from "@/lib/client/api";
import { useT, type Translate } from "@/lib/i18n";
import { formatDateTime } from "@/lib/ui/cn";
import type { SelectionInfo } from "@/lib/editor/types";
import type { Chapter, ReaderComment, ReaderCommentStatus, TrialCommentImport } from "@/lib/types";
import { downloadReviewJson } from "./download";
import type { ReviewLocateTarget } from "./ReviewWorkbenchHost";

interface ReaderPanelProps {
  novelId: string;
  currentChapterId: string | null;
  chapters: Chapter[];
  flush: () => Promise<void>;
  selection: SelectionInfo;
  onLocateComment: (target: ReviewLocateTarget) => Promise<boolean>;
}

function messageOf(error: unknown, tr: Translate): string {
  return error instanceof Error ? tr(error.message) : tr("操作失败，请稍后重试。");
}

function parseCommentImport(raw: string, novelId: string, tr: Translate): TrialCommentImport {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new Error(tr("文件不是有效的 JSON。"));
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(tr("批注文件格式无效。"));
  const candidate = value as Record<string, unknown>;
  if (candidate.format !== "yanfield-comments" || (candidate.version !== 1 && candidate.version !== 2)
    || candidate.novelId !== novelId || typeof candidate.exportedAt !== "string"
    || !Array.isArray(candidate.comments) || candidate.comments.length > 2000) {
    throw new Error(tr("批注文件格式无效或不属于当前作品。"));
  }
  return value as TrialCommentImport;
}

export function ReaderPanel({ novelId, currentChapterId, chapters, flush, selection, onLocateComment }: ReaderPanelProps) {
  const tr = useT();
  const { toast } = useToast();
  const [busyAction, setBusyAction] = React.useState<"trial" | "template" | "import" | null>(null);
  const [commentsRevision, setCommentsRevision] = React.useState(0);
  const fileInput = React.useRef<HTMLInputElement>(null);
  const currentChapter = chapters.find((chapter) => chapter.id === currentChapterId) ?? null;

  async function exportTrial(): Promise<void> {
    if (busyAction) return;
    setBusyAction("trial");
    try {
      await flush();
      await downloadReviewJson(`/api/trial-pack?novelId=${encodeURIComponent(novelId)}`, "yanfield-trial.json");
      toast({ title: tr("试读包已导出"), tone: "success" });
    } catch (exportError) {
      toast({ title: tr("导出失败"), description: messageOf(exportError, tr), tone: "error" });
    } finally {
      setBusyAction(null);
    }
  }

  async function downloadTemplate(): Promise<void> {
    if (busyAction) return;
    setBusyAction("template");
    try {
      await downloadReviewJson(`/api/trial-pack/template?novelId=${encodeURIComponent(novelId)}`, "yanfield-comments-template.json");
      toast({ title: tr("空批注模板已下载"), tone: "success" });
    } catch (downloadError) {
      toast({ title: tr("下载失败"), description: messageOf(downloadError, tr), tone: "error" });
    } finally {
      setBusyAction(null);
    }
  }

  async function importFile(file: File): Promise<void> {
    if (busyAction) return;
    if (file.size > 12 * 1024 * 1024) {
      toast({ title: tr("导入失败"), description: tr("批注文件不能超过 12 MB。"), tone: "error" });
      return;
    }
    setBusyAction("import");
    try {
      const payload = parseCommentImport(await file.text(), novelId, tr);
      const result = await apiPost<{ imported: number; skipped: number; exact: number; relocated: number; orphaned: number }>("/api/trial-pack/import", payload);
      setCommentsRevision((revision) => revision + 1);
      notifyDataChanged("reader-comments");
      toast({
        title: tr("已导入 {count} 条批注。", { count: result.imported }),
        description: tr("精确 {exact} 条，重定位 {relocated} 条，总评 {orphaned} 条，跳过 {skipped} 条。", {
          exact: result.exact, relocated: result.relocated, orphaned: result.orphaned, skipped: result.skipped,
        }),
        tone: "success",
      });
    } catch (importError) {
      toast({ title: tr("导入失败"), description: messageOf(importError, tr), tone: "error" });
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div data-yf-layout="reader" className="@container/reader space-y-4 p-3 @min-[640px]/reader:p-4">
      <Card className="space-y-3 p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h3 className="text-[14px] font-semibold text-ink">{tr("试读包与批注流转")}</h3>
            <p className="mt-1 text-[11.5px] leading-relaxed text-ink-3">{tr("试读包包含全书正文；分享前请确认范围。导入不会覆盖已有批注，冲突需手动处理。")}</p>
          </div>
          <Badge tone="jade">{tr("JSON")}</Badge>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button icon={<Download className="size-4" />} loading={busyAction === "trial"} disabled={Boolean(busyAction)} onClick={() => void exportTrial()}>{tr("导出试读包")}</Button>
          <Button icon={<FileJson className="size-4" />} loading={busyAction === "template"} disabled={Boolean(busyAction)} onClick={() => void downloadTemplate()}>{tr("下载空批注模板")}</Button>
          <Button icon={<Upload className="size-4" />} loading={busyAction === "import"} disabled={Boolean(busyAction)} onClick={() => fileInput.current?.click()}>{tr("导入批注 JSON")}</Button>
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            className="hidden"
            aria-label={tr("选择批注 JSON 文件")}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0];
              event.currentTarget.value = "";
              if (file) void importFile(file);
            }}
          />
        </div>
      </Card>

      {currentChapter ? (
        <ReaderChapterComments
          key={currentChapter.id}
          novelId={novelId}
          chapter={currentChapter}
          flush={flush}
          selection={selection}
          revision={commentsRevision}
          onLocateComment={onLocateComment}
        />
      ) : (
        <EmptyState icon={<MessageSquarePlus className="size-5" />} title={tr("请先选择章节")} description={tr("打开一章后即可添加、回复与定位试读批注。")} />
      )}
    </div>
  );
}

interface ReaderChapterCommentsProps {
  novelId: string;
  chapter: Chapter;
  flush: () => Promise<void>;
  selection: SelectionInfo;
  revision: number;
  onLocateComment: (target: ReviewLocateTarget) => Promise<boolean>;
}

function ReaderChapterComments({ novelId, chapter, flush, selection, revision, onLocateComment }: ReaderChapterCommentsProps) {
  const tr = useT();
  const { toast } = useToast();
  const commentsApi = useApi<{ items: ReaderComment[] }>(
    `/api/reader-comments?novelId=${encodeURIComponent(novelId)}&chapterId=${encodeURIComponent(chapter.id)}`,
    [revision],
  );
  const comments = commentsApi.data?.items ?? [];
  const [statusFilter, setStatusFilter] = React.useState<"all" | ReaderCommentStatus>("all");
  const [authorName, setAuthorName] = React.useState("");
  const [body, setBody] = React.useState("");
  const [quote, setQuote] = React.useState(selection.empty ? "" : selection.text);
  const [formError, setFormError] = React.useState("");
  const [submitting, setSubmitting] = React.useState(false);
  const [replyTo, setReplyTo] = React.useState<ReaderComment | null>(null);
  const [replyAuthor, setReplyAuthor] = React.useState("");
  const [replyBody, setReplyBody] = React.useState("");
  const [replyError, setReplyError] = React.useState("");
  const [replying, setReplying] = React.useState(false);
  const [actionBusyId, setActionBusyId] = React.useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = React.useState<ReaderComment | null>(null);
  const [deleting, setDeleting] = React.useState(false);

  const byId = React.useMemo(() => new Map(comments.map((comment) => [comment.id, comment])), [comments]);
  const roots = React.useMemo(() => comments.filter((comment) =>
    !comment.parentId || !byId.has(comment.parentId),
  ), [byId, comments]);
  const visibleRoots = roots.filter((comment) => statusFilter === "all" || comment.status === statusFilter);

  function useEditorSelection(): void {
    if (selection.empty) {
      toast({ title: tr("当前没有编辑器选区"), description: tr("请先在正文中选中一段文字，再添加批注。"), tone: "error" });
      return;
    }
    setQuote(selection.text);
    setFormError("");
  }

  async function submitComment(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (submitting) return;
    if (!quote.trim() || !body.trim() || !authorName.trim()) {
      setFormError(tr("请填写批注者、引用文字和批注内容。"));
      return;
    }
    setSubmitting(true);
    setFormError("");
    try {
      await flush();
      await apiPost<ReaderComment>("/api/reader-comments", {
        novelId,
        chapterId: chapter.id,
        quote,
        authorName: authorName.trim(),
        body: body.trim(),
        status: "open",
      });
      setBody("");
      setQuote("");
      await commentsApi.refresh();
      notifyDataChanged("reader-comments");
      toast({ title: tr("批注已添加"), tone: "success" });
    } catch (submitError) {
      const message = messageOf(submitError, tr);
      setFormError(message);
      toast({ title: tr("批注添加失败"), description: message, tone: "error" });
    } finally {
      setSubmitting(false);
    }
  }

  async function submitReply(event: React.FormEvent): Promise<void> {
    event.preventDefault();
    if (!replyTo || replying) return;
    if (!replyBody.trim() || !replyAuthor.trim()) {
      setReplyError(tr("请填写回复者和回复内容。"));
      return;
    }
    setReplying(true);
    setReplyError("");
    try {
      await flush();
      await apiPost<ReaderComment>("/api/reader-comments", {
        novelId,
        chapterId: chapter.id,
        parentId: replyTo.id,
        startOffset: replyTo.startOffset,
        endOffset: replyTo.endOffset,
        quote: replyTo.quote,
        authorName: replyAuthor.trim(),
        body: replyBody.trim(),
        status: "open",
      });
      setReplyTo(null);
      setReplyBody("");
      await commentsApi.refresh();
      notifyDataChanged("reader-comments");
      toast({ title: tr("回复已添加"), tone: "success" });
    } catch (replyFailure) {
      const message = messageOf(replyFailure, tr);
      setReplyError(message);
      toast({ title: tr("回复添加失败"), description: message, tone: "error" });
    } finally {
      setReplying(false);
    }
  }

  async function setStatus(comment: ReaderComment, status: ReaderCommentStatus): Promise<void> {
    if (actionBusyId) return;
    setActionBusyId(comment.id);
    try {
      const updated = await apiPatch<ReaderComment>(`/api/reader-comments/${encodeURIComponent(comment.id)}?novelId=${encodeURIComponent(novelId)}`, {
        status,
        expectedUpdatedAt: comment.updatedAt,
      });
      commentsApi.setData((current) => ({
        items: (current?.items ?? []).map((item) => item.id === updated.id ? { ...updated, anchorState: comment.anchorState } : item),
      }));
      notifyDataChanged("reader-comments");
      toast({ title: status === "resolved" ? tr("批注已标记为解决") : tr("批注已重新打开"), tone: "success" });
    } catch (statusError) {
      if (statusError instanceof ApiError && statusError.status === 409) {
        await commentsApi.refresh();
        toast({ title: tr("保存冲突"), description: tr("批注已有新修改，已刷新，请核对后再更新。"), tone: "error" });
      } else {
        toast({ title: tr("操作失败"), description: messageOf(statusError, tr), tone: "error" });
      }
    } finally {
      setActionBusyId(null);
    }
  }

  async function confirmDelete(): Promise<void> {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      await apiDelete(`/api/reader-comments/${encodeURIComponent(deleteTarget.id)}?novelId=${encodeURIComponent(novelId)}`);
      if (replyTo?.id === deleteTarget.id) setReplyTo(null);
      setDeleteTarget(null);
      await commentsApi.refresh();
      notifyDataChanged("reader-comments");
      toast({ title: tr("批注已删除"), tone: "success" });
    } catch (deleteError) {
      toast({ title: tr("删除失败"), description: messageOf(deleteError, tr), tone: "error" });
    } finally {
      setDeleting(false);
    }
  }

  async function locate(comment: ReaderComment): Promise<void> {
    if (actionBusyId) return;
    setActionBusyId(comment.id);
    try {
      const located = await onLocateComment({ chapterId: comment.chapterId, quote: comment.quote });
      if (!located) toast({ title: tr("定位失败"), description: tr("请检查章节保存状态后重试。"), tone: "error" });
    } catch (locateError) {
      toast({ title: tr("定位失败"), description: messageOf(locateError, tr), tone: "error" });
    } finally {
      setActionBusyId(null);
    }
  }

  async function relocate(comment: ReaderComment): Promise<void> {
    if (actionBusyId) return;
    setActionBusyId(comment.id);
    try {
      await flush();
      const updated = await apiPost<ReaderComment>(`/api/reader-comments/${encodeURIComponent(comment.id)}/relocate`, { novelId });
      commentsApi.setData((current) => ({
        items: (current?.items ?? []).map((item) => item.id === updated.id ? updated : item),
      }));
      notifyDataChanged("reader-comments");
      if (!updated.quote) {
        toast({ title: tr("未找到原段"), description: tr("已归入本章总评，请手动在正文中重新添加引用。") });
      } else if (updated.anchorState === "valid") {
        toast({ title: tr("已重新定位"), description: tr("批注已挂到当前正文。"), tone: "success" });
      } else {
        toast({ title: tr("已重新定位，请核对"), description: tr("原段导出后已修改，引用位置需要作者确认。") });
      }
    } catch (relocateError) {
      toast({ title: tr("重新定位失败"), description: messageOf(relocateError, tr), tone: "error" });
    } finally {
      setActionBusyId(null);
    }
  }

  function commentCard(comment: ReaderComment, nested = false): React.ReactNode {
    const replies = nested ? [] : comments.filter((item) => item.parentId === comment.id);
    const overview = !comment.quote;
    return (
      <div key={comment.id} className="min-w-0">
        <Card className="min-w-0 p-3" padded={false}>
          <div className="p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={overview ? "gold" : comment.anchorState === "valid" ? "success" : "gold"}>
                {overview ? tr("本章总评") : comment.anchorState === "valid" ? tr("锚点有效") : tr("锚点已失效")}
              </Badge>
              <Badge tone={comment.status === "resolved" ? "jade" : "default"}>{comment.status === "resolved" ? tr("已解决") : tr("待处理")}</Badge>
              <span className="ml-auto text-[10.5px] text-ink-3">{formatDateTime(comment.createdAt)}</span>
            </div>
            <p className="mt-2 break-words text-[11.5px] font-medium text-ink">{comment.authorName}</p>
            {!nested && comment.quote ? <blockquote className="mt-1.5 whitespace-pre-wrap break-words border-l-2 border-accent/30 pl-2.5 text-[12px] leading-relaxed text-ink-3">{comment.quote}</blockquote> : null}
            <p className="mt-2 whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-ink-2">{comment.body}</p>
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {overview ? (
                <span className="self-center text-[11px] text-ink-3">{tr("请手动在正文中重新添加引用。")}</span>
              ) : comment.anchorState === "valid" ? (
                <Button size="sm" variant="ghost" icon={<LocateFixed className="size-3.5" />} loading={actionBusyId === comment.id} onClick={() => void locate(comment)}>{tr("定位到正文")}</Button>
              ) : (
                <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" />} loading={actionBusyId === comment.id} onClick={() => void relocate(comment)}>{tr("重新定位")}</Button>
              )}
              {!nested ? <Button size="sm" variant="ghost" icon={<Reply className="size-3.5" />} onClick={() => {
                setReplyTo(comment);
                setReplyAuthor(authorName);
                setReplyBody("");
                setReplyError("");
              }}>{tr("回复")}</Button> : null}
              <Button size="sm" variant="ghost" loading={actionBusyId === comment.id} onClick={() => void setStatus(comment, comment.status === "resolved" ? "open" : "resolved")}>
                {comment.status === "resolved" ? tr("重新打开") : tr("标记已解决")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setDeleteTarget(comment)}>{tr("删除")}</Button>
            </div>
          </div>
          {replies.length ? (
            <div className="space-y-2 border-t border-line bg-surface-2/40 p-2.5">
              {replies.map((reply) => commentCard(reply, true))}
            </div>
          ) : null}
        </Card>
      </div>
    );
  }

  return (
    <div className="grid min-w-0 gap-4 @min-[900px]/reader:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      <div className="min-w-0 space-y-3">
        <Card className="p-3.5">
          <h3 className="text-[13.5px] font-semibold text-ink">{tr("添加试读批注")}</h3>
          <p className="mt-1 text-[11px] leading-relaxed text-ink-3">{tr("引用文字必须在正文中唯一出现；服务端会据此定位，不直接传入编辑器位置。")}</p>
          <form className="mt-3 space-y-2.5" onSubmit={(event) => void submitComment(event)}>
            <Input label={tr("批注者")} value={authorName} onChange={(event) => setAuthorName(event.target.value)} maxLength={80} required placeholder={tr("读者或编辑名称")} />
            <Textarea label={tr("引用文字")} value={quote} onChange={(event) => setQuote(event.target.value)} required className="min-h-20" placeholder={tr("粘贴唯一引用，或使用当前编辑器选区")} />
            <Button type="button" variant="ghost" size="sm" disabled={selection.empty} onClick={useEditorSelection}>{tr("使用当前选区")}</Button>
            <Textarea label={tr("批注内容")} value={body} onChange={(event) => setBody(event.target.value)} required maxLength={4000} placeholder={tr("写下试读反馈或待确认问题")} />
            {formError ? <p role="alert" className="text-[11.5px] text-danger">{formError}</p> : null}
            <Button type="submit" variant="primary" icon={<MessageSquarePlus className="size-4" />} loading={submitting} disabled={submitting}>{tr("添加批注")}</Button>
          </form>
        </Card>
      </div>

      <div className="min-w-0 space-y-3">
        <Card className="flex flex-wrap items-center justify-between gap-2 p-3">
          <div className="min-w-0">
            <h3 className="truncate text-[13.5px] font-semibold text-ink">{chapter.title}</h3>
            <p className="mt-0.5 text-[10.5px] text-ink-3">{tr("当前章节批注")}</p>
          </div>
          <Select
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value as "all" | ReaderCommentStatus)}
            options={[
              { value: "all", label: tr("全部状态") },
              { value: "open", label: tr("待处理") },
              { value: "resolved", label: tr("已解决") },
            ]}
            className="w-36"
          />
        </Card>

        {replyTo ? (
          <Card className="space-y-2.5 border-accent/25 p-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="text-[12px] font-medium text-ink">{tr("回复 {name}", { name: replyTo.authorName })}</h4>
              <Button variant="ghost" size="sm" onClick={() => setReplyTo(null)}>{tr("取消")}</Button>
            </div>
            <form className="space-y-2.5" onSubmit={(event) => void submitReply(event)}>
              <Input label={tr("回复者")} value={replyAuthor} onChange={(event) => setReplyAuthor(event.target.value)} maxLength={80} required />
              <Textarea label={tr("回复内容")} value={replyBody} onChange={(event) => setReplyBody(event.target.value)} maxLength={4000} required className="min-h-20" />
              {replyError ? <p role="alert" className="text-[11.5px] text-danger">{replyError}</p> : null}
              <Button type="submit" size="sm" variant="primary" loading={replying} disabled={replying}>{tr("添加回复")}</Button>
            </form>
          </Card>
        ) : null}

        {commentsApi.loading && !commentsApi.data ? <div className="flex justify-center py-8"><Spinner /></div> : null}
        {commentsApi.error ? <p role="alert" className="text-[12px] text-danger">{commentsApi.error}</p> : null}
        {!commentsApi.loading && visibleRoots.length === 0 ? (
          <EmptyState title={tr("本章还没有符合条件的批注")} description={tr("从编辑器选区添加第一条批注，或导入试读反馈。")} className="py-8" />
        ) : (
          <div className="space-y-3">{visibleRoots.map((comment) => commentCard(comment))}</div>
        )}
      </div>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={tr("删除这条批注？")}
        description={deleteTarget?.parentId ? tr("这条回复将被永久删除，正文不会改变。") : tr("这条批注及其回复将被永久删除，正文不会改变。")}
        confirmText={tr("删除批注")}
        danger
        loading={deleting}
        onClose={() => setDeleteTarget(null)}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}

