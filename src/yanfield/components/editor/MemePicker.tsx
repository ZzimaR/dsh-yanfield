"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Search, Sparkles } from "lucide-react";
import { apiGet, apiPost } from "@/lib/client/api";
import { useToast } from "@/components/ui/kit";
import { useT } from "@/lib/i18n";
import { useYanfieldPanelBounds } from "@/lib/ui/hooks";
import { yanfieldPortal } from "@/lib/ui/portal";
import { visualViewportRect } from "@/lib/ui/visual-viewport";
import { selectionToolbarPlacement } from "@/lib/editor/selection-toolbar-position";
import { memeCooldownRemainingDays } from "@/lib/memes/cooldown";
import { cn } from "@/lib/ui/cn";
import type { Meme } from "@/lib/types";

interface MemePickerProps {
  novelId: string;
  chapterId: string | null;
  query: string;
  /** 触发文本 `/梗...` 在文档中的起止。 */
  from: number;
  to: number;
  anchor: { left: number; top: number; right: number; bottom: number };
  onPick: (meme: Meme) => void;
  onClose: () => void;
}

export function MemePicker({ novelId, chapterId, query, from, to, anchor, onPick, onClose }: MemePickerProps) {
  const tr = useT();
  const { toast } = useToast();
  const panel = useYanfieldPanelBounds();
  const ref = React.useRef<HTMLDivElement>(null);
  const [items, setItems] = React.useState<Meme[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [index, setIndex] = React.useState(0);
  const [size, setSize] = React.useState({ width: 0, height: 0 });
  const [placement, setPlacement] = React.useState<{ left: number; top: number; below: boolean } | null>(null);

  React.useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const params = new URLSearchParams({ novelId });
    if (query.trim()) params.set("q", query.trim());
    void apiGet<{ items: Meme[] }>(`/api/memes?${params.toString()}`).then((data) => {
      if (cancelled) return;
      setItems(data.items.filter((meme) => meme.enabled));
      setIndex(0);
    }).catch(() => {
      if (!cancelled) setItems([]);
    }).finally(() => {
      if (!cancelled) setLoading(false);
    });
    return () => { cancelled = true; };
  }, [novelId, query]);

  React.useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    const next = { width: node.offsetWidth, height: node.offsetHeight };
    setSize((prev) => prev.width === next.width && prev.height === next.height ? prev : next);
  }, [items.length]);

  React.useLayoutEffect(() => {
    if (!size.width || !size.height) return;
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
      anchor: { left: anchor.left, top: anchor.top, width: Math.max(1, anchor.right - anchor.left), height: Math.max(1, anchor.bottom - anchor.top) },
      panel: panelRect,
      viewport,
      toolbar: size,
      gap: 6,
    }));
  }, [anchor.left, anchor.top, anchor.right, anchor.bottom, panel?.left, panel?.top, panel?.width, panel?.height, size.width, size.height]);

  const pick = React.useCallback((meme: Meme) => {
    onPick(meme);
    if (chapterId) {
      void apiPost(`/api/memes/${encodeURIComponent(meme.id)}/use`, { novelId, chapterId }).catch(() => undefined);
    }
    toast({ title: tr("已插入热梗"), description: meme.phrase, tone: "success" });
  }, [chapterId, novelId, onPick, toast, tr]);

  React.useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (ref.current && !event.composedPath().includes(ref.current)) onClose();
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    return () => window.removeEventListener("pointerdown", onPointerDown, true);
  }, [onClose]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); onClose(); return; }
      if (event.key === "ArrowDown") { event.preventDefault(); setIndex((current) => Math.min(items.length - 1, current + 1)); return; }
      if (event.key === "ArrowUp") { event.preventDefault(); setIndex((current) => Math.max(0, current - 1)); return; }
      if (event.key === "Enter" && items[index]) { event.preventDefault(); event.stopPropagation(); pick(items[index]); }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [index, items, onClose, pick]);

  const style: React.CSSProperties = placement
    ? {
        left: placement.left,
        top: placement.top,
        transform: placement.below ? "translateX(-50%)" : "translate(-50%, -100%)",
      }
    : { left: 0, top: 0, visibility: "hidden" };

  return createPortal(
    <div
      ref={ref}
      data-yf-layout="meme-picker"
      className="@container/meme-picker fixed z-50 w-[min(320px,calc(100vw-16px))] overflow-hidden rounded-lg border border-line bg-surface shadow-float"
      style={style}
      role="dialog"
      aria-label={tr("选择热梗")}
    >
      <div className="flex items-center gap-1.5 border-b border-line px-2.5 py-2 text-[11px] text-ink-3">
        <Search className="size-3" aria-hidden />
        <span className="truncate">{query ? tr("搜索“{query}”", { query }) : tr("选择一条热梗插入")}</span>
        <span className="ml-auto shrink-0 text-[9.5px] text-ink-4">{tr("↑↓ 选择 · Enter 插入 · Esc 关闭")}</span>
      </div>
      <div className="max-h-64 overflow-y-auto scroll-thin p-1.5">
        {loading ? <p className="px-2 py-3 text-[11px] text-ink-3">{tr("加载中…")}</p> : items.length ? items.map((meme, itemIndex) => {
          const cooling = memeCooldownRemainingDays(meme, Date.now());
          return (
            <button
              key={meme.id}
              type="button"
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => pick(meme)}
              onMouseEnter={() => setIndex(itemIndex)}
              className={cn(
                "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left transition-colors",
                itemIndex === index ? "bg-accent-soft text-ink" : "text-ink-2 hover:bg-surface-2",
              )}
            >
              <Sparkles className="size-3.5 shrink-0 text-accent" aria-hidden />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12px] font-medium">{meme.phrase}</span>
                <span className="mt-0.5 flex items-center gap-1 text-[9.5px] text-ink-3">
                  <span>{meme.category}</span>
                  {cooling > 0 ? <span className="text-gold">· {tr("冷却 {count} 天", { count: cooling })}</span> : null}
                </span>
              </span>
              <span className="shrink-0 text-[9px] text-ink-4">{tr("插入")}</span>
            </button>
          );
        }) : (
          <p className="px-2 py-4 text-center text-[11px] text-ink-3">{tr("没有匹配的热梗。可在左栏“热梗”里新建。")}</p>
        )}
      </div>
      <div className="border-t border-line px-2.5 py-1.5 text-[9px] text-ink-4">{tr("本地库 · 不请求外部热搜")}</div>
    </div>,
    yanfieldPortal(),
  );
}
