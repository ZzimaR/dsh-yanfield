"use client";

import { volumeName } from "@/lib/editor/volume-label"
import Link from "next/link";
import {
  ArrowLeft,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Ellipsis,
  History, Search, ListChecks,
  Maximize2,
  Minimize2,
  Moon,
  PanelLeft,
  Settings2,
  Sparkles,
  Sun,
} from "lucide-react";
import { Dropdown, IconButton, Tooltip, type DropdownItem } from "@/components/ui/kit";
import { EditorUpdateNotice } from "@/components/settings/PluginUpdates";
import { openSettingsDialog } from "@/components/settings/open";
import { cn } from "@/lib/ui/cn";
import type { Novel } from "@/lib/types";
import type { SaveState } from "@/lib/editor/types";
import { SaveIndicator } from "./SaveIndicator";
import { SaveButton } from "./SaveButton";
import { useT } from "@/lib/i18n";

export type EditorTheme = "light" | "dark";

interface EditorHeaderProps {
  novelId: string;
  novel: Novel | null;
  volumeTitle: string | null;
  volumePosition?: number;
  reviewPosition?: number;
  /** 实时草稿标题（未保存也即时反映） */
  title: string;
  reviewing?: boolean;
  saveState: SaveState;
  lastSavedAt: string | null;
  immersive: boolean;
  leftCollapsed: boolean;
  rightCollapsed: boolean;
  theme: EditorTheme;
  onBack: () => void;
  onOverview: () => void;
  onSave: () => void;
  canSave: boolean;
  onAudit: () => void
  onResetLayout: () => void
  onBookSearch: () => void
  onOpenHistory?: () => void;
  /** 返回按钮的去向，例如「返回概览」 */
  backLabel?: string;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  onToggleImmersive: () => void;
  onToggleTheme: () => void;
  /** 当前章在全书的顺序（从 1 开始），null 表示未知/无章节 */
  chapterPosition?: number | null;
  chapterTotal?: number;
  /** 相邻章标题，用于按钮 Tooltip */
  prevChapterTitle?: string | null;
  nextChapterTitle?: string | null;
  /** 相邻章导航；到头（或章节顺序未知）时不传，按钮禁用 */
  onPrevChapter?: () => void;
  onNextChapter?: () => void;
}

/** 编辑器顶栏：返回上一级、作品名、面包屑、保存状态、主题、沉浸、AI */
export function EditorHeader({
  novelId,
  novel,
  volumeTitle,
  volumePosition,
  reviewPosition,
  title,
  reviewing = false,
  saveState,
  lastSavedAt,
  immersive,
  leftCollapsed,
  rightCollapsed,
  theme,
  onBack,
  onOverview,
  onSave,
  canSave,
  onAudit,
  onBookSearch,
  onResetLayout,
  onOpenHistory,
  backLabel,
  onToggleLeft,
  onToggleRight,
  onToggleImmersive,
  onToggleTheme,
  chapterPosition = null,
  chapterTotal = 0,
  prevChapterTitle = null,
  nextChapterTitle = null,
  onPrevChapter,
  onNextChapter,
}: EditorHeaderProps) {
  const tr = useT();
  const backText = tr(backLabel ?? "返回概览");
  const moreItems: DropdownItem[] = [
    { label: tr("全书搜索"), hint: "Ctrl ⇧ F", icon: <Search className="size-3.5" />, onSelect: onBookSearch },
    { label: tr("一致性检查"), icon: <ListChecks className="size-3.5" />, onSelect: onAudit },
    ...(onOpenHistory ? [{ label: tr("章节版本历史"), icon: <History className="size-3.5" />, onSelect: onOpenHistory }] : []),
    { label: tr("作品概览"), icon: <BookOpen className="size-3.5" />, onSelect: onOverview },
    { separator: true },
    { label: tr("恢复默认面板布局"), icon: <PanelLeft className="size-3.5" />, onSelect: onResetLayout },
    { label: tr("设置"), icon: <Settings2 className="size-3.5" />, onSelect: () => openSettingsDialog() },
  ];

  return (
    <header className="@container/editor-header yf-editor-header flex h-12 shrink-0 items-center gap-1.5 border-b border-line bg-surface/85 px-2 backdrop-blur">
      <Tooltip label={backText}>
        <IconButton label={backText} onClick={onBack}>
          <ArrowLeft className="size-4" />
        </IconButton>
      </Tooltip>

      {/* 左栏开关：放在左侧返回按钮旁（移动端用它打开目录抽屉） */}
      <Tooltip label={leftCollapsed ? tr("打开目录 (Alt+1)") : tr("收起目录 (Alt+1)")}>
        <IconButton label={tr("切换目录栏")} active={!leftCollapsed} onClick={onToggleLeft}>
          <PanelLeft className="size-4" />
        </IconButton>
      </Tooltip>

      {/* 面包屑：作品 › 卷 › 章（移动端只留作品 › 章，避免挤成一条缝） */}
      <div className="flex min-w-0 flex-1 items-center gap-1 text-[12px]">
        <Link
          href={`/novel/${novelId}`}
          onNavigate={(event) => {
            event.preventDefault();
            onOverview();
          }}
          className="min-w-0 max-w-[88px] truncate font-medium text-ink transition-colors duration-150 hover:text-accent motion-reduce:transition-none @min-[880px]/editor-header:max-w-[150px]"
          title={novel?.title ?? tr("未命名作品")}
        >
          {novel?.title ?? tr("未命名作品")}
        </Link>
        {volumeTitle ? (
          <>
            <ChevronRight className="hidden size-3 shrink-0 text-ink-4 @min-[880px]/editor-header:block" aria-hidden />
            {volumePosition === undefined ? null : (
              <span className="hidden shrink-0 text-[10.5px] tabular-nums text-ink-3 @min-[880px]/editor-header:inline">
                {tr("第{n}卷", { n: volumePosition })}
              </span>
            )}
            <span className="hidden max-w-[110px] truncate text-ink-3 @min-[880px]/editor-header:block" title={volumeTitle}>
              {volumePosition === undefined ? volumeTitle : volumeName(volumeTitle)}
            </span>
          </>
        ) : null}
        <ChevronRight className="size-3 shrink-0 text-ink-4" aria-hidden />
        {reviewPosition === undefined ? null : (
          <span className="shrink-0 text-[10.5px] tabular-nums text-ink-3" title={tr("全书第 {n} 章", { n: reviewPosition })}>
            {reviewPosition}
          </span>
        )}
        <span className="min-w-0 max-w-[200px] flex-1 truncate text-ink-2" title={title || tr("未命名章节")}>
          {title || tr("未命名章节")}
        </span>
      </div>

      {/* 上下章导航：顺序未知（如新建/移出）时不展示 */}
      {chapterPosition != null && chapterTotal > 0 ? (
        <div className="hidden shrink-0 items-center gap-0.5 @min-[760px]/editor-header:flex">
          <Tooltip label={prevChapterTitle ? tr("上一章：{title}", { title: prevChapterTitle }) : tr("上一章")}>
            <IconButton
              label={tr("上一章")}
              onClick={onPrevChapter}
              disabled={!onPrevChapter}
              className="disabled:pointer-events-none disabled:opacity-35"
            >
              <ChevronLeft className="size-4" />
            </IconButton>
          </Tooltip>
          <span
            className="select-none px-1 text-[11.5px] tabular-nums text-ink-3"
          >
            {tr("第 {n} / {total} 章", { n: chapterPosition, total: chapterTotal })}
          </span>
          <Tooltip label={nextChapterTitle ? tr("下一章：{title}", { title: nextChapterTitle }) : tr("下一章")}>
            <IconButton
              label={tr("下一章")}
              onClick={onNextChapter}
              disabled={!onNextChapter}
              className="disabled:pointer-events-none disabled:opacity-35"
            >
              <ChevronRight className="size-4" />
            </IconButton>
          </Tooltip>
        </div>
      ) : null}

      <div className="ml-auto flex shrink-0 items-center gap-1">
        <EditorUpdateNotice />
        {reviewing ? <span className="hidden shrink-0 rounded-md bg-surface-2 px-2 py-1 text-[11px] text-ink-3 @min-[480px]/editor-header:inline">{tr("审阅修订")}</span> : <>
          <SaveIndicator state={saveState} lastSavedAt={lastSavedAt} className="mr-1 hidden @min-[640px]/editor-header:inline-flex" />
          <SaveButton onSave={onSave} saving={saveState === "saving"} disabled={!canSave} />
        </>}

        <Tooltip label={tr("全书搜索")}>
          <IconButton label={tr("全书搜索")} onClick={onBookSearch} className="hidden @min-[540px]/editor-header:inline-flex">
            <Search className="size-4" />
          </IconButton>
        </Tooltip>
        <Tooltip label={tr("更多")}>
            <Dropdown
              align="end"
              width={180}
              items={moreItems}
              trigger={
                <IconButton label={tr("更多操作")}>
                  <Ellipsis className="size-4" />
                </IconButton>
              }
            />
        </Tooltip>
        <Tooltip label={immersive ? tr("退出沉浸模式 (Esc)") : tr("沉浸模式")}>
          <span className="hidden @min-[640px]/editor-header:inline-flex">
            <IconButton label={tr("沉浸模式")} active={immersive} onClick={onToggleImmersive}>
              {immersive ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}
            </IconButton>
          </span>
        </Tooltip>
        <Tooltip label={tr("切换深浅主题")}>
          <IconButton label={tr("切换主题")} onClick={onToggleTheme}>
            {theme === "dark" ? <Sun className="size-4" /> : <Moon className="size-4" />}
          </IconButton>
        </Tooltip>
        <Tooltip label={tr("AI 面板 (Alt+J)")}>
          <IconButton
            label={tr("AI 面板")}
            active={!rightCollapsed}
            onClick={onToggleRight}
            className={cn(!rightCollapsed && "text-accent")}
          >
            <Sparkles className="size-4" />
          </IconButton>
        </Tooltip>
      </div>
    </header>
  );
}
