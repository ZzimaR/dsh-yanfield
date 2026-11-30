"use client"

import * as React from "react"
import { assetUrl, useWorkspaceRevision } from "@/lib/client/workspace-revision"
import { useT } from "@/lib/i18n"
import type { MoodboardCard } from "@/lib/types"
import { cn } from "@/lib/ui/cn"
import { useElementSize } from "@/lib/ui/hooks"
import { clampMoodboardCard, MOODBOARD_HEIGHT, MOODBOARD_WIDTH, nudgeMoodboardCard } from "@/lib/universe/moodboard"

export function MoodboardCanvas({ cards, selectedId, onSelect, onMove }: {
  cards: MoodboardCard[]
  selectedId: string | null
  onSelect: (id: string | null) => void
  onMove: (card: MoodboardCard, point: { x: number; y: number }) => void
}) {
  const tr = useT()
  const workspaceRevision = useWorkspaceRevision()
  const [scrollRef, size] = useElementSize<HTMLDivElement>()
  const boardRef = React.useRef<HTMLDivElement>(null)
  const [preview, setPreview] = React.useState<{ id: string; x: number; y: number } | null>(null)
  const drag = React.useRef<{
    card: MoodboardCard
    pointerId: number
    offsetX: number
    offsetY: number
    scale: number
    startX: number
    startY: number
    moved: boolean
    lastPoint: { x: number; y: number }
  } | null>(null)
  const scale = size.width && size.height
    ? Math.max(0.45, Math.min(1, (size.width - 24) / MOODBOARD_WIDTH, (size.height - 24) / MOODBOARD_HEIGHT))
    : 1

  const startDrag = (event: React.PointerEvent<HTMLButtonElement>, card: MoodboardCard) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.focus()
    event.currentTarget.setPointerCapture(event.pointerId)
    const rect = boardRef.current?.getBoundingClientRect()
    const x = rect ? (event.clientX - rect.left) / scale : card.x
    const y = rect ? (event.clientY - rect.top) / scale : card.y
    drag.current = {
      card,
      pointerId: event.pointerId,
      offsetX: x - card.x,
      offsetY: y - card.y,
      scale,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      lastPoint: { x: card.x, y: card.y },
    }
    onSelect(card.id)
  }

  const moveDrag = (event: React.PointerEvent<HTMLElement>) => {
    const current = drag.current
    const rect = boardRef.current?.getBoundingClientRect()
    if (!current || current.pointerId !== event.pointerId || !rect) return
    const point = clampMoodboardCard({
      x: Math.round((event.clientX - rect.left) / current.scale - current.offsetX),
      y: Math.round((event.clientY - rect.top) / current.scale - current.offsetY),
    }, { width: current.card.width, height: current.card.height })
    current.lastPoint = point
    current.moved ||= Math.hypot(event.clientX - current.startX, event.clientY - current.startY) > 3
    setPreview({ id: current.card.id, ...point })
  }

  const endDrag = (event: React.PointerEvent<HTMLElement>) => {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    drag.current = null
    setPreview(null)
    if (current.moved) onMove(current.card, current.lastPoint)
  }

  return (
    <div
      ref={scrollRef}
      role="group"
      aria-label={tr("情绪板画布：拖动卡片调整位置，聚焦卡片后用方向键微调")}
      className="scroll-thin h-[520px] w-full min-w-0 overflow-auto rounded-lg border border-line bg-surface-2 p-3"
    >
      <div style={{ width: MOODBOARD_WIDTH * scale, height: MOODBOARD_HEIGHT * scale }} className="relative mx-auto">
        <div
          ref={boardRef}
          className="absolute left-0 top-0 origin-top-left rounded-md border border-line-strong bg-paper"
          style={{ width: MOODBOARD_WIDTH, height: MOODBOARD_HEIGHT, transform: `scale(${scale})` }}
          onPointerDown={(event) => { if (event.target === event.currentTarget) onSelect(null) }}
        >
          {cards.map((card) => {
            const point = preview?.id === card.id ? preview : card
            return (
              <button
                key={card.id}
                type="button"
                onPointerDown={(event) => startDrag(event, card)}
                onPointerMove={(event) => moveDrag(event)}
                onPointerUp={(event) => endDrag(event)}
                onPointerCancel={() => { drag.current = null; setPreview(null) }}
                onKeyDown={(event) => {
                  if (!event.key.startsWith("Arrow")) return
                  event.preventDefault()
                  event.stopPropagation()
                  onMove(card, nudgeMoodboardCard(card, { width: card.width, height: card.height }, event.key, event.shiftKey ? 1 : 10))
                }}
                onClick={() => onSelect(card.id)}
                aria-label={card.title ? tr("情绪板卡片：{title}", { title: card.title }) : tr("情绪板图片卡片")}
                aria-pressed={selectedId === card.id}
                className={cn(
                  "absolute touch-none overflow-hidden rounded-md border bg-surface text-left shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                  selectedId === card.id ? "border-accent ring-1 ring-accent/40" : "border-line hover:border-line-strong",
                )}
                style={{ left: point.x, top: point.y, width: card.width, height: card.height }}
              >
                {card.assetId ? (
                  <img
                    src={assetUrl(card.assetId, workspaceRevision)}
                    alt={card.title || tr("情绪板图片")}
                    draggable={false}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full flex-col p-4">
                    <p className="line-clamp-2 break-words text-[18px] font-medium leading-snug text-ink">{card.title || tr("文字卡片")}</p>
                    <p className="mt-2 line-clamp-4 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-ink-2">{card.note || tr("在卡片编辑区记录灵感")}</p>
                    {card.tags.length ? <div className="mt-auto flex flex-wrap gap-1 pt-2">{card.tags.slice(0, 4).map((tag) => <span key={tag} className="rounded-full bg-surface-2 px-2 py-0.5 text-[10px] text-ink-3">{tag}</span>)}</div> : null}
                  </div>
                )}
              </button>
            )
          })}
          {cards.length === 0 ? (
            <div className="pointer-events-none flex h-full items-center justify-center p-8 text-center text-[16px] text-ink-3">{tr("上传图片或添加文字卡片，开始拼贴灵感。")}</div>
          ) : null}
        </div>
      </div>
    </div>
  )
}
