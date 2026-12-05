"use client";

import * as React from "react";
import type { Editor } from "@tiptap/react";
import { ApiError, apiGet, apiPatch } from "@/lib/client/api";
import { sameChapterDraft } from "@/lib/editor/draft-recovery";
import type { ChapterPatch, TreeActions } from "@/lib/editor/types";
import { useChapterDraft, type ChapterDraft } from "@/lib/editor/useChapterDraft";
import type { AppSettings, Chapter } from "@/lib/types";
import type { EditorSaveGuard } from "@/lib/editor/navigation";
import { useT } from "@/lib/i18n";
import { useToast } from "@/components/ui/kit";

interface UseChapterSaveOptions {
  chapter: Chapter | null;
  chapterId: string | null;
  settings: AppSettings | null | undefined;
  actions: TreeActions;
  saveGuard: EditorSaveGuard;
  editor: Editor | null;
}

/**
 * 章节草稿编辑、自动/手动保存、409 重试调和、临时草稿恢复与离开提示。
 */
export function useChapterSave({
  chapter,
  chapterId,
  settings,
  actions,
  saveGuard,
  editor,
}: UseChapterSaveOptions) {
  const { toast } = useToast();
  const tr = useT();
  const autoSaveDelayMs = settings?.autoSaveDelayMs ?? 1200;
  const autoSave = settings?.autoSave ?? true;

  const onSaveError = React.useCallback(
    (message: string) => {
      toast({ title: tr("保存失败"), description: message, tone: "error", duration: 6000 });
    },
    [toast, tr],
  );
  const onRecoveryError = React.useCallback(
    (message: string) => {
      toast({ title: tr("临时草稿提示"), description: message, tone: "error", duration: 8000 });
    },
    [toast, tr],
  );

  /** 真正落库：PATCH 成功后把结果同步回目录树（不整树刷新，避免打断写作） */
  const persistChapter = React.useCallback(
    async (id: string, patch: ChapterPatch, expectedUpdatedAt: string | null, baseline: ChapterDraft | null): Promise<Chapter> => {
      const { title, ...rest } = patch;
      const trimmedTitle = title?.trim();
      if (title !== undefined && !trimmedTitle) throw new Error(tr("章节标题不能为空，请填写标题后保存。"));
      const safePatch: ChapterPatch = trimmedTitle === undefined ? rest : { ...rest, title: trimmedTitle };
      const url = `/api/chapters/${id}`;
      const updated = await saveGuard.runExclusive(id, async () => {
        try {
          return await apiPatch<Chapter>(url, { ...safePatch, expectedUpdatedAt });
        } catch (error) {
          if (!(error instanceof ApiError) || error.status !== 409 || !baseline) throw error;
          const latest = await apiGet<Chapter>(url);
          // A directory move can change the timestamp without changing the draft.
          if (!sameChapterDraft(baseline, { ...latest, chapterId: latest.id })) throw error;
          return apiPatch<Chapter>(url, { ...safePatch, expectedUpdatedAt: latest.updatedAt });
        }
      });
      actions.patchChapterLocal(id, updated);
      return updated;
    },
    [actions, saveGuard, tr],
  );

  const {
    draft,
    saveState,
    lastSavedAt,
    hasUnsaved,
    hasUnsavedNow,
    getSavedRevision,
    recoveryDraft,
    hasConflict,
    restoreRecovery,
    discardRecovery,
    setTitle,
    setContent,
    setStatus,
    flush,
    adoptSaved,
  } = useChapterDraft({
    chapter,
    delayMs: autoSaveDelayMs,
    autoSave,
    onPersist: persistChapter,
    onError: onSaveError,
    onRecoveryError,
  });

  React.useEffect(() => saveGuard.register(flush), [saveGuard, flush]);

  const saveChapter = React.useCallback(() => {
    void flush().catch((error) => {
      console.error("[yanfield] 手动保存失败:", error);
    });
  }, [flush]);

  // 切章瞬间 draft 还停留在上一章，用 chapterId 对齐后再驱动 UI，避免标题/字数闪一下
  const activeDraft = draft && chapter && draft.chapterId === chapter.id ? draft : null;
  const activeRecovery = recoveryDraft && chapter && recoveryDraft.chapterId === chapter.id ? recoveryDraft : null;
  const [discardRecoveryOpen, setDiscardRecoveryOpen] = React.useState(false);
  const [discardRecoveryLoading, setDiscardRecoveryLoading] = React.useState(false);
  React.useEffect(() => setDiscardRecoveryOpen(false), [chapterId]);

  const currentChapterRef = React.useRef(chapterId);
  currentChapterRef.current = chapterId;

  const useSavedVersion = React.useCallback(async () => {
    if (!chapter || (!activeRecovery && !hasConflict)) return;
    setDiscardRecoveryLoading(true);
    try {
      await saveGuard.runExclusive(chapter.id, async () => {
        const saved = await apiGet<Chapter>(`/api/chapters/${chapter.id}`);
        if (currentChapterRef.current !== saved.id) return;
        adoptSaved(saved);
        actions.patchChapterLocal(saved.id, saved);
        discardRecovery(saved.id);
        if (editor && !editor.isDestroyed) {
          editor.commands.setContent(saved.content || "<p></p>", { emitUpdate: false });
        }
        setDiscardRecoveryOpen(false);
      });
    } catch (error) {
      toast({
        title: tr("读取已保存章节失败"),
        description: error instanceof Error ? error.message : tr("请稍后重试。"),
        tone: "error",
      });
    } finally {
      setDiscardRecoveryLoading(false);
    }
  }, [chapter, activeRecovery, hasConflict, saveGuard, adoptSaved, actions, discardRecovery, editor, toast, tr]);

  const directoryActions = React.useMemo(() => ({
    ...actions,
    renameChapter: async (id: string, nextTitle: string) => {
      if (id !== chapterId || !activeDraft || activeRecovery) return actions.renameChapter(id, nextTitle);
      setTitle(nextTitle);
      try {
        await flush();
        return true;
      } catch {
        return false;
      }
    },
  }), [actions, chapterId, activeDraft, activeRecovery, setTitle, flush]);

  /* ---------------- 离开页面提示 ---------------- */
  React.useEffect(() => {
    if (!hasUnsaved) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!hasUnsavedNow()) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [hasUnsaved, hasUnsavedNow]);

  return {
    saveState,
    lastSavedAt,
    getSavedRevision,
    hasConflict,
    restoreRecovery,
    setTitle,
    setContent,
    setStatus,
    flush,
    adoptSaved,
    saveChapter,
    activeDraft,
    activeRecovery,
    discardRecoveryOpen,
    setDiscardRecoveryOpen,
    discardRecoveryLoading,
    useSavedVersion,
    directoryActions,
    currentChapterRef,
  };
}
