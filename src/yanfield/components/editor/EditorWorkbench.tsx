"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { PromptDialog } from "./PromptDialog"
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { novelBackTarget } from "@/lib/app-nav";
import type { Editor } from "@tiptap/react";
import { Feather, Plus } from "lucide-react";
import { Button, ConfirmDialog, EmptyState, Sheet, useToast } from "@/components/ui/kit";
import { AiTaskBar } from "@/components/ai/AiTaskBar";
import { ApiError, apiGet, apiPatch, apiPost, notifyDataChanged, useApi } from "@/lib/client/api";
import { QuickTypography } from "./QuickTypography"
import { useSettingsEditor } from "@/components/settings/useSettingsEditor"
import { ReviewDrafts } from "./ReviewDrafts"
import { EditorBridgeProvider } from "@/lib/editor/bridge";
import { chapterLabel, chapterPosition, reviewChapterOrder } from "@/lib/editor/chapter-label";
import { HAND_OFF_EVENT } from "@/lib/editor/hand-off";
import { emitFocusAi } from "@/lib/editor/events";
import { isSaveShortcut, navigateAfterSaving, useEditorSaveGuard } from "@/lib/editor/navigation";
import { toOne } from "@/lib/editor/normalize";
import { readEditorLayoutSettings } from "@/lib/editor/settings";
import { findChapter, findVolumeOfChapter, flattenChapters } from "@/lib/editor/types";
import type { ChapterVersionSummary } from "@/lib/chapter-version";
import type { ChapterPatch, SelectionInfo } from "@/lib/editor/types";
import { useChapterContent } from "@/lib/editor/useChapterContent";
import { sameChapterDraft } from "@/lib/editor/draft-recovery";
import { useChapterDraft, type ChapterDraft } from "@/lib/editor/useChapterDraft";
import { useEditorBridgeValue } from "@/lib/editor/useEditorBridgeValue";
import { useNovelTree } from "@/lib/editor/useNovelTree";
import { cn } from "@/lib/ui/cn";
import { useT } from "@/lib/i18n";
import { useHotkeys, useLocalStorageState, useResizePanel, useYanfieldPanelBounds } from "@/lib/ui/hooks";
import { useOverlayMotion } from "@/lib/ui/overlay-motion";
import { applySurfaceDataset, applyTheme, readSurfaceTheme } from "@/lib/ui/theme";
import type { AppSettings, Chapter } from "@/lib/types";
import { ChapterHistory } from "./ChapterHistory";
import { AuditNavigation, useAuditNavigation } from "@/components/ai/AuditReport"
import { AuditDialog } from "./AuditDialog"
import type { OutlineTarget } from "@/lib/editor/passage"
import type { BookHit } from "@/lib/editor/passage"
import { BookSearch, type SearchPosition } from "./BookSearch"
import { usePassageNavigation } from "./usePassageNavigation"
import { CommandPalette } from "./CommandPalette";
import { stashPendingCodexCard } from "./CodexPanel";
import {
  autoReviewChange,
  reviewKey,
  chapterReviewSections,
  type ReviewTarget,
  updateAgentReview,
  type AgentReviewState,
} from "@/lib/editor/agent-review";
import { AGENT_REVIEW_READY, AGENT_UPDATED, agentUpdateId, isAgentCommitting } from "@/lib/ai/agent/client";
import type { AgentRun } from "@/lib/ai/agent/types";
import { EditorCanvas, type ChapterEditorPosition } from "./EditorCanvas";
import { EditorHeader, type EditorTheme } from "./EditorHeader";
import { EditorRightRail } from "./EditorRightRail";
import { EditorErrorBoundary } from "./EditorErrorBoundary";
import { EditorError, EditorLoading, EditorNotFound } from "./EditorStates";
import { LeftPanel, type EditorLeftTab } from "./LeftPanel";

const EMPTY_SELECTION: SelectionInfo = { text: "", from: 0, to: 0, empty: true };
// The host can remount the editor when switching DSH sessions.
const seenReviewKeys = new Set<string>();

interface EditorWorkbenchProps {
  novelId: string;
  initialChapterId?: string | null;
}

/**
 * 写作台总编排。
 * 职责：目录树 + 章节草稿 + 自动保存 + EditorBridge 注入 + 三栏布局 +
 * 沉浸模式 + 主题 + 快捷键 + 各种加载/错误态。
 */
export function EditorWorkbench({ novelId, initialChapterId = null }: EditorWorkbenchProps) {
  const router = useRouter();
  const pathname = usePathname();
  /** 插件自己的查询串（不是 window.location 那份）：切回界面时就是按它恢复的 */
  const searchString = useSearchParams().toString();
  const { toast } = useToast();
  const tr = useT();
  const saveGuard = useEditorSaveGuard();

  /* ---------------- 视图偏好（localStorage） ---------------- */

  const [tab, setTab] = useLocalStorageState<EditorLeftTab>(`yanfield:editor:tab:${novelId}`, "toc");
  const [leftOpen, setLeftOpen] = useLocalStorageState<boolean>("yanfield:editor:left-open", true);
  const [savedRight, setSavedRight] = useLocalStorageState<boolean>("yanfield:editor:right-open", true);
  const [immersive, setImmersive] = useLocalStorageState<boolean>("yanfield:editor:immersive", false);
  const [focusRight, setFocusRight] = React.useState(false)
  const rightOpen = immersive ? focusRight : savedRight
  const setRightOpen = immersive ? setFocusRight : setSavedRight
  /** 记住上次打开的章节（换作品时用新 key，互不干扰） */
  const [chapterId, setChapterId] = useLocalStorageState<string | null>(
    `yanfield:editor:chapter:${novelId}`,
    null,
  );
  const [initialChapterPending, setInitialChapterPending] = React.useState(Boolean(initialChapterId));

  const [theme, setTheme] = React.useState<EditorTheme>("light");
  const [selection, setSelection] = React.useState<SelectionInfo>(EMPTY_SELECTION);
  const [mountedEditor, setMountedEditor] = React.useState<{ instance: Editor; chapterId: string } | null>(null);

  // Reserve a readable prose column before docking either side panel.
  const panelWidth = useYanfieldPanelBounds()?.width ?? 0
  const isWide = panelWidth >= 760
  const leftPanel = useResizePanel(288, { min: 240, max: Math.min(320, Math.floor(panelWidth * 0.28)), side: "left" })
  const rightPanel = useResizePanel(384, { min: 320, max: Math.max(320, Math.min(480, Math.floor(panelWidth * 0.38))), side: "right" })
  const isDesktop = panelWidth >= 768 && (!rightOpen || panelWidth - rightPanel.width - leftPanel.width >= 420)
  const [openDrawer, setOpenDrawer] = React.useState<"left" | "right" | null>(null);
  const drawerLeftOpen = openDrawer === "left";
  const drawerRightOpen = openDrawer === "right";
  const closeLeftDrawer = React.useCallback(() => setOpenDrawer(current => current === "left" ? null : current), []);
  const closeRightDrawer = React.useCallback(() => setOpenDrawer(current => current === "right" ? null : current), []);
  const showLeftDrawer = !isDesktop && drawerLeftOpen && !immersive;
  const inlineLeftSlot = React.useRef<HTMLDivElement | null>(null);
  const [leftPanelMount, setLeftPanelMount] = React.useState<HTMLDivElement | null>(null);
  // Move the portal container between the sidebar and drawer without remounting its editors.
  const attachInlineLeftSlot = React.useCallback((slot: HTMLDivElement | null) => {
    inlineLeftSlot.current = slot;
    if (!slot) return;
    if (leftPanelMount) {
      slot.append(leftPanelMount);
      return;
    }
    const mount = slot.ownerDocument.createElement("div");
    mount.className = "h-full min-h-0 w-full";
    slot.append(mount);
    setLeftPanelMount(mount);
  }, [leftPanelMount]);
  const attachDrawerLeftSlot = React.useCallback((slot: HTMLDivElement | null) => {
    const parent = !isDesktop && slot ? slot : inlineLeftSlot.current;
    if (parent && leftPanelMount && leftPanelMount.parentElement !== parent) parent.append(leftPanelMount);
  }, [isDesktop, leftPanelMount]);
  const rightDrawerRef = React.useRef<HTMLElement>(null);
  const { present: rightDrawerPresent, ...rightDrawerMotion } = useOverlayMotion(!isWide && drawerRightOpen, rightDrawerRef);
  const [historyChapterId, setHistoryChapterId] = React.useState<string | null>(null);
  /** ⌘K 命令面板 */
  const audit = useAuditNavigation()
  const [auditOpen, setAuditOpen] = React.useState(false)
  const [outlineTarget, setOutlineTarget] = React.useState<OutlineTarget>()
  const [searchPosition, setSearchPosition] = React.useState<SearchPosition>()
  const [codexLookup, setCodexLookup] = React.useState<{ text: string }>()
  const [proseLookup, setProseLookup] = React.useState<{ text: string; index: number }>()
  const [searchOpen, setSearchOpen] = React.useState(false)
  const [paletteOpen, setPaletteOpen] = React.useState(false);

  /* ---------------- 应用设置（字号/行高/自动保存策略） ---------------- */

  const settingsApi = useApi<unknown>("/api/settings");
  const typography = useSettingsEditor(toOne<AppSettings>(settingsApi.data) ?? undefined, settingsApi.setData)
  const settings = typography.settings
  const saveSettings = typography.saveNow
  React.useEffect(() => () => { void saveSettings() }, [saveSettings])
  const fontSize = settings?.editorFontSize ?? 18;
  const lineHeight = settings?.editorLineHeight ?? 1.95;
  const firstLineIndent = settings?.firstLineIndent ?? true;
  const proseFont = settings?.proseFont ?? "serif";
  const autoSaveDelayMs = settings?.autoSaveDelayMs ?? 1200;
  const autoSave = settings?.autoSave ?? true;

  /** 排版：字重 / 字距 / 段间距 / 页边距 / 阅读宽度 / 状态条 / 动效 */
  const editorLayout = readEditorLayoutSettings(settings);

  /** 正文字体（设置页可切换）：sans 时由 globals.css 的 html[data-prose-font="sans"] 规则接管 */
  React.useEffect(() => {
    applySurfaceDataset("proseFont", proseFont === "sans" ? "sans" : null);
  }, [proseFont]);

  /* ---------------- 目录树 ---------------- */

  /**
   * 目录树只认「进入写作台那一刻」的深链章节。
   * 下面会把当前章写回路由，initialChapterId 因而会随换章变化；
   * 若直接透传，useNovelTree 的 load 依赖它，每次换章都会整树重载 —— 这里冻结住。
   */
  const treeInitialChapterId = React.useRef(initialChapterId).current;

  const onTreeError = React.useCallback(
    (message: string) => {
      toast({ title: tr("操作失败"), description: message, tone: "error" });
    },
    [toast, tr],
  );
  const onTreeSuccess = React.useCallback(
    (message: string) => {
      toast({ title: message, tone: "success" });
    },
    [toast],
  );

  const { tree, initialChapter, loading, error, notFound, actions } = useNovelTree({
    novelId,
    initialChapterId: treeInitialChapterId,
    onError: onTreeError,
    onSuccess: onTreeSuccess,
  });

  const chapters = React.useMemo(() => flattenChapters(tree), [tree]);
  const chapterIds = React.useMemo(() => chapters.map(item => item.id), [chapters]);
  const chapterMeta = React.useMemo(() => findChapter(tree, chapterId), [tree, chapterId]);
  const chapterRequestId = initialChapterPending ? initialChapter?.id ?? null : chapterMeta?.id ?? null;
  const chapterApi = useChapterContent(chapterRequestId, initialChapter);
  // Never show the previous request's body while switching chapters.
  const chapter = React.useMemo(() => chapterMeta && chapterApi.data?.id === chapterMeta.id
    ? { ...chapterApi.data, volumeId: chapterMeta.volumeId, orderIndex: chapterMeta.orderIndex }
    : null, [chapterMeta, chapterApi.data]);
  const volume = React.useMemo(() => findVolumeOfChapter(tree, chapterId), [tree, chapterId]);

  /** 当前章在全书顺序中的下标（-1 = 不在目录里，例如尚未加载/新建中） */
  const chapterIndex = React.useMemo(() => chapters.findIndex((item) => item.id === chapterId), [chapters, chapterId]);
  const prevChapter = chapterIndex > 0 ? chapters[chapterIndex - 1] : null;
  const nextChapter = chapterIndex >= 0 && chapterIndex < chapters.length - 1 ? chapters[chapterIndex + 1] : null;

  const searchParams = new URLSearchParams(searchString);
  const linkedChapterId = (searchParams.get("chapterId") ?? searchParams.get("chapter"))?.trim() || null;
  const linkedTab = searchParams.get("tab");
  const [startFirst, setStartFirst] = React.useState(() => searchParams.get("start") === "first")
  const routeRef = React.useRef({ router, pathname, searchString });
  routeRef.current = { router, pathname, searchString };
  const appliedTabLink = React.useRef<string | null>(null);
  const seenChapterLink = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!linkedTab) {
      appliedTabLink.current = null;
      return;
    }
    if (!panelWidth || appliedTabLink.current === linkedTab) return;
    appliedTabLink.current = linkedTab;
    const tab = linkedTab === "bible" ? "codex" : linkedTab;
    if (tab === "toc" || tab === "outline" || tab === "codex" || tab === "archives") {
      setTab(tab);
      if (isDesktop) setLeftOpen(true);
      else setOpenDrawer("left");
    }
    const route = routeRef.current;
    const params = new URLSearchParams(route.searchString);
    params.delete("tab");
    route.searchString = params.toString();
    route.router.replace(route.searchString ? `${route.pathname}?${route.searchString}` : route.pathname);
  }, [linkedTab, panelWidth, isDesktop, setTab, setLeftOpen]);

  React.useEffect(() => {
    if ((tab as string) === "research") setTab("archives");
  }, [tab, setTab]);

  const syncChapterRoute = React.useCallback((id: string | null) => {
    seenChapterLink.current = id;
    const route = routeRef.current;
    const params = new URLSearchParams(route.searchString);
    params.delete("start")
    params.delete("chapter");
    if (id) params.set("chapterId", id);
    else params.delete("chapterId");
    const query = params.toString();
    if (query !== route.searchString) {
      route.searchString = query;
      route.router.replace(query ? `${route.pathname}?${query}` : route.pathname);
    }
    const url = new URL(window.location.href);
    if (url.searchParams.get("chapterId") !== id || url.searchParams.has("chapter")) {
      url.searchParams.delete("chapter");
      if (id) url.searchParams.set("chapterId", id);
      else url.searchParams.delete("chapterId");
      window.history.replaceState(window.history.state, "", url);
    }
  }, []);

  /* ---------------- 章节草稿 + 自动保存 ---------------- */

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
  const editor = mountedEditor?.chapterId === chapterId ? mountedEditor?.instance ?? null : null;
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

  const chapterSelection = React.useRef(0);
  const chapterPositions = React.useRef(new Map<string, ChapterEditorPosition>());
  const closeReviewOnChapterSelect = React.useRef<() => void>(() => {});
  const selectChapter = React.useCallback(async (nextId: string): Promise<boolean> => {
    const selection = ++chapterSelection.current;
    try {
      if (nextId !== chapterId) {
        await flush();
        if (selection !== chapterSelection.current) return false;
        setChapterId(nextId);
      }
      closeReviewOnChapterSelect.current();
      syncChapterRoute(nextId);
      closeLeftDrawer();
      return true;
    } catch {
      return false;
    }
  }, [chapterId, flush, setChapterId, syncChapterRoute, closeLeftDrawer]);

  const initializedChapter = React.useRef(false);
  React.useEffect(() => {
    if (!tree) return;
    const hasChapter = (id: string | null) => chapters.some((item) => item.id === id);
    if (!initializedChapter.current) {
      initializedChapter.current = true;
      seenChapterLink.current = linkedChapterId;
      const initial = hasChapter(linkedChapterId) ? linkedChapterId
        : hasChapter(chapterId) ? chapterId : chapters[0]?.id ?? null;
      setChapterId(initial);
      setInitialChapterPending(false);
      syncChapterRoute(initial);
      return;
    }
    if (linkedChapterId !== seenChapterLink.current) {
      seenChapterLink.current = linkedChapterId;
      if (linkedChapterId && hasChapter(linkedChapterId) && linkedChapterId !== chapterId) {
        void selectChapter(linkedChapterId).then((selected) => {
          const params = new URLSearchParams(routeRef.current.searchString);
          if (!selected && (params.get("chapterId") ?? params.get("chapter")) === linkedChapterId) {
            syncChapterRoute(chapterId);
          }
        });
        return;
      }
    }
    if (!hasChapter(chapterId)) {
      const fallback = chapters[0]?.id ?? null;
      if (fallback !== chapterId) setChapterId(fallback);
      syncChapterRoute(fallback);
    }
  }, [tree, chapters, chapterId, linkedChapterId, selectChapter, setChapterId, syncChapterRoute]);

  /* ---------------- EditorBridge：把编辑器能力注入整页 ---------------- */

  const handleEditorReady = React.useCallback((instance: Editor | null, id: string | null) => {
    setMountedEditor(current => instance && id ? { instance, chapterId: id } : current?.chapterId === id ? null : current);
  }, []);
  const rawBridge = useEditorBridgeValue(editor);
  React.useEffect(() => setHistoryChapterId(null), [chapterId]);
  // Multiple tasks may finish out of order. Keep the title, status and prose locked together.
  const [writeCount, setWriteCount] = React.useState(0)
  const readOnly = writeCount > 0
  const setReadOnly = React.useCallback((locked: boolean) => {
    setWriteCount(count => count + (locked ? 1 : -1))
  }, [])
  React.useLayoutEffect(() => {
    if (!readOnly || !editor?.isEditable) return
    editor.setEditable(false, false)
    return () => { if (!editor.isDestroyed) editor.setEditable(true, false) }
  }, [editor, readOnly])
  const syncSavedChapter = React.useCallback((saved: Chapter) => {
    if (currentChapterRef.current !== saved.id || hasUnsavedNow()) return;
    adoptSaved(saved);
    actions.patchChapterLocal(saved.id, saved);
    editor?.commands.setContent(saved.content || "<p></p>", { emitUpdate: false });
  }, [adoptSaved, actions, editor, hasUnsavedNow]);
  const passage = usePassageNavigation(editor, chapterId, selectChapter, flush, closeRightDrawer)
  const openSearch = React.useCallback(async (resume = false) => {
    try {
      await flush()
      if (!resume && proseLookup) {
        setProseLookup(undefined)
        setSearchPosition(undefined)
      }
      setSearchOpen(true)
    } catch { toast({ title: tr("保存失败"), tone: "error" }) }
  }, [flush, tr, toast, proseLookup])
  const bridge = React.useMemo(() => rawBridge ? {
    ...rawBridge, openPassage: passage.openPassage, chapterIds, getChapterId:()=>chapterId, flush,
    setReadOnly,
    syncSaved: syncSavedChapter,
  } : null,[passage.openPassage,rawBridge,chapterIds,flush,syncSavedChapter,setReadOnly,chapterId]);

  async function withSavedChapter<T>(id: string, write: (expectedUpdatedAt: string) => Promise<T>): Promise<T> {
    setReadOnly(true)
    try {
      await flush();
      return await saveGuard.runExclusive(id, () => {
        const revision = getSavedRevision(id);
        if (currentChapterRef.current !== id || !revision) {
          throw new Error(tr("章节已有新修改，请重新打开后再操作"));
        }
        return write(revision);
      });
    } finally {
      setReadOnly(false)
    }
  }
  /* ---------------- 正文改动审阅：手动入口 + 自动打开 ---------------- */

  /** 审阅状态与 ref 同步：事件监听读 ref，避免 state 变化导致监听器反复重挂。 */
  const reviewRef = React.useRef<AgentReviewState | null>(null);
  const [review, setReviewState] = React.useState<AgentReviewState | null>(null);
  const [reviewTarget, setReviewTarget] = React.useState<ReviewTarget>();
  const setReview = React.useCallback((next: AgentReviewState | null) => {
    const previous = reviewRef.current;
    if (!next || previous?.run.id !== next.run.id || previous.changeId !== next.changeId) {
      const change = next?.run.changes.find(item => item.id === next.changeId && item.state === "pending");
      const section = change && chapterReviewSections(change)[0];
      setReviewTarget(section ? { ...section, changeId: change.id } : undefined);
    }
    reviewRef.current = next;
    setReviewState(next);
  }, []);
  /** 自动打开的请求在途标记，避免同一批事件重复拉取。 */
  const openingReviewRef = React.useRef(false);
  const novelIdRef = React.useRef(novelId);
  novelIdRef.current = novelId;

  /** 手动「在正文中审阅改动」与自动打开共用同一条打开序列。 */
  const openReview = React.useCallback(async (run: AgentRun, changeId: string, onlyIfPending: boolean) => {
    if (run.status === "running") return;
    const editorChapterId = currentChapterRef.current;
    await flush();
    await actions.refresh();
    const latest = await apiGet<AgentRun>(`/api/ai/agent/${run.id}?novelId=${encodeURIComponent(novelId)}`);
    if (latest.status === "running") return;
    const change = latest.changes.find(c => c.id === changeId);
    if (!change || !["pending", "applied", "reverted"].includes(change.state) || !chapterReviewSections(change).length ||
        editorChapterId !== currentChapterRef.current) return;
    if (onlyIfPending) {
      if (change.state !== "pending") return;
      if (change.targetId) {
        const chapter = await apiGet<Chapter>(`/api/chapters/${encodeURIComponent(change.targetId)}`);
        if (chapter.content !== change.before?.content) return;
      }
      if (reviewRef.current || isAgentCommitting(run.id)) return;
    }
    seenReviewKeys.add(reviewKey(latest.id, changeId));
    closeRightDrawer();
    setReview({ run: latest, changeId, editorChapterId });
  }, [actions, flush, novelId, setReview, closeRightDrawer]);
  const openReviewRef = React.useRef(openReview);
  React.useEffect(() => { openReviewRef.current = openReview; });

  const closeReview = React.useCallback(() => setReview(null), [setReview]);
  closeReviewOnChapterSelect.current = closeReview;

  React.useEffect(() => {
    const open = (event: Event) => {
      const value = (event as CustomEvent<{ run: AgentRun; changeId: string }>).detail;
      if (value.run.novelId !== novelId) return;
      void openReviewRef.current(value.run, value.changeId, false).catch(() => {});
    };
    const navigate = (event: Event) => {
      const value = (event as CustomEvent<{ kind: string; id: string; novelId?: string }>).detail;
      if (value.novelId && value.novelId !== novelId) return;
      if (value.kind === "character" || value.kind === "world" || value.kind === "location" || value.kind === "foreshadow") {
        const pending = { novelId, id: value.id, kind: value.kind } as const;
        stashPendingCodexCard(pending);
        setTab("codex");
        if (isDesktop) setLeftOpen(true);
        else setOpenDrawer("left");
        window.setTimeout(() => window.dispatchEvent(new CustomEvent("yanfield:open-card", { detail: pending })), 0);
        return;
      }
      if (value.kind === "chapter" || value.kind === "blueprint") {
        setReview(null);
        // A newly applied chapter may not be in the stale directory yet. Refresh before
        // selecting it, otherwise the missing-chapter fallback sends the author to chapter one.
        void flush().then(() => actions.refresh()).then(() => {
          setChapterId(value.id);
          syncChapterRoute(value.id);
        }).catch(() => {});
      }
      if (value.kind === "outline" || value.kind === "volume-outline" || value.kind === "blueprint") {
        setTab("outline");
        if (isDesktop) setLeftOpen(true)
        else setOpenDrawer("left")
      }
    };
    window.addEventListener("yanfield:agent-review", open);
    window.addEventListener("yanfield:agent-navigate", navigate);
    return () => {
      window.removeEventListener("yanfield:agent-review", open);
      window.removeEventListener("yanfield:agent-navigate", navigate);
    };
  }, [novelId, flush, setChapterId, actions, setReview, setTab, setLeftOpen, isDesktop, syncChapterRoute]);

  // 助手一改完正文（任务进入 ready 且有待确认正文候选），直接把内联 diff 打开在写作区，
  // 不再要求作者先点卡片里的「在正文中审阅改动」。已关闭/已打开过的改动不会重复弹出。
  React.useEffect(() => {
    const updated = (event: Event) => {
      const nextRun = (event as CustomEvent<AgentRun>).detail;
      // Applying from either the card or inline review must leave the author in the editable chapter.
      const next = updateAgentReview(reviewRef.current, nextRun);
      if (next !== reviewRef.current) setReview(next);
    };
    const ready = (event: Event) => {
      const nextRun = (event as CustomEvent<AgentRun>).detail;
      if (nextRun.status !== "ready" || nextRun.novelId !== novelIdRef.current) return;
      // 不抢占已经打开的内联审阅，也不在别的作品里弹窗。
      if (reviewRef.current || openingReviewRef.current) return;
      const change = autoReviewChange(nextRun, seenReviewKeys, currentChapterRef.current);
      if (!change) return;
      openingReviewRef.current = true;
      void openReviewRef.current(nextRun, change.id, true)
        .catch(() => {})
        .finally(() => { openingReviewRef.current = false; });
    };
    const remote = (event: StorageEvent) => {
      const current = reviewRef.current;
      if (!current || agentUpdateId(event) !== current.run.id) return;
      const { id, novelId } = current.run;
      void apiGet<AgentRun>(`/api/ai/agent/${id}?novelId=${encodeURIComponent(novelId)}`).then(value => {
        const latest = reviewRef.current;
        const next = updateAgentReview(latest, value);
        if (next !== latest) setReview(next);
      }).catch(() => {});
    };
    window.addEventListener("storage", remote);
    window.addEventListener(AGENT_UPDATED, updated);
    window.addEventListener(AGENT_REVIEW_READY, ready);
    return () => {
      window.removeEventListener("storage", remote);
      window.removeEventListener(AGENT_UPDATED, updated);
      window.removeEventListener(AGENT_REVIEW_READY, ready);
    };
  }, [setReview]);

  // 审阅绑定章节：切到别的章节就收起，避免旧稿 diff 盖住当前正文。
  React.useEffect(() => {
    if (!review) return;
    if (review.editorChapterId !== chapterId) closeReview();
  }, [chapterId, review, closeReview]);

  /* ---------------- 主题 ---------------- */

  React.useEffect(() => {
    setTheme(readSurfaceTheme());
  }, []);

  const toggleTheme = React.useCallback(() => {
    const current: EditorTheme = readSurfaceTheme();
    const next: EditorTheme = current === "dark" ? "light" : "dark";
    applyTheme(next, true);
    setTheme(next);
  }, []);

  // 浏览器标签页标题跟着作品走
  React.useEffect(() => {
    if (!tree?.novel.title) return;
    document.title = `${tree.novel.title} · ${tr("写作台")}`;
  }, [tree?.novel.title, tr]);

  /* ---------------- 三栏 / 沉浸 ---------------- */

  const toggleLeft = React.useCallback(() => {
    if (isDesktop) setLeftOpen((prev) => !prev);
    else setOpenDrawer(current => current === "left" ? null : "left");
  }, [isDesktop, setLeftOpen]);
  /** 右栏：宽屏折叠/展开内联 AI 栏；窄屏切换 AI 抽屉 */
  const toggleRight = React.useCallback(() => {
    if (isWide) setRightOpen((prev) => !prev);
    else setOpenDrawer(current => current === "right" ? null : "right");
  }, [isWide, setRightOpen]);
  const toggleImmersive = React.useCallback(() => {
    setFocusRight(false)
    setOpenDrawer(null)
    setImmersive(prev => !prev)
  }, [setImmersive])
  const exitImmersive = React.useCallback(() => setImmersive(false), [setImmersive]);

  /** AI 面板在当前断点下是否可见 */
  const aiPanelVisible = isWide ? rightOpen : drawerRightOpen;

  /** AI 面板聚焦：面板已展开时直接广播；未展开时先展开，等面板挂载后再广播 */
  const pendingAiFocusRef = React.useRef(false);
  const requestAiFocus = React.useCallback(() => {
    if (aiPanelVisible) {
      emitFocusAi();
      return;
    }
    pendingAiFocusRef.current = true;
    if (isWide) setRightOpen(true);
    else setOpenDrawer("right");
  }, [aiPanelVisible, isWide, setRightOpen]);

  React.useEffect(() => {
    if (!aiPanelVisible || !pendingAiFocusRef.current) return;
    pendingAiFocusRef.current = false;
    const timer = window.setTimeout(() => emitFocusAi(), 120);
    return () => window.clearTimeout(timer);
  }, [aiPanelVisible]);

  React.useEffect(()=>{
    window.addEventListener(HAND_OFF_EVENT,requestAiFocus);
    return()=>window.removeEventListener(HAND_OFF_EVENT,requestAiFocus);
  },[requestAiFocus]);

  const back = novelBackTarget(pathname, novelId);
  const navigate = React.useCallback((href: string) => {
    void navigateAfterSaving(flush, () => router.push(href)).catch((error) => {
      toast({
        title: tr("未能离开写作台"),
        description: error instanceof Error ? error.message : tr("请检查保存状态后重试。"),
        tone: "error",
      });
    });
  }, [flush, router, toast, tr]);
  const goBack = React.useCallback(() => navigate(back.href), [navigate, back.href]);
  const goOverview = React.useCallback(() => navigate(`/novel/${novelId}`), [navigate, novelId]);

  /* ---------------- 快捷键 ---------------- */

  /** 打开左栏某个页签（桌面展开内联栏 / 窄屏打开抽屉） */
  const openLeftTab = React.useCallback(
    (next: EditorLeftTab) => {
      setTab(next);
      if (isDesktop) setLeftOpen(true);
      else setOpenDrawer("left");
    },
    [isDesktop, setTab, setLeftOpen],
  );

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // The host consumes global shortcuts before bubble listeners run.
      if (event.shiftKey && !event.altKey && (event.ctrlKey || event.metaKey) && event.code === "KeyF"
          && !event.isComposing && !event.defaultPrevented && event.key !== "Process") {
        event.preventDefault()
        event.stopPropagation()
        void openSearch()
        return
      }
      if (!isSaveShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      saveChapter();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [saveChapter, openSearch]);

  useHotkeys(
    {
      // 聚焦 AI 输入框（Ctrl/Cmd+J 被浏览器占用为下载页，改用 Alt+J）
      "alt+j": (event) => {
        event.preventDefault();
        requestAiFocus();
      },
      // 左栏 / 右栏 / 沉浸
      "alt+1": (event) => {
        event.preventDefault();
        toggleLeft();
      },
      "alt+2": (event) => {
        event.preventDefault();
        toggleRight();
      },
      "alt+3": (event) => {
        event.preventDefault();
        toggleImmersive();
      },
      // 直达左栏四个页签（浏览器保留 Ctrl/Cmd+1..9，改用 mod+shift+数字）
      "mod+shift+1": (event) => {
        event.preventDefault();
        openLeftTab("toc");
      },
      "mod+shift+2": (event) => {
        event.preventDefault();
        openLeftTab("outline");
      },
      "mod+shift+3": (event) => {
        event.preventDefault();
        openLeftTab("codex");
      },
      "mod+shift+4": (event) => {
        event.preventDefault();
        openLeftTab("archives");
      },
      // 命令面板
      "mod+k": (event) => {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      },
      // Esc 退出沉浸 / 关闭抽屉（useHotkeys 的 key 是 event.key.toLowerCase()）
      esc: () => {
        if (!isWide && drawerRightOpen) closeRightDrawer();
        else if (showLeftDrawer) closeLeftDrawer();
        else if (immersive) exitImmersive();
      },
      escape: () => {
        if (!isWide && drawerRightOpen) closeRightDrawer();
        else if (showLeftDrawer) closeLeftDrawer();
        else if (immersive) exitImmersive();
      },
    },
    [flush, requestAiFocus, toggleLeft, toggleRight, toggleImmersive, immersive, exitImmersive, showLeftDrawer, isWide, drawerRightOpen, closeLeftDrawer, closeRightDrawer, openLeftTab],
  );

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

  React.useEffect(() => {
    const openPanel = (event: Event) => {
      const next = (event as CustomEvent<{ tab?: EditorLeftTab }>).detail?.tab;
      if (next !== "toc" && next !== "outline" && next !== "codex" && next !== "archives") return;
      openLeftTab(next);
    };
    const openAi = () => {
      if (isWide) setRightOpen(true);
      else setOpenDrawer("right");
    };
    window.addEventListener("yanfield:editor-panel", openPanel);
    window.addEventListener("yanfield:hand-off", openAi);
    return () => {
      window.removeEventListener("yanfield:editor-panel", openPanel);
      window.removeEventListener("yanfield:hand-off", openAi);
    };
  }, [isWide, openLeftTab, setRightOpen]);

  /* ---------------- 渲染 ---------------- */

  if (loading && !tree) return <EditorLoading />;
  if (notFound) return <EditorNotFound />;
  if (error && !tree) return <EditorError message={error} onRetry={() => void actions.refresh()} />;

  const title = activeDraft?.title ?? chapter?.title ?? "";
  const titlePosition = chapterIndex >= 0 ? chapterIndex + 1 : undefined;
  const reviewPosition = reviewTarget && review
    ? chapterPosition(reviewChapterOrder(chapterIds, review.run.changes), reviewTarget.chapterId ?? reviewTarget.changeId)
    : undefined;
  const wordCount = activeDraft?.wordCount ?? chapter?.wordCount ?? 0;
  const status = activeDraft?.status ?? chapter?.status ?? "draft";
  const reviewVolume = reviewTarget?.insertion?.volumeId ?? chapters.find(item => item.id === reviewTarget?.chapterId)?.volumeId;
  const volumeIndex = tree?.volumes.findIndex(item => item.id === (reviewTarget ? reviewVolume : volume?.id)) ?? -1;
  const headerVolume = tree?.volumes[volumeIndex];

  /* 内联栏只在对应断点渲染；窄屏一律走抽屉，避免挤压正文 */
  const leftInlineVisible = isDesktop && leftOpen && !immersive;
  const showRightInline = isWide && rightOpen;

  // Keep normal search mounted so a card lookup does not replace its filters or page.
  const searchProps = {
    novelId, chapters, volumes: tree?.volumes ?? [], onMinimize: setSearchPosition,
    onClose: () => setSearchOpen(false),
    onOpen: (hit: BookHit) => {
      setSearchOpen(false)
      if (hit.source) return void passage.openPassage(hit.source)
      if (hit.outline) {
        setOutlineTarget(hit.outline)
        return openLeftTab("outline")
      }
      if (hit.kind === "archive") {
        if (hit.chapterId) void selectChapter(hit.chapterId).then(ok => { if (ok) openLeftTab("archives") })
        else openLeftTab("archives")
        return
      }
      window.dispatchEvent(new CustomEvent("yanfield:agent-navigate", { detail: { novelId, kind: hit.kind, id: hit.id } }))
    },
  }
  /** 打开目录（桌面展开内联栏 / 窄屏打开抽屉），并切到目录页签 */
  const openToc = () => { setImmersive(false); openLeftTab("toc"); };

  return (
    <ReviewDrafts key={novelId}>
    <EditorBridgeProvider value={bridge}>
    <AuditNavigation.Provider value={audit.navigation}>
      <div
        className="flex h-full min-h-0 flex-col overflow-hidden bg-paper text-ink"
      >
        {historyChapterId && historyChapterId === chapterId ? (
          <ChapterHistory
            key={historyChapterId}
            chapterId={historyChapterId}
            onClose={() => setHistoryChapterId(null)}
            onCreate={() => withSavedChapter(historyChapterId, (expectedUpdatedAt) =>
              apiPost<ChapterVersionSummary>(`/api/chapters/${historyChapterId}/versions`, { expectedUpdatedAt }),
            )}
            onRestore={(versionId) => withSavedChapter(historyChapterId, async (expectedUpdatedAt) => {
              const restored = await apiPatch<Chapter>(`/api/chapters/${historyChapterId}/versions/${versionId}`, { expectedUpdatedAt });
              syncSavedChapter(restored);
              notifyDataChanged("archives");
            })}
          />
        ) : null}
        {immersive ? null : (
          <EditorHeader
            novelId={novelId}
            novel={tree?.novel ?? null}
            volumeTitle={headerVolume ? headerVolume.title || tr("未命名卷") : null}
            volumePosition={headerVolume ? volumeIndex + 1 : undefined}
            reviewPosition={reviewPosition}
            title={reviewTarget?.title ?? title}
            reviewing={Boolean(reviewTarget)}
            saveState={activeRecovery ? "dirty" : saveState}
            lastSavedAt={lastSavedAt}
            immersive={immersive}
            leftCollapsed={isDesktop ? !leftOpen : !drawerLeftOpen}
            rightCollapsed={isWide ? !rightOpen : !drawerRightOpen}
            theme={theme}
            onBack={goBack}
            onOverview={goOverview}
            onSave={saveChapter}
            canSave={Boolean(activeDraft) && !activeRecovery}
            onAudit={() => setAuditOpen(true)}
            onBookSearch={() => void openSearch()}
            onResetLayout={() => {
              leftPanel.reset()
              rightPanel.reset()
              setLeftOpen(true)
              setSavedRight(true)
              setOpenDrawer(null)
              toast({ title: tr("已恢复默认面板布局") })
            }}
            onOpenHistory={chapterId && activeDraft && !activeRecovery && !reviewTarget ? () => setHistoryChapterId(chapterId) : undefined}
            backLabel={back.label}
            onToggleLeft={toggleLeft}
            onToggleRight={toggleRight}
            onToggleImmersive={toggleImmersive}
            onToggleTheme={toggleTheme}
            chapterPosition={!reviewTarget && chapterIndex >= 0 ? chapterIndex + 1 : null}
            chapterTotal={chapters.length}
            prevChapterTitle={prevChapter ? chapterLabel(prevChapter.title, chapterIndex, tr) : null}
            nextChapterTitle={nextChapter ? chapterLabel(nextChapter.title, chapterIndex + 2, tr) : null}
            onPrevChapter={prevChapter ? () => selectChapter(prevChapter.id) : undefined}
            onNextChapter={nextChapter ? () => selectChapter(nextChapter.id) : undefined}
          />
        )}

        <div className="relative flex min-h-0 flex-1">
          <aside
            style={{ width: leftPanel.width }}
            className={cn("min-h-0 shrink-0 overflow-hidden", leftInlineVisible ? "flex fade-in" : "hidden")}
            aria-label={tr("目录、章纲、设定与档案")}
          >
            <div ref={attachInlineLeftSlot} className="min-h-0 w-full" />
          </aside>
          {leftInlineVisible ? (
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label={tr("拖拽调整左栏宽度")}
              {...leftPanel.handle} title={tr("拖动调宽，双击恢复默认宽度")}
              className="w-1 shrink-0 touch-none cursor-col-resize focus-visible:bg-accent border-r border-line bg-surface-2/40 transition-colors duration-150 hover:bg-accent-soft"
            />
          ) : null}

          {/* 中栏：正文 */}
          <main className="flex min-h-0 min-w-0 flex-1 flex-col">
            {(passage.visible || searchPosition || audit.finding) && <div className="flex flex-wrap items-center gap-1 border-b border-line bg-surface-2 px-3 py-1.5">
              {audit.finding && <Button size="sm" variant="secondary" className="mr-auto text-accent" onClick={audit.reopen}>
                {tr("返回检查报告")}
                <span className="tabular-nums">{audit.finding} / {audit.count} ↑</span>
              </Button>}
              {searchPosition && <Button size="sm" variant="secondary" className="mr-auto min-w-0 max-w-full text-accent" onClick={() => void openSearch(true)}>
                <span className="truncate">{tr("搜索结果 · {query}", { query: searchPosition.query })}</span>
                <span className="shrink-0 tabular-nums">{searchPosition.index} / {searchPosition.total} ↑</span>
              </Button>}
              {passage.visible && passage.back && <Button size="sm" variant="ghost" onClick={passage.back}>{tr("返回阅读位置")}</Button>}
              <Button size="sm" variant="ghost" onClick={() => {
                if (!passage.visible) audit.dismiss()
                setSearchPosition(undefined)
                passage.dismiss()
              }}>
                {passage.visible ? tr("取消高亮") : tr("关闭")}
              </Button>
            </div>}
            {hasConflict && !activeRecovery ? (
              <div role="alert" className="flex shrink-0 flex-wrap items-center gap-2 border-b border-line bg-surface px-4 py-2 text-sm text-ink">
                <p className="flex-1">{tr("章节已有新修改。请复制需要保留的内容，再打开已保存版本合并。")}</p>
                <Button size="sm" variant="secondary" onClick={() => setDiscardRecoveryOpen(true)}>{tr("使用已保存版本")}</Button>
              </div>
            ) : null}
            <ConfirmDialog
              open={discardRecoveryOpen}
              title={tr("丢弃临时草稿？")}
              description={tr("临时草稿将被删除，无法撤销；数据库中已保存的章节不会改变。")}
              confirmText={tr("丢弃草稿")}
              danger
              loading={discardRecoveryLoading}
              onClose={() => setDiscardRecoveryOpen(false)}
              onConfirm={() => void useSavedVersion()}
            />
            {chapterApi.error && !chapter ? (
              <div role="alert" className="m-auto space-y-3 p-6 text-sm text-ink-3">
                <p>{tr("正文加载失败：{error}", { error: chapterApi.error })}</p>
                <button type="button" className="text-accent" onClick={() => void chapterApi.refresh()}>{tr("重新加载")}</button>
              </div>
            ) : chapterMeta && !chapter ? (
              <p role="status" className="m-auto text-sm text-ink-4">{tr("正在加载正文…")}</p>
            ) : chapter && !activeDraft ? (
              <p role="status" className="m-auto text-sm text-ink-4">{tr("正在加载草稿…")}</p>
            ) : chapter && activeRecovery ? (
              <div className="flex h-full items-center justify-center">
                <EmptyState
                  icon={<Feather className="size-5" />}
                  title={tr("发现未保存的临时草稿")}
                  description={tr("上次离开时未能确认保存。恢复草稿后可以核对内容。如果已保存版本有变化，请手动合并需要保留的内容。临时草稿只保存在此浏览器标签页中。")}
                  action={
                    <div className="flex flex-wrap justify-center gap-2">
                      <Button variant="primary" onClick={restoreRecovery}>{tr("恢复临时草稿")}</Button>
                      <Button variant="secondary" onClick={() => setDiscardRecoveryOpen(true)}>{tr("使用已保存版本")}</Button>
                    </div>
                  }
                />
              </div>
            ) : chapter && activeDraft ? (
              <EditorCanvas
                onFindCodex={text => {
                  setImmersive(false)
                  setCodexLookup({ text })
                  openLeftTab("codex")
                }}
                key={chapter.id}
                chapterId={chapter.id}
                chapterPositions={chapterPositions.current}
                readOnly={readOnly}
                initialContent={activeDraft.content}
                title={title}
                chapterNumber={titlePosition}
                status={status}
                wordCount={wordCount}
                saveState={saveState}
                lastSavedAt={lastSavedAt}
                updatedAt={chapter.updatedAt}
                immersive={immersive}
                fontSize={fontSize}
                lineHeight={lineHeight}
                firstLineIndent={firstLineIndent}
                fontWeight={editorLayout.editorFontWeight}
                letterSpacing={editorLayout.editorLetterSpacing}
                paragraphSpacing={editorLayout.paragraphSpacing}
                pagePaddingX={editorLayout.pagePaddingX}
                pagePaddingY={editorLayout.pagePaddingY}
                maxContentWidth={editorLayout.maxContentWidth}
                showStatusBar={editorLayout.showStatusBar}
                showInlineHints={editorLayout.showInlineHints}
                onTitleChange={setTitle}
                onContentChange={setContent}
                onStatusChange={setStatus}
                onEditorReady={handleEditorReady}
                onSelectionChange={setSelection}
                onAskAi={requestAiFocus}
                onExitImmersive={exitImmersive}
                onSave={saveChapter}
                review={review}
                onCloseReview={closeReview}
                onReviewTarget={setReviewTarget}
                typography={settings && <QuickTypography settings={settings} update={typography.update} />}
                aiBar={
                  <EditorErrorBoundary
                    resetKey={`tasks:${chapter.id}`}
                    title={tr("AI 快捷任务")}
                  >
                    <AiTaskBar
                      key={chapter.id}
                      withSavedChapter={withSavedChapter}
                      novelId={novelId}
                      chapterId={chapter.id}
                      selection={selection.empty ? undefined : selection.text}
                      context={settings?.defaultContext}
                    />
                  </EditorErrorBoundary>
                }
              />
            ) : (
              <div className="flex h-full items-center justify-center px-6">
                <EmptyState
                  icon={<Feather className="size-5" />}
                  title={chapters.length === 0 ? tr("这份作品还没有章节") : tr("选择一章开始写")}
                  description={
                    chapters.length === 0
                      ? tr("起个章名，就可以开始写了。")
                      : tr("从左侧目录点开一章，或者新建一章继续往下写。")
                  }
                  action={
                    <Button
                      variant="primary"
                      size="sm"
                      icon={<Plus className="size-3.5" />}
                      onClick={chapters.length ? openToc : () => setStartFirst(true)}
                    >
                      {chapters.length ? tr("打开目录") : tr("创建第一章")}
                    </Button>
                  }
                />
              </div>
            )}
          </main>

          {/* 右栏：AI 协作（仅 ≥1024 内联，窄屏走抽屉） */}
          {showRightInline ? <div role="separator" aria-orientation="vertical" aria-label={tr("拖拽调整右栏宽度")} {...rightPanel.handle} title={tr("拖动调宽，双击恢复默认宽度")} className="w-1 shrink-0 touch-none cursor-col-resize focus-visible:bg-accent border-l border-line bg-surface-2/40 hover:bg-accent-soft" /> : null}
          {!isWide && rightDrawerPresent ? <button type="button" {...rightDrawerMotion} aria-label={tr("关闭助手遮罩")} className="yf-backdrop-motion absolute inset-0 z-40 bg-black/30" onClick={closeRightDrawer} /> : null}
          {/* Keep one panel mounted across collapse, immersion and responsive layouts. */}
          <aside
            ref={rightDrawerRef}
            {...(!isWide ? rightDrawerMotion : {})}
            style={{ width: isWide ? rightPanel.width : 440, maxWidth: "100%" }}
            className={cn("min-h-0 min-w-0 shrink-0 overflow-hidden bg-surface", isWide ? (showRightInline ? "flex fade-in" : "hidden") : (rightDrawerPresent ? "yf-drawer-motion absolute inset-y-0 right-0 z-50 flex shadow-float" : "hidden"))}
            aria-label={tr("AI 协作面板")}
            role={!isWide&&drawerRightOpen?"dialog":undefined}
            aria-modal={!isWide&&drawerRightOpen?true:undefined}
          >
            <EditorRightRail novelId={novelId} chapterId={chapterMeta?.id??null} chapterTitle={chapter ? title : chapterMeta?.title ?? null} onClose={()=>isWide?setRightOpen(false):closeRightDrawer()}/>
          </aside>
        </div>

        <Sheet open={showLeftDrawer} onClose={closeLeftDrawer} title={tr("目录与资料")} width={356} side="left" layer="drawer">
          <div ref={attachDrawerLeftSlot} className="flex h-full min-h-0 flex-col" />
        </Sheet>
        {leftPanelMount ? createPortal(
          <LeftPanel
            codexLookup={codexLookup}
            onFindProse={async title => {
              try {
                await flush()
                closeLeftDrawer()
                setSearchPosition(undefined)
                setProseLookup(prev => ({ text: title.trim().slice(0, 160), index: (prev?.index ?? 0) + 1 }))
                setSearchOpen(true)
              } catch {
                toast({ title: tr("保存失败"), tone: "error" })
              }
            }}
            outlineTarget={outlineTarget}
            onOutlineOpened={() => setOutlineTarget(undefined)}
            novelId={novelId}
            tree={tree}
            loading={loading}
            currentChapterId={reviewTarget ? reviewTarget.chapterId : chapterId}
            currentVolumeId={reviewTarget ? reviewVolume ?? null : volume?.id ?? null}
            tab={tab}
            onTabChange={setTab}
            actions={directoryActions}
            onSelectChapter={selectChapter}
          />,
          leftPanelMount,
        ) : null}

        {tree && !chapters.length && startFirst && <PromptDialog
          open title={tr("创建第一章")} label={tr("章节名")}
          description={tree.volumes.length === 1
            ? tr("将加入「{volume}」，章号自动生成。", { volume: tree.volumes[0].title })
            : tr("只填章名，章号会按目录顺序自动更新。")}
          confirmText={tr("创建")}
          onClose={() => setStartFirst(false)}
          onSubmit={async title => {
            const id = await actions.createChapter({
              volumeId: tree.volumes.length === 1 ? tree.volumes[0].id : null, title,
            })
            if (!id) return false
            setStartFirst(false)
            await selectChapter(id)
            return true
          }}
        />}
        {auditOpen && <AuditDialog novelId={novelId} chapters={chapters} volumes={tree?.volumes ?? []} current={chapterId}
          price={settings?.aiPricing} onClose={() => setAuditOpen(false)} />}
        <BookSearch key={novelId} {...searchProps} open={searchOpen && !proseLookup} />
        {proseLookup && <BookSearch key={novelId + ":" + proseLookup.index} {...searchProps}
          initialProseQuery={proseLookup.text} open={searchOpen} />}
        <CommandPalette
          open={paletteOpen}
          onOpenChange={setPaletteOpen}
          novelId={novelId}
          chapters={chapters}
          onOpenChapter={selectChapter}
          onOpenTab={openLeftTab}
        />

        {/* 选区状态给屏幕阅读器（视觉上已在正文状态条展示） */}
        <span className="sr-only" aria-live="polite">
          {selection.empty ? "" : tr("已选中 {n} 字", { n: selection.text.length })}
        </span>
      </div>
      {audit.dialog}
    </AuditNavigation.Provider>
    </EditorBridgeProvider>
    </ReviewDrafts>
  );
}
