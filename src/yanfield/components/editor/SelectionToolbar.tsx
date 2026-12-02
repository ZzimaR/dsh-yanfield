"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Bold, BookmarkPlus, Copy, Highlighter, Italic, LockKeyhole, MoreHorizontal, Sparkles } from "lucide-react";
import { apiGet, apiPatch, apiPost } from "@/lib/client/api";
import { useToast } from "@/components/ui/kit";
import type { AppSettings } from "@/lib/types";
import type { Editor } from "@tiptap/react";
import { cn } from "@/lib/ui/cn";
import type { SelectionInfo } from "@/lib/editor/types";
import { useT } from "@/lib/i18n";
import { useMediaQuery, useYanfieldPanelBounds } from "@/lib/ui/hooks";
import { yanfieldPortal } from "@/lib/ui/portal";
import { visualViewportRect } from "@/lib/ui/visual-viewport";
import {
  selectionToolbarPlacement,
  type ToolbarPlacement,
  type ToolbarSize,
} from "@/lib/editor/selection-toolbar-position";

interface SelectionToolbarProps {
  editor: Editor | null;
  selection: SelectionInfo;
  chapterId: string;
  novelId: string;
  onAskAi: () => void;
  /** 窄屏抽屉或弹层打开时隐藏，避免浮在被覆盖的正文上 */
  hidden?: boolean;
}

const ACTION_CLASS =
  "inline-flex size-7 items-center justify-center rounded-sm text-ink-2 transition-colors duration-150 hover:bg-surface-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/40";
const TOUCH_ACTION_CLASS = "min-h-10 min-w-10";

/**
 * Floating selection toolbar. Geometry comes from ProseMirror's coordsAtPos
 * (Shadow DOM safe) and is clamped to the plugin panel ∩ visual viewport.
 */
export function SelectionToolbar({ editor, selection, chapterId, novelId, onAskAi, hidden = false }: SelectionToolbarProps) {
  const tr = useT();
  const { toast } = useToast();
  const panel = useYanfieldPanelBounds();
  const coarsePointer = useMediaQuery("(pointer: coarse)");
  const touchTarget = coarsePointer || (panel?.width ?? 0) < 480;
  const toolbarRef = React.useRef<HTMLDivElement>(null);
  const moreRef = React.useRef<HTMLSpanElement>(null);
  const moreMenuRef = React.useRef<HTMLDivElement>(null);
  const [moreOpen, setMoreOpen] = React.useState(false);
  const [size, setSize] = React.useState<ToolbarSize>({ width: 0, height: 0 });
  const [placement, setPlacement] = React.useState<ToolbarPlacement | null>(null);
  const [geometryTick, setGeometryTick] = React.useState(0);

  const currentText = React.useCallback((): string => {
    if (!editor) return "";
    const { from, to } = editor.state.selection;
    if (from === to) return "";
    return editor.state.doc.textBetween(Math.min(from, to), Math.max(from, to), "\n");
  }, [editor]);

  // Recompute after selection, panel, viewport, or explicit pointer/selection events.
  React.useLayoutEffect(() => {
    if (!editor || selection.empty || size.width <= 0 || size.height <= 0) {
      setPlacement(null);
      return;
    }
    const current = editor.state.selection;
    if (current.empty) {
      setPlacement(null);
      return;
    }
    const from = Math.min(current.from, current.to);
    const to = Math.max(current.from, current.to);
    let start: { left: number; right: number; top: number; bottom: number };
    let end: { left: number; right: number; top: number; bottom: number };
    try {
      start = editor.view.coordsAtPos(from);
      end = editor.view.coordsAtPos(to);
    } catch {
      setPlacement(null);
      return;
    }
    const anchorLeft = Math.min(start.left, end.left);
    const anchorTop = Math.min(start.top, end.top);
    const anchorRight = Math.max(start.right, end.right);
    const anchorBottom = Math.max(start.bottom, end.bottom);
    const panelRect = panel ?? { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    const viewport = window.visualViewport
      ? visualViewportRect({
          width: window.visualViewport.width,
          height: window.visualViewport.height,
          offsetLeft: window.visualViewport.offsetLeft,
          offsetTop: window.visualViewport.offsetTop,
        })
      : undefined;
    setPlacement(selectionToolbarPlacement({
      anchor: {
        left: anchorLeft,
        top: anchorTop,
        width: Math.max(1, anchorRight - anchorLeft),
        height: Math.max(1, anchorBottom - anchorTop),
      },
      panel: panelRect,
      viewport,
      toolbar: size,
    }));
  }, [editor, selection.empty, selection.from, selection.to, panel?.left, panel?.top, panel?.width, panel?.height, size.width, size.height, geometryTick]);

  // Measure after the first hidden render, then the geometry effect can place it.
  React.useLayoutEffect(() => {
    const node = toolbarRef.current;
    if (!node) return;
    const width = node.offsetWidth;
    const height = node.offsetHeight;
    setSize((prev) => prev.width === width && prev.height === height ? prev : { width, height });
  }, [selection.from, selection.to, touchTarget, geometryTick]);

  React.useEffect(() => {
    if (!editor || selection.empty) return;
    const dom = editor.view.dom;
    const bump = () => setGeometryTick((value) => value + 1);
    const hide = () => setPlacement(null);
    const viewport = window.visualViewport;
    dom.addEventListener("pointerup", bump);
    dom.addEventListener("selectionchange", bump);
    dom.ownerDocument.addEventListener("selectionchange", bump);
    editor.on("selectionUpdate", bump);
    window.addEventListener("resize", bump);
    window.addEventListener("scroll", hide, true);
    viewport?.addEventListener("resize", bump);
    viewport?.addEventListener("scroll", bump);
    return () => {
      dom.removeEventListener("pointerup", bump);
      dom.removeEventListener("selectionchange", bump);
      dom.ownerDocument.removeEventListener("selectionchange", bump);
      editor.off("selectionUpdate", bump);
      window.removeEventListener("resize", bump);
      window.removeEventListener("scroll", hide, true);
      viewport?.removeEventListener("resize", bump);
      viewport?.removeEventListener("scroll", bump);
    };
  }, [editor, selection.empty]);

  React.useEffect(() => {
    if (!moreOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const path = event.composedPath();
      if (path.includes(moreRef.current as EventTarget) || path.includes(moreMenuRef.current as EventTarget)) return;
      setMoreOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMoreOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [moreOpen]);

  React.useEffect(() => {
    setMoreOpen(false);
  }, [selection.from, selection.to, hidden]);

  if (!editor || selection.empty || hidden || typeof document === "undefined") return null;

  const bind = (action: () => void) => ({
    onPointerDown: (event: React.PointerEvent<HTMLButtonElement>) => {
      event.preventDefault();
      action();
    },
    onClick: (event: React.MouseEvent<HTMLButtonElement>) => {
      // Keyboard activation (Enter/Space) has detail === 0; mouse/touch already ran on pointerdown.
      if (event.detail === 0) {
        event.preventDefault();
        action();
      }
    },
  });

  const collectAsMeme = () => {
    const text = currentText().trim();
    if (!text || !chapterId || !novelId) return;
    void apiPost("/api/memes", {
      novelId,
      chapterId,
      phrase: text,
      category: "正文划词",
      source: "正文划词",
    }).then((meme) => {
      toast({ title: tr("已收为热梗"), description: (meme as { phrase?: string }).phrase, tone: "success" });
    }).catch((error: unknown) => {
      toast({ title: tr("收为热梗失败"), description: error instanceof Error ? error.message : tr("请稍后重试"), tone: "error" });
    });
    setMoreOpen(false);
  };

  const copySelection = () => {
    const text = currentText();
    if (!text) return;
    void navigator.clipboard?.writeText(text).catch(() => undefined);
    setMoreOpen(false);
  };

  const bookmarkSelection = () => {
    const text = currentText().trim();
    if (!text) return;
    void apiGet<AppSettings>("/api/settings").then((settings) => {
      const snippet = { id: `gs-sel-${Date.now()}`, tag: "选区", text, createdAt: new Date().toISOString() };
      return apiPatch("/api/settings", { goldenSnippets: [snippet, ...(settings.goldenSnippets ?? [])].slice(0, 200) });
    }).then(() => toast({ title: tr("已存入金句库"), tone: "success" })).catch(() => toast({ title: tr("保存失败"), tone: "error" }));
    setMoreOpen(false);
  };

  const style: React.CSSProperties = placement
    ? {
        left: placement.left,
        top: placement.top,
        transform: placement.below ? "translateX(-50%)" : "translate(-50%, -100%)",
        touchAction: "manipulation",
      }
    : { left: 0, top: 0, visibility: "hidden", touchAction: "manipulation" };

  return createPortal(
    <div
      ref={toolbarRef}
      data-yf-selection-toolbar
      className="fixed z-50 flex items-center gap-0.5 rounded-md border border-line bg-surface px-1 py-1 shadow-float fade-in"
      style={style}
      role="toolbar"
      aria-label={tr("选区工具条")}
    >
      <span className="px-1 text-[10.5px] tabular-nums text-ink-4">{selection.text.length}</span>
      <button
        type="button"
        className={cn(ACTION_CLASS, touchTarget && TOUCH_ACTION_CLASS, "touch-manipulation", editor.isActive("bold") && "bg-accent-soft text-accent")}
        title={tr("加粗 (Ctrl/Cmd+B)")}
        aria-label={tr("加粗 (Ctrl/Cmd+B)")}
        {...bind(() => editor.chain().focus().toggleBold().run())}
      >
        <Bold className="size-3.5" aria-hidden />
      </button>
      <button
        type="button"
        className={cn(ACTION_CLASS, touchTarget && TOUCH_ACTION_CLASS, "touch-manipulation", editor.isActive("italic") && "bg-accent-soft text-accent")}
        title={tr("斜体 (Ctrl/Cmd+I)")}
        aria-label={tr("斜体 (Ctrl/Cmd+I)")}
        {...bind(() => editor.chain().focus().toggleItalic().run())}
      >
        <Italic className="size-3.5" aria-hidden />
      </button>
      <button
        type="button"
        className={cn(ACTION_CLASS, touchTarget && TOUCH_ACTION_CLASS, "touch-manipulation", editor.isActive("highlight") && "bg-accent-soft text-accent")}
        title={tr("高亮")}
        aria-label={tr("高亮")}
        {...bind(() => editor.chain().focus().toggleHighlight().run())}
      >
        <Highlighter className="size-3.5" aria-hidden />
      </button>
      <span className="mx-0.5 h-4 w-px bg-line" aria-hidden />
      <button
        type="button"
        className={cn(ACTION_CLASS, touchTarget && TOUCH_ACTION_CLASS, "touch-manipulation text-accent")}
        title={tr("锁定金句")}
        aria-label={tr("锁定金句")}
        {...bind(() => {
          const quote = currentText().trim();
          if (!quote || !chapterId) return;
          void apiPost(`/api/chapters/${chapterId}/locks`, { quote })
            .then(() => {
              toast({ title: tr("已锁定金句"), tone: "success" });
              window.dispatchEvent(new CustomEvent("yanfield:chapter-locks-changed"));
            })
            .catch((error: unknown) => {
              toast({
                title: tr("锁定失败"),
                description: error instanceof Error ? error.message : tr("请稍后重试"),
                tone: "error",
              });
            });
        })}
      >
        <LockKeyhole className="size-3.5" aria-hidden />
      </button>
      <span className="mx-0.5 h-4 w-px bg-line" aria-hidden />
      {!touchTarget ? (
        <>
          <button
            type="button"
            className={cn(ACTION_CLASS, "touch-manipulation")}
            title={tr("复制选中文本")}
            aria-label={tr("复制选中文本")}
            {...bind(copySelection)}
          >
            <Copy className="size-3.5" aria-hidden />
          </button>
          <button
            type="button"
            className={cn(ACTION_CLASS, "touch-manipulation text-accent")}
            title={tr("收藏为金句")}
            aria-label={tr("收藏为金句")}
            {...bind(bookmarkSelection)}
          >
            <BookmarkPlus className="size-3.5" aria-hidden />
          </button>
          <button
            type="button"
            className={cn(ACTION_CLASS, "touch-manipulation text-accent")}
            title={tr("收为热梗")}
            aria-label={tr("收为热梗")}
            {...bind(collectAsMeme)}
          >
            <Sparkles className="size-3.5" aria-hidden />
          </button>
        </>
      ) : (
        <span ref={moreRef} className="relative inline-flex">
          <button
            type="button"
            className={cn(ACTION_CLASS, TOUCH_ACTION_CLASS, "touch-manipulation")}
            title={tr("更多")}
            aria-label={tr("更多")}
            aria-haspopup="menu"
            aria-expanded={moreOpen}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => setMoreOpen((value) => !value)}
          >
            <MoreHorizontal className="size-4" aria-hidden />
          </button>
          {moreOpen ? (
            <div
              ref={moreMenuRef}
              role="menu"
              className="absolute right-0 top-full z-10 mt-1 w-44 rounded-md border border-line bg-surface p-1 shadow-float"
            >
              <button type="button" role="menuitem" className="flex min-h-10 w-full items-center gap-2 rounded-sm px-2.5 text-left text-[12px] text-ink-2 hover:bg-surface-2" onClick={copySelection}>
                <Copy className="size-3.5" aria-hidden />{tr("复制选中文本")}
              </button>
              <button type="button" role="menuitem" className="flex min-h-10 w-full items-center gap-2 rounded-sm px-2.5 text-left text-[12px] text-ink-2 hover:bg-surface-2" onClick={bookmarkSelection}>
                <BookmarkPlus className="size-3.5" aria-hidden />{tr("收藏为金句")}
              </button>
              <button type="button" role="menuitem" className="flex min-h-10 w-full items-center gap-2 rounded-sm px-2.5 text-left text-[12px] text-accent hover:bg-surface-2" onClick={collectAsMeme}>
                <Sparkles className="size-3.5" aria-hidden />{tr("收为热梗")}
              </button>
            </div>
          ) : null}
        </span>
      )}
      <button
        type="button"
        className={cn(ACTION_CLASS, touchTarget && TOUCH_ACTION_CLASS, "touch-manipulation text-accent")}
        title={tr("把选中文本交给 AI")}
        aria-label={tr("把选中文本交给 AI")}
        {...bind(onAskAi)}
      >
        <Sparkles className="size-3.5" aria-hidden />
      </button>
    </div>,
    yanfieldPortal(),
  );
}
