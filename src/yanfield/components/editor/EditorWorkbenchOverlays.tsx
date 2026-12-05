"use client";

import * as React from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { apiPatch, apiPost, notifyDataChanged } from "@/lib/client/api";
import type { ChapterVersionSummary } from "@/lib/chapter-version";
import type { SelectionInfo, TreeActions } from "@/lib/editor/types";
import type { Chapter, MemeConfig } from "@/lib/types";
import { useT } from "@/lib/i18n";
import { ConfirmDialog, Sheet } from "@/components/ui/kit";
import { NarrativeWorkbenchHost } from "@/components/narrative/NarrativeWorkbenchHost";
import { ReviewWorkbenchHost, type ReviewLocateTarget } from "@/components/review/ReviewWorkbenchHost";
import { openReviewWorkbench } from "@/components/review/open";
import { SandboxWorkbenchHost } from "@/components/sandbox/SandboxWorkbenchHost";
import { openSparkInbox } from "@/components/spark/open";
import { UniverseWorkbenchHost } from "@/components/universe/UniverseWorkbenchHost";
import { openUniverseWorkbench } from "@/components/universe/open";
import { openSandboxWorkbench } from "@/components/sandbox/open";
import type { NovelTree } from "@/lib/editor/types";
import { ChapterHistory } from "./ChapterHistory";
import { CommandPalette } from "./CommandPalette";
import { LeftPanel, type EditorLeftTab } from "./LeftPanel";
import { ReferenceWindowsHost } from "./ReferenceWindows";
import { WritingToolsPanel } from "./WritingToolsPanel";
import { useToast } from "@/components/ui/kit";

interface EditorWorkbenchOverlaysProps {
  novelId: string;
  tree: NovelTree | null;
  loading: boolean;
  chapters: Chapter[];
  chapterId: string | null;
  volumeId: string | null;
  title: string;
  content: string;
  tab: EditorLeftTab;
  setTab: (value: EditorLeftTab) => void;
  directoryActions: TreeActions;
  selectChapter: (id: string) => Promise<boolean>;
  memeEnabled: boolean;
  memeConfig: MemeConfig;
  closeNarrowDrawerAfterInsert: () => void;
  isDesktop: boolean;
  drawerLeftOpen: boolean;
  immersive: boolean;
  closeNarrowDrawer: () => void;
  historyChapterId: string | null;
  onCloseHistory: () => void;
  withSavedChapter: <T>(id: string, write: (expectedUpdatedAt: string) => Promise<T>) => Promise<T>;
  syncSavedChapter: (saved: Chapter) => void;
  discardRecoveryOpen: boolean;
  discardRecoveryLoading: boolean;
  onCloseDiscardRecovery: () => void;
  onConfirmDiscardRecovery: () => void;
  flush: () => Promise<void>;
  selection: SelectionInfo;
  locateComment: (target: ReviewLocateTarget) => Promise<boolean>;
  writingToolsOpen: boolean;
  onCloseWritingTools: () => void;
  ambient: React.ComponentProps<typeof WritingToolsPanel>["ambient"];
  paletteOpen: boolean;
  setPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  openLeftTab: (tab: EditorLeftTab) => void;
}

/**
 * 写作台配套弹窗、窄屏目录抽屉与全局工作台宿主组件。
 */
export function EditorWorkbenchOverlays({
  novelId,
  tree,
  loading,
  chapters,
  chapterId,
  volumeId,
  title,
  content,
  tab,
  setTab,
  directoryActions,
  selectChapter,
  memeEnabled,
  memeConfig,
  closeNarrowDrawerAfterInsert,
  isDesktop,
  drawerLeftOpen,
  immersive,
  closeNarrowDrawer,
  historyChapterId,
  onCloseHistory,
  withSavedChapter,
  syncSavedChapter,
  discardRecoveryOpen,
  discardRecoveryLoading,
  onCloseDiscardRecovery,
  onConfirmDiscardRecovery,
  flush,
  selection,
  locateComment,
  writingToolsOpen,
  onCloseWritingTools,
  ambient,
  paletteOpen,
  setPaletteOpen,
  openLeftTab,
}: EditorWorkbenchOverlaysProps) {
  const tr = useT();

  return (
    <>
      {historyChapterId && historyChapterId === chapterId ? (
        <ChapterHistory
          key={historyChapterId}
          chapterId={historyChapterId}
          onClose={onCloseHistory}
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

      <ConfirmDialog
        open={discardRecoveryOpen}
        title={tr("丢弃临时草稿？")}
        description={tr("临时草稿将被删除，无法撤销；数据库中已保存的章节不会改变。")}
        confirmText={tr("丢弃草稿")}
        danger
        loading={discardRecoveryLoading}
        onClose={onCloseDiscardRecovery}
        onConfirm={onConfirmDiscardRecovery}
      />

      <Sheet
        open={!isDesktop && drawerLeftOpen && !immersive}
        onClose={closeNarrowDrawer}
        title={tr("目录与资料")}
        width={356}
        side="left"
        layer="drawer"
      >
        <div className="flex h-full min-h-0 flex-col">
          <LeftPanel
            novelId={novelId}
            tree={tree}
            loading={loading}
            currentChapterId={chapterId}
            currentVolumeId={volumeId}
            tab={tab}
            onTabChange={setTab}
            actions={directoryActions}
            onSelectChapter={selectChapter}
            memeEnabled={memeEnabled}
            memeConfig={memeConfig}
            onMemeInserted={closeNarrowDrawerAfterInsert}
          />
        </div>
      </Sheet>

      <ReferenceWindowsHost novelId={novelId} />
      <NarrativeWorkbenchHost novelId={novelId} currentChapterId={chapterId} onSelectChapter={selectChapter} />
      <UniverseWorkbenchHost key={novelId} novelId={novelId} />
      <ReviewWorkbenchHost
        key={novelId}
        novelId={novelId}
        currentChapterId={chapterId}
        chapters={chapters}
        flush={flush}
        selection={selection}
        locateComment={locateComment}
      />
      <SandboxWorkbenchHost
        key={novelId}
        novelId={novelId}
        currentChapterId={chapterId}
        chapters={chapters}
        selection={selection}
        flush={flush}
      />

      <WritingToolsPanel
        open={writingToolsOpen}
        onClose={onCloseWritingTools}
        novelId={novelId}
        chapterId={chapterId ?? ""}
        chapterTitle={title}
        content={content}
        ambient={ambient}
        onOpenSpark={() => {
          onCloseWritingTools();
          openSparkInbox({ novelId, chapterId });
        }}
      />

      <CommandPalette
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        novelId={novelId}
        chapters={chapters}
        onOpenChapter={selectChapter}
        onOpenTab={openLeftTab}
        onOpenReview={() => openReviewWorkbench({ novelId, tab: "audit" })}
      />
    </>
  );
}

interface UseWorkbenchDeepLinksOptions {
  novelId: string;
  panelWidth: number;
  isDesktop: boolean;
  memeEnabled: boolean;
  tab: EditorLeftTab;
  setTab: (value: EditorLeftTab) => void;
  setLeftOpen: (value: boolean) => void;
  setPaletteOpen: (value: boolean) => void;
  setWritingToolsOpen: (value: boolean) => void;
  dispatchNarrowDrawer: (action: { type: "open"; side: "left" | "right" } | { type: "close" }) => void;
  flush: () => Promise<void>;
}

/**
 * 同步写作台 URL 查询参数（tab/chapterId/universe/review/sandbox）与页面导航 helper。
 */
export function useWorkbenchDeepLinks({
  novelId,
  panelWidth,
  isDesktop,
  memeEnabled,
  tab,
  setTab,
  setLeftOpen,
  setPaletteOpen,
  setWritingToolsOpen,
  dispatchNarrowDrawer,
}: UseWorkbenchDeepLinksOptions) {
  const router = useRouter();
  const pathname = usePathname();
  const searchString = useSearchParams().toString();
  const { toast } = useToast();
  const tr = useT();

  const searchParams = new URLSearchParams(searchString);
  const linkedChapterId = (searchParams.get("chapterId") ?? searchParams.get("chapter"))?.trim() || null;
  const linkedTab = searchParams.get("tab");
  const linkedUniverse = searchParams.get("universe") === "1";
  const linkedReview = searchParams.get("review") === "1";
  const linkedSandbox = searchParams.get("sandbox") === "1";

  const routeRef = React.useRef({ router, pathname, searchString });
  routeRef.current = { router, pathname, searchString };
  const appliedTabLink = React.useRef<string | null>(null);
  const appliedUniverseLink = React.useRef(false);
  const appliedReviewLink = React.useRef(false);
  const appliedSandboxLink = React.useRef(false);
  const seenChapterLink = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (!linkedTab) {
      appliedTabLink.current = null;
      return;
    }
    if (!panelWidth || appliedTabLink.current === linkedTab) return;
    appliedTabLink.current = linkedTab;
    const nextTab = linkedTab === "bible" ? "codex" : linkedTab;
    if (nextTab === "toc" || nextTab === "outline" || nextTab === "codex" || nextTab === "archives" || nextTab === "relations" || (nextTab === "memes" && memeEnabled)) {
      setTab(nextTab);
      if (isDesktop) setLeftOpen(true);
      else if (!linkedUniverse && !linkedReview && !linkedSandbox) dispatchNarrowDrawer({ type: "open", side: "left" });
    }
    const route = routeRef.current;
    const params = new URLSearchParams(route.searchString);
    params.delete("tab");
    route.searchString = params.toString();
    route.router.replace(route.searchString ? `${route.pathname}?${route.searchString}` : route.pathname);
  }, [linkedTab, linkedUniverse, linkedReview, linkedSandbox, panelWidth, isDesktop, setTab, setLeftOpen, memeEnabled, dispatchNarrowDrawer]);

  React.useEffect(() => {
    appliedUniverseLink.current = false;
    appliedReviewLink.current = false;
    appliedSandboxLink.current = false;
  }, [novelId]);

  React.useEffect(() => {
    if (!linkedUniverse) {
      appliedUniverseLink.current = false;
      return;
    }
    if (appliedUniverseLink.current || !panelWidth) return;
    appliedUniverseLink.current = true;
    dispatchNarrowDrawer({ type: "close" });
    setPaletteOpen(false);
    openUniverseWorkbench({ novelId, view: "universes" });
    const route = routeRef.current;
    const params = new URLSearchParams(route.searchString);
    params.delete("universe");
    route.searchString = params.toString();
    route.router.replace(route.searchString ? `${route.pathname}?${route.searchString}` : route.pathname);
  }, [linkedUniverse, panelWidth, novelId, dispatchNarrowDrawer, setPaletteOpen]);

  React.useEffect(() => {
    if (!linkedReview) {
      appliedReviewLink.current = false;
      return;
    }
    if (appliedReviewLink.current || !panelWidth) return;
    appliedReviewLink.current = true;
    dispatchNarrowDrawer({ type: "close" });
    setPaletteOpen(false);
    setWritingToolsOpen(false);
    openReviewWorkbench({ novelId, tab: "audit" });
    const route = routeRef.current;
    const params = new URLSearchParams(route.searchString);
    params.delete("review");
    route.searchString = params.toString();
    route.router.replace(route.searchString ? `${route.pathname}?${route.searchString}` : route.pathname);
  }, [linkedReview, panelWidth, novelId, dispatchNarrowDrawer, setPaletteOpen, setWritingToolsOpen]);

  React.useEffect(() => {
    if (!linkedSandbox) {
      appliedSandboxLink.current = false;
      return;
    }
    if (appliedSandboxLink.current || !panelWidth) return;
    appliedSandboxLink.current = true;
    dispatchNarrowDrawer({ type: "close" });
    setPaletteOpen(false);
    setWritingToolsOpen(false);
    openSandboxWorkbench({ novelId, tab: "sandbox" });
    const route = routeRef.current;
    const params = new URLSearchParams(route.searchString);
    params.delete("sandbox");
    route.searchString = params.toString();
    route.router.replace(route.searchString ? `${route.pathname}?${route.searchString}` : route.pathname);
  }, [linkedSandbox, panelWidth, novelId, dispatchNarrowDrawer, setPaletteOpen, setWritingToolsOpen]);

  React.useEffect(() => {
    if ((tab as string) === "research") setTab("archives");
  }, [tab, setTab]);

  const syncChapterRoute = React.useCallback((id: string | null) => {
    seenChapterLink.current = id;
    const route = routeRef.current;
    const params = new URLSearchParams(route.searchString);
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

  return {
    router,
    pathname,
    linkedChapterId,
    routeRef,
    seenChapterLink,
    syncChapterRoute,
    toast,
    tr,
  };
}
