"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { EyeOff, MapPin, Package, ShieldAlert, User } from "lucide-react";
import { useT } from "@/lib/i18n";
import type { EntityHoverEntry } from "@/lib/types";
import { cn } from "@/lib/ui/cn";
import { yanfieldPortal } from "@/lib/ui/portal";

export interface EntityHoverCardProps {
  /** 编辑器容器 DOM（用于事件委托监听 .yf-entity-hint 悬停与滚动/IME 隐藏） */
  containerRef: React.RefObject<HTMLElement | null>;
  enabled: boolean;
  entityHoverMap: Record<string, EntityHoverEntry>;
  /** 存在非空选区或弹窗遮挡时强制隐藏 */
  suppressed?: boolean;
}

interface ActiveHover {
  entityId: string;
  anchorRect: DOMRect;
}

const HOVER_SHOW_DELAY_MS = 200;
const HOVER_HIDE_DELAY_MS = 150;
const CARD_MAX_WIDTH = 300;
const CARD_ESTIMATED_HEIGHT = 240;
const VIEWPORT_MARGIN = 10;

const TYPE_LABEL_KEY: Record<EntityHoverEntry["type"], string> = {
  character: "角色",
  location: "地点",
  item: "物品",
  faction: "势力",
  concept: "概念",
};

/**
 * 沉浸态正文实体 Hover 状态浮卡（P2-2）
 * - 必须通过 createPortal(..., yanfieldPortal()) 挂入 .yf-portal，严禁挂入 document.body；
 * - 零额外请求，直读 entityHoverMap[entityId]；
 * - 自动上下/左右翻转与边界钳位；IME、滚动、按键、选区拖拽时立即隐藏且绝不抢占焦点。
 */
export function EntityHoverCard({
  containerRef,
  enabled,
  entityHoverMap,
  suppressed = false,
}: EntityHoverCardProps) {
  const tr = useT();
  const [active, setActive] = React.useState<ActiveHover | null>(null);
  const [expandedBlindSpots, setExpandedBlindSpots] = React.useState(false);
  const cardRef = React.useRef<HTMLDivElement>(null);
  const showTimerRef = React.useRef<number | null>(null);
  const hideTimerRef = React.useRef<number | null>(null);
  const pointerInCardRef = React.useRef(false);

  const clearTimers = React.useCallback(() => {
    if (showTimerRef.current !== null) {
      window.clearTimeout(showTimerRef.current);
      showTimerRef.current = null;
    }
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
  }, []);

  const hideNow = React.useCallback(() => {
    clearTimers();
    pointerInCardRef.current = false;
    setActive(null);
    setExpandedBlindSpots(false);
  }, [clearTimers]);

  React.useEffect(() => {
    if (!enabled || suppressed) hideNow();
  }, [enabled, suppressed, hideNow]);

  React.useEffect(() => {
    const container = containerRef.current;
    if (!container || !enabled || suppressed) return;

    const scheduleHide = () => {
      if (showTimerRef.current !== null) {
        window.clearTimeout(showTimerRef.current);
        showTimerRef.current = null;
      }
      if (hideTimerRef.current !== null) window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = window.setTimeout(() => {
        if (!pointerInCardRef.current) {
          setActive(null);
          setExpandedBlindSpots(false);
        }
      }, HOVER_HIDE_DELAY_MS);
    };

    const handleMouseOver = (event: MouseEvent) => {
      const sel = window.getSelection();
      if (sel && !sel.isCollapsed) return;
      const target = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-entity-id]") : null;
      if (!target || !container.contains(target)) return;
      const entityId = target.dataset.entityId;
      if (!entityId || !entityHoverMap[entityId]) return;

      if (hideTimerRef.current !== null) {
        window.clearTimeout(hideTimerRef.current);
        hideTimerRef.current = null;
      }
      if (showTimerRef.current !== null) window.clearTimeout(showTimerRef.current);
      const rect = target.getBoundingClientRect();
      showTimerRef.current = window.setTimeout(() => {
        setActive({ entityId, anchorRect: rect });
        setExpandedBlindSpots(false);
      }, HOVER_SHOW_DELAY_MS);
    };

    const handleMouseOut = (event: MouseEvent) => {
      const fromTarget = event.target instanceof HTMLElement ? event.target.closest<HTMLElement>("[data-entity-id]") : null;
      if (!fromTarget) return;
      const related = event.relatedTarget instanceof HTMLElement ? event.relatedTarget : null;
      if (related && (fromTarget.contains(related) || cardRef.current?.contains(related))) return;
      scheduleHide();
    };

    container.addEventListener("mouseover", handleMouseOver);
    container.addEventListener("mouseout", handleMouseOut);
    container.addEventListener("scroll", hideNow, { passive: true, capture: true });
    container.addEventListener("keydown", hideNow, { capture: true });
    container.addEventListener("mousedown", hideNow, { capture: true });
    container.addEventListener("compositionstart", hideNow, { capture: true });

    return () => {
      clearTimers();
      container.removeEventListener("mouseover", handleMouseOver);
      container.removeEventListener("mouseout", handleMouseOut);
      container.removeEventListener("scroll", hideNow, { capture: true });
      container.removeEventListener("keydown", hideNow, { capture: true });
      container.removeEventListener("mousedown", hideNow, { capture: true });
      container.removeEventListener("compositionstart", hideNow, { capture: true });
    };
  }, [containerRef, enabled, suppressed, entityHoverMap, hideNow, clearTimers]);

  if (!enabled || suppressed || !active) return null;
  const entry = entityHoverMap[active.entityId];
  if (!entry) return null;

  const portalRoot = yanfieldPortal();
  if (!portalRoot) return null;

  // 自动上下翻转 + 左右视口钳位（适配 390px / 860px / 1440px）
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  const cardWidth = Math.min(CARD_MAX_WIDTH, Math.max(220, vw - VIEWPORT_MARGIN * 2));
  const spaceBelow = vh - active.anchorRect.bottom - VIEWPORT_MARGIN;
  const placeAbove = spaceBelow < CARD_ESTIMATED_HEIGHT && active.anchorRect.top > spaceBelow;

  const rawLeft = active.anchorRect.left;
  const clampedLeft = Math.max(VIEWPORT_MARGIN, Math.min(rawLeft, vw - cardWidth - VIEWPORT_MARGIN));
  const style: React.CSSProperties = placeAbove
    ? {
        position: "fixed",
        left: clampedLeft,
        bottom: Math.max(VIEWPORT_MARGIN, vh - active.anchorRect.top + 6),
        width: cardWidth,
        zIndex: 60,
      }
    : {
        position: "fixed",
        left: clampedLeft,
        top: Math.min(vh - VIEWPORT_MARGIN - 80, active.anchorRect.bottom + 6),
        width: cardWidth,
        zIndex: 60,
      };

  const blindSpots = entry.epistemic?.blindSpots ?? [];
  const misinformedFacts = entry.epistemic?.misinformedFacts ?? [];
  const visibleBlindSpots = expandedBlindSpots ? blindSpots : blindSpots.slice(0, 3);
  const hiddenBlindSpotCount = Math.max(0, blindSpots.length - visibleBlindSpots.length);

  return createPortal(
    <div
      ref={cardRef}
      role="tooltip"
      tabIndex={-1}
      data-yf-entity-hover-card
      style={style}
      onMouseDown={(e) => e.preventDefault()}
      onMouseEnter={() => {
        pointerInCardRef.current = true;
        if (hideTimerRef.current !== null) {
          window.clearTimeout(hideTimerRef.current);
          hideTimerRef.current = null;
        }
      }}
      onMouseLeave={() => {
        pointerInCardRef.current = false;
        hideNow();
      }}
      className={cn(
        "rounded-lg border border-line bg-surface/95 p-3 text-[11.5px] text-ink shadow-lg backdrop-blur-sm",
      )}
    >
      {/* 标题行：实体名 + 类型标签 + 位置 */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-line/70 pb-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <User className="size-3.5 shrink-0 text-accent" />
          <span className="truncate font-semibold text-ink">{entry.name}</span>
          <span className="shrink-0 rounded bg-surface-2 px-1.5 py-0.5 text-[10px] text-ink-3">
            {tr(TYPE_LABEL_KEY[entry.type])}
          </span>
        </div>
        {entry.location ? (
          <span className="inline-flex max-w-full items-center gap-0.5 truncate text-[10.5px] text-ink-3">
            <MapPin className="size-3 shrink-0 text-ink-4" />
            <span className="truncate">{entry.location}</span>
          </span>
        ) : null}
      </div>

      {/* 物理状态 */}
      {(entry.condition || entry.inventory.length > 0) ? (
        <div className="mt-2 space-y-1 text-[11px] text-ink-2">
          {entry.condition ? (
            <div className="break-words">
              <span className="text-ink-3">{tr("体况/状态：")}</span>
              <span>{entry.condition}</span>
            </div>
          ) : null}
          {entry.inventory.length > 0 ? (
            <div className="flex items-start gap-1">
              <Package className="mt-0.5 size-3 shrink-0 text-ink-4" />
              <span className="break-words">
                <span className="text-ink-3">{tr("随身物品：")}</span>
                {entry.inventory.join("、")}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* 角色认知区（仅 character 展示） */}
      {entry.type === "character" && entry.epistemic ? (
        <div className="mt-2 space-y-2 border-t border-line/70 pt-2">
          {misinformedFacts.length > 0 ? (
            <div className="rounded border border-danger/35 bg-danger/10 p-1.5 text-[10.5px] text-danger">
              <div className="mb-1 flex items-center gap-1 font-semibold">
                <ShieldAlert className="size-3 shrink-0" />
                <span>{tr("被误导认知（角色信以为真）")}</span>
              </div>
              <ul className="list-disc space-y-0.5 pl-3.5">
                {misinformedFacts.map((item) => (
                  <li key={item.id} className="break-words">
                    {item.evidenceExcerpt || item.summary}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {blindSpots.length > 0 ? (
            <div className="space-y-1 text-[10.5px]">
              <div className="flex items-center gap-1 font-medium text-ink-2">
                <EyeOff className="size-3 shrink-0 text-ink-3" />
                <span>{tr("绝对认知盲区（严禁知晓）")}</span>
              </div>
              <ul className="list-disc space-y-0.5 pl-3.5 text-ink-3">
                {visibleBlindSpots.map((b) => (
                  <li key={b.id} className="break-words">{b.summary}</li>
                ))}
              </ul>
              {hiddenBlindSpotCount > 0 ? (
                <button
                  type="button"
                  onClick={() => setExpandedBlindSpots(true)}
                  className="text-[10.5px] text-accent hover:underline"
                >
                  {tr("展开其余 {count} 条", { count: hiddenBlindSpotCount })}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>,
    portalRoot,
  );
}
