"use client"

import * as React from "react"
import { Crosshair, MapPin, Minus, Move, Pencil, Plus, Trash2 } from "lucide-react"
import { Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, Input, Segmented, Select, Textarea } from "@/components/ui/kit"
import { apiDelete, apiPost } from "@/lib/client/api"
import { useT } from "@/lib/i18n"
import type { ChapterSummary, Character, Location, MapLocation, MigrationEvent, Universe, UniverseMember } from "@/lib/types"
import { cn } from "@/lib/ui/cn"
import { useElementSize } from "@/lib/ui/hooks"
import {
  clampMapPoint,
  clampMapScale,
  MAP_HEIGHT,
  MAP_WIDTH,
  nudgeMapPoint,
  screenToWorld,
  zoomMapViewport,
  type MapViewport,
} from "@/lib/universe/map"
import {
  useUniverseList,
  useUniverseResource,
  useUniverseWrite,
  WorkbenchError,
  WorkbenchLoading,
  type UniverseWrite,
} from "./workbench-shared"

interface NovelTreeData {
  volumes: { chapters: ChapterSummary[] }[]
  looseChapters: ChapterSummary[]
}

function NodeEditor({ novelId, scope, universeId, node, nodes, locations, initialPoint, write, refresh, onSaved, onCancel }: {
  novelId: string
  scope: "novel" | "universe"
  universeId: string | null
  node?: MapLocation
  nodes: MapLocation[]
  locations: Location[]
  initialPoint?: { x: number; y: number }
  write: UniverseWrite
  refresh: () => Promise<unknown>
  onSaved: (item: MapLocation) => void
  onCancel: () => void
}) {
  const tr = useT()
  const [name, setName] = React.useState(node?.name ?? "")
  const [summary, setSummary] = React.useState(node?.summary ?? "")
  const [parentId, setParentId] = React.useState(node?.parentId ?? "")
  const [sourceLocationId, setSourceLocationId] = React.useState(node?.sourceLocationId ?? "")
  const [x, setX] = React.useState(String(Math.round(node?.x ?? initialPoint?.x ?? MAP_WIDTH / 2)))
  const [y, setY] = React.useState(String(Math.round(node?.y ?? initialPoint?.y ?? MAP_HEIGHT / 2)))
  const [saving, setSaving] = React.useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim() || (scope === "universe" && !universeId)) return
    setSaving(true)
    const body = {
      name: name.trim(),
      summary,
      parentId: parentId || null,
      sourceLocationId: scope === "novel" ? sourceLocationId || null : null,
      x: Number(x),
      y: Number(y),
    }
    const saved = node
      ? await write.update(`/api/map-locations/${node.id}`, node, body, refresh, tr("地图节点已保存"), onCancel)
      : await write.create(() => apiPost<MapLocation>("/api/map-locations", {
          ...body,
          novelId: scope === "novel" ? novelId : null,
          universeId: scope === "universe" ? universeId : null,
        }), tr("地图节点已创建"))
    setSaving(false)
    if (saved) onSaved(saved)
  }

  return (
    <Card className="p-3">
      <h3 className="text-[12.5px] font-medium text-ink">{node ? tr("编辑地图节点") : tr("创建地图节点")}</h3>
      <form className="mt-3 space-y-3" onSubmit={(event) => void submit(event)}>
        <Input label={tr("节点名称")} value={name} onChange={(event) => setName(event.target.value)} required autoFocus />
        <Textarea label={tr("节点摘要")} value={summary} onChange={(event) => setSummary(event.target.value)} className="min-h-16" />
        <Select
          label={tr("父级节点")}
          value={parentId}
          onChange={(event) => setParentId(event.target.value)}
          options={nodes.filter((item) => item.id !== node?.id).map((item) => ({ value: item.id, label: item.name }))}
          placeholder={tr("无父级")}
        />
        {scope === "novel" ? (
          <Select
            label={tr("来源地点")}
            hint={tr("可选")}
            value={sourceLocationId}
            onChange={(event) => setSourceLocationId(event.target.value)}
            options={locations.map((location) => ({ value: location.id, label: location.name }))}
            placeholder={tr("不关联地点卡")}
          />
        ) : null}
        <div className="grid grid-cols-2 gap-2">
          <Input label={tr("X 坐标")} type="number" min={0} max={MAP_WIDTH} value={x} onChange={(event) => setX(event.target.value)} required />
          <Input label={tr("Y 坐标")} type="number" min={0} max={MAP_HEIGHT} value={y} onChange={(event) => setY(event.target.value)} required />
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>{tr("取消")}</Button>
          <Button type="submit" variant="primary" size="sm" loading={saving} disabled={!name.trim()}>{tr("保存")}</Button>
        </div>
      </form>
    </Card>
  )
}

function MigrationEditor({ novelId, nodes, characters, chapters, write, onSaved, onCancel }: {
  novelId: string
  nodes: MapLocation[]
  characters: Character[]
  chapters: ChapterSummary[]
  write: UniverseWrite
  onSaved: (item: MigrationEvent) => void
  onCancel: () => void
}) {
  const tr = useT()
  const [characterId, setCharacterId] = React.useState("")
  const [chapterId, setChapterId] = React.useState("")
  const [fromLocationId, setFromLocationId] = React.useState("")
  const [toLocationId, setToLocationId] = React.useState("")
  const [storyTime, setStoryTime] = React.useState("")
  const [note, setNote] = React.useState("")
  const [saving, setSaving] = React.useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!characterId || (!fromLocationId && !toLocationId)) return
    setSaving(true)
    const saved = await write.create(() => apiPost<MigrationEvent>("/api/migrations", {
      novelId,
      characterId,
      chapterId: chapterId || null,
      fromLocationId: fromLocationId || null,
      toLocationId: toLocationId || null,
      storyTime,
      note,
    }), tr("迁徙事件已创建"))
    setSaving(false)
    if (saved) onSaved(saved)
  }

  return (
    <Card className="p-3">
      <h3 className="text-[12.5px] font-medium text-ink">{tr("创建迁徙事件")}</h3>
      <form className="mt-3 space-y-3" onSubmit={(event) => void submit(event)}>
        <Select label={tr("角色")} value={characterId} onChange={(event) => setCharacterId(event.target.value)} options={characters.map((character) => ({ value: character.id, label: character.name }))} placeholder={tr("选择角色")} required />
        <Select label={tr("章节")} value={chapterId} onChange={(event) => setChapterId(event.target.value)} options={chapters.map((chapter) => ({ value: chapter.id, label: chapter.title }))} placeholder={tr("不关联章节")} />
        <div className="grid gap-2 sm:grid-cols-2">
          <Select label={tr("起点")} value={fromLocationId} onChange={(event) => setFromLocationId(event.target.value)} options={nodes.map((node) => ({ value: node.id, label: node.name }))} placeholder={tr("无起点")} />
          <Select label={tr("终点")} value={toLocationId} onChange={(event) => setToLocationId(event.target.value)} options={nodes.map((node) => ({ value: node.id, label: node.name }))} placeholder={tr("无终点")} />
        </div>
        <Input label={tr("故事时间")} value={storyTime} onChange={(event) => setStoryTime(event.target.value)} placeholder={tr("例如：第三天清晨")} />
        <Textarea label={tr("事件备注")} value={note} onChange={(event) => setNote(event.target.value)} className="min-h-16" />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>{tr("取消")}</Button>
          <Button type="submit" variant="primary" size="sm" loading={saving} disabled={!characterId || (!fromLocationId && !toLocationId)}>{tr("创建")}</Button>
        </div>
      </form>
    </Card>
  )
}

export function MapPanel({ novelId, wide }: { novelId: string; wide: boolean }) {
  const tr = useT()
  const write = useUniverseWrite()
  const universesApi = useUniverseList<Universe>("/api/universes")
  const [scope, setScope] = React.useState<"novel" | "universe">("novel")
  const [universeId, setUniverseId] = React.useState<string | null>(null)
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [nodeEditor, setNodeEditor] = React.useState<{ mode: "create"; point?: { x: number; y: number } } | { mode: "edit"; item: MapLocation } | null>(null)
  const [migrationEditor, setMigrationEditor] = React.useState(false)
  const [deleteNode, setDeleteNode] = React.useState<MapLocation | null>(null)
  const [deleteMigration, setDeleteMigration] = React.useState<MigrationEvent | null>(null)
  const [deleting, setDeleting] = React.useState(false)
  const [viewport, setViewport] = React.useState<MapViewport>({ x: 0, y: 0, scale: 1 })
  const [dragPreview, setDragPreview] = React.useState<{ id: string; x: number; y: number } | null>(null)
  const [viewRef, size] = useElementSize<HTMLDivElement>()
  const drag = React.useRef<{
    id: string
    pointerId: number
    offsetX: number
    offsetY: number
    startX: number
    startY: number
    moved: boolean
    lastPoint: { x: number; y: number }
  } | null>(null)
  const pan = React.useRef<{ pointerId: number; startX: number; startY: number; viewport: MapViewport } | null>(null)

  const novelMapApi = useUniverseList<MapLocation>(`/api/map-locations?novelId=${encodeURIComponent(novelId)}`)
  const universeMapApi = useUniverseList<MapLocation>(universeId ? `/api/map-locations?universeId=${encodeURIComponent(universeId)}` : null)
  const locationsApi = useUniverseList<Location>(`/api/locations?novelId=${encodeURIComponent(novelId)}`)
  const membersApi = useUniverseList<UniverseMember>(universeId ? `/api/universes/${universeId}/members` : null)
  const charactersApi = useUniverseList<Character>(`/api/characters?novelId=${encodeURIComponent(novelId)}`)
  const migrationsApi = useUniverseList<MigrationEvent>(`/api/migrations?novelId=${encodeURIComponent(novelId)}`)
  const treeApi = useUniverseResource<NovelTreeData>(`/api/novels/${novelId}/tree?view=summary`)
  const chapters = React.useMemo(() => [
    ...(treeApi.data?.volumes.flatMap((volume) => volume.chapters) ?? []),
    ...(treeApi.data?.looseChapters ?? []),
  ], [treeApi.data])

  React.useEffect(() => {
    if (universeId && universesApi.items.some((item) => item.id === universeId)) return
    setUniverseId(universesApi.items[0]?.id ?? null)
  }, [universeId, universesApi.items])

  const visibleNodes = scope === "novel" ? novelMapApi.items : universeMapApi.items
  const selected = visibleNodes.find((node) => node.id === selectedId) ?? null
  const universeMember = membersApi.items.some((member) => member.novelId === novelId)
  const migrationNodes = React.useMemo(() => {
    const items = [...novelMapApi.items, ...(universeMember ? universeMapApi.items : [])]
    return items.filter((item, index) => items.findIndex((entry) => entry.id === item.id) === index)
  }, [novelMapApi.items, universeMapApi.items, universeMember])
  const nodeTitles = React.useMemo(() => new Map(migrationNodes.map((node) => [node.id, node.name])), [migrationNodes])
  const characterTitles = React.useMemo(() => new Map(charactersApi.items.map((character) => [character.id, character.name])), [charactersApi.items])
  const chapterTitles = React.useMemo(() => new Map(chapters.map((chapter) => [chapter.id, chapter.title])), [chapters])

  const fit = React.useCallback(() => {
    if (!size.width || !size.height) return
    const scale = clampMapScale(Math.min((size.width - 24) / MAP_WIDTH, (size.height - 24) / MAP_HEIGHT))
    setViewport({
      scale,
      x: (size.width - MAP_WIDTH * scale) / 2,
      y: (size.height - MAP_HEIGHT * scale) / 2,
    })
  }, [size.width, size.height])

  const scopeKey = scope === "novel" ? novelId : universeId
  React.useEffect(() => {
    setSelectedId(null)
    setNodeEditor(null)
    drag.current = null
    pan.current = null
    setDragPreview(null)
    fit()
  }, [scopeKey, fit])

  const zoom = (factor: number) => {
    setViewport((current) => zoomMapViewport(current, current.scale * factor, { x: size.width / 2, y: size.height / 2 }))
  }

  const refreshNodeScope = (node: MapLocation) => node.novelId ? novelMapApi.refresh : universeMapApi.refresh
  const saveNodePoint = async (node: MapLocation, point: { x: number; y: number }) => {
    const saved = await write.update(`/api/map-locations/${node.id}`, node, point, refreshNodeScope(node), tr("节点位置已保存"))
    if (saved) {
      const api = saved.novelId ? novelMapApi : universeMapApi
      api.setItems((prev) => prev.map((item) => item.id === saved.id ? saved : item))
    }
  }

  const pointFromClient = (clientX: number, clientY: number) => {
    const rect = viewRef.current?.getBoundingClientRect()
    if (!rect) return { x: 0, y: 0 }
    return screenToWorld({ x: clientX - rect.left, y: clientY - rect.top }, viewport)
  }

  const startNodeDrag = (event: React.PointerEvent<HTMLButtonElement>, node: MapLocation) => {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.focus()
    event.currentTarget.setPointerCapture(event.pointerId)
    const point = pointFromClient(event.clientX, event.clientY)
    drag.current = {
      id: node.id,
      pointerId: event.pointerId,
      offsetX: point.x - node.x,
      offsetY: point.y - node.y,
      startX: event.clientX,
      startY: event.clientY,
      moved: false,
      lastPoint: { x: node.x, y: node.y },
    }
    setSelectedId(node.id)
  }

  const moveNodeDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    const point = pointFromClient(event.clientX, event.clientY)
    const next = clampMapPoint({ x: Math.round(point.x - current.offsetX), y: Math.round(point.y - current.offsetY) })
    current.lastPoint = next
    current.moved ||= Math.hypot(event.clientX - current.startX, event.clientY - current.startY) > 3
    setDragPreview({ id: current.id, ...next })
  }

  const endNodeDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = drag.current
    if (!current || current.pointerId !== event.pointerId) return
    drag.current = null
    setDragPreview(null)
    if (!current.moved) return
    const node = visibleNodes.find((item) => item.id === current.id)
    if (node) void saveNodePoint(node, current.lastPoint)
  }

  const startPan = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest("button")) return
    event.currentTarget.setPointerCapture(event.pointerId)
    pan.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, viewport }
  }

  const movePan = (event: React.PointerEvent<HTMLDivElement>) => {
    const current = pan.current
    if (!current || current.pointerId !== event.pointerId) return
    setViewport({
      ...current.viewport,
      x: current.viewport.x + event.clientX - current.startX,
      y: current.viewport.y + event.clientY - current.startY,
    })
  }

  const endPan = (event: React.PointerEvent<HTMLDivElement>) => {
    if (pan.current?.pointerId === event.pointerId) pan.current = null
  }

  const nudgeNode = (event: React.KeyboardEvent<HTMLButtonElement>, node: MapLocation) => {
    if (!event.key.startsWith("Arrow")) return
    event.preventDefault()
    event.stopPropagation()
    void saveNodePoint(node, nudgeMapPoint(node, event.key, event.shiftKey ? 1 : 10))
  }

  const confirmNodeDelete = async () => {
    if (!deleteNode) return
    setDeleting(true)
    const ok = await write.remove(() => apiDelete(`/api/map-locations/${deleteNode.id}`), tr("地图节点已删除"))
    setDeleting(false)
    if (ok) {
      setDeleteNode(null)
      setSelectedId(null)
      await refreshNodeScope(deleteNode)
      await migrationsApi.refresh()
    }
  }

  const confirmMigrationDelete = async () => {
    if (!deleteMigration) return
    setDeleting(true)
    const ok = await write.remove(() => apiDelete(`/api/migrations/${deleteMigration.id}`), tr("迁徙事件已删除"))
    setDeleting(false)
    if (ok) {
      setDeleteMigration(null)
      await migrationsApi.refresh()
    }
  }

  const activeMapApi = scope === "novel" ? novelMapApi : universeMapApi

  return (
    <div className="min-w-0 space-y-4 p-4">
      <div className={cn("grid min-w-0 gap-4", wide ? "grid-cols-[280px_minmax(0,1fr)]" : "grid-cols-1")}>
        <section className="min-w-0 space-y-3" aria-label={tr("地图设置")}>
          <Card className="p-3">
            <h3 className="text-[12.5px] font-medium text-ink">{tr("地图范围")}</h3>
            <Segmented
              className="mt-2 w-full"
              size="sm"
              value={scope}
              onChange={(value) => setScope(value as "novel" | "universe")}
              options={[{ value: "novel", label: tr("本作品") }, { value: "universe", label: tr("宇宙") }]}
            />
            {scope === "universe" ? (
              <Select
                className="mt-3"
                label={tr("选择宇宙")}
                value={universeId ?? ""}
                onChange={(event) => setUniverseId(event.target.value || null)}
                options={universesApi.items.map((universe) => ({ value: universe.id, label: universe.name }))}
                placeholder={tr("选择宇宙")}
              />
            ) : null}
            <div className="mt-3 flex items-center justify-between gap-2">
              <span className="text-[11.5px] text-ink-3">{tr("{count} 个节点", { count: visibleNodes.length })}</span>
              <Button size="sm" variant="secondary" icon={<Plus className="size-3.5" />} disabled={scope === "universe" && !universeId} onClick={() => setNodeEditor({ mode: "create" })}>{tr("添加节点")}</Button>
            </div>
          </Card>

          {nodeEditor ? (
            <NodeEditor
              key={nodeEditor.mode === "edit" ? `${nodeEditor.item.id}:${nodeEditor.item.updatedAt}` : `create:${nodeEditor.point?.x ?? ""}:${nodeEditor.point?.y ?? ""}`}
              novelId={novelId}
              scope={scope}
              universeId={universeId}
              node={nodeEditor.mode === "edit" ? nodeEditor.item : undefined}
              nodes={visibleNodes}
              locations={locationsApi.items}
              initialPoint={nodeEditor.mode === "create" ? nodeEditor.point : undefined}
              write={write}
              refresh={activeMapApi.refresh}
              onCancel={() => setNodeEditor(null)}
              onSaved={(saved) => {
                const api = saved.novelId ? novelMapApi : universeMapApi
                api.setItems((prev) => prev.some((item) => item.id === saved.id) ? prev.map((item) => item.id === saved.id ? saved : item) : [...prev, saved])
                setSelectedId(saved.id)
                setNodeEditor(null)
              }}
            />
          ) : null}

          {activeMapApi.error ? <WorkbenchError message={activeMapApi.error} onRetry={activeMapApi.refresh} /> : null}
          {activeMapApi.loading && !activeMapApi.data ? <WorkbenchLoading /> : null}
          <Card className="p-2" padded={false}>
            <ul className="scroll-thin max-h-72 divide-y divide-line/60 overflow-y-auto">
              {visibleNodes.map((node) => (
                <li key={node.id} className={cn("flex items-center gap-1 p-1.5", selectedId === node.id && "bg-accent-soft/50")}>
                  <button type="button" onClick={() => setSelectedId(node.id)} className="flex min-w-0 flex-1 items-center gap-2 rounded-sm p-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                    <MapPin className="size-3.5 shrink-0 text-ink-3" aria-hidden />
                    <span className="min-w-0">
                      <span className="block truncate text-[12px] text-ink">{node.name}</span>
                      <span className="block font-mono text-[9.5px] text-ink-4">{Math.round(node.x)}, {Math.round(node.y)}</span>
                    </span>
                  </button>
                  <IconButton label={tr("编辑地图节点")} size="sm" onClick={() => setNodeEditor({ mode: "edit", item: node })}><Pencil className="size-3.5" /></IconButton>
                  <IconButton label={tr("删除地图节点")} size="sm" onClick={() => setDeleteNode(node)}><Trash2 className="size-3.5" /></IconButton>
                </li>
              ))}
              {!activeMapApi.loading && visibleNodes.length === 0 ? <li className="p-4 text-center text-[11.5px] text-ink-3">{tr("还没有地图节点，可在画布上双击创建。")}</li> : null}
            </ul>
          </Card>
        </section>

        <section className="min-w-0 space-y-2" aria-label={tr("地图画布区域")}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1">
              <IconButton label={tr("缩小地图")} onClick={() => zoom(1 / 1.2)}><Minus className="size-4" /></IconButton>
              <span className="w-12 text-center font-mono text-[10.5px] tabular-nums text-ink-3">{Math.round(viewport.scale * 100)}%</span>
              <IconButton label={tr("放大地图")} onClick={() => zoom(1.2)}><Plus className="size-4" /></IconButton>
              <Button size="sm" variant="ghost" icon={<Crosshair className="size-3.5" />} onClick={fit}>{tr("适应画布")}</Button>
            </div>
            <span className="inline-flex items-center gap-1 text-[10.5px] text-ink-3"><Move className="size-3.5" aria-hidden />{tr("拖动画布平移，双击空白处添加节点")}</span>
          </div>
          <div
            ref={viewRef}
            role="group"
            tabIndex={0}
            aria-label={tr("地图画布：方向键平移，选中节点后用方向键微调")}
            onKeyDown={(event) => {
              if (event.key.startsWith("Arrow")) {
                event.preventDefault()
                const delta = event.shiftKey ? 10 : 40
                setViewport((current) => ({
                  ...current,
                  x: current.x + (event.key === "ArrowLeft" ? delta : event.key === "ArrowRight" ? -delta : 0),
                  y: current.y + (event.key === "ArrowUp" ? delta : event.key === "ArrowDown" ? -delta : 0),
                }))
              } else if (event.key === "+" || event.key === "=") {
                event.preventDefault()
                zoom(1.2)
              } else if (event.key === "-") {
                event.preventDefault()
                zoom(1 / 1.2)
              } else if (event.key === "0") {
                event.preventDefault()
                fit()
              }
            }}
            onPointerDown={startPan}
            onPointerMove={(event) => { movePan(event); moveNodeDrag(event) }}
            onPointerUp={(event) => { endPan(event); endNodeDrag(event) }}
            onPointerCancel={(event) => { endPan(event); drag.current = null; setDragPreview(null) }}
            onDoubleClick={(event) => {
              if ((event.target as HTMLElement).closest("button") || (scope === "universe" && !universeId)) return
              const point = pointFromClient(event.clientX, event.clientY)
              setNodeEditor({ mode: "create", point: clampMapPoint({ x: Math.round(point.x), y: Math.round(point.y) }) })
            }}
            className="relative h-[460px] w-full min-w-0 touch-none overflow-hidden rounded-lg border border-line bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <div
              className="absolute left-0 top-0 origin-top-left rounded-md border border-line-strong bg-paper"
              style={{ width: MAP_WIDTH, height: MAP_HEIGHT, transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.scale})` }}
            >
              {visibleNodes.map((node) => {
                const point = dragPreview?.id === node.id ? dragPreview : node
                return (
                  <button
                    key={node.id}
                    type="button"
                    onPointerDown={(event) => startNodeDrag(event, node)}
                    onKeyDown={(event) => nudgeNode(event, node)}
                    onClick={() => setSelectedId(node.id)}
                    aria-label={tr("地图节点：{name}，坐标 {x}, {y}", { name: node.name, x: Math.round(point.x), y: Math.round(point.y) })}
                    aria-pressed={selectedId === node.id}
                    className={cn(
                      "absolute flex -translate-x-1/2 -translate-y-1/2 cursor-move touch-none items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[12px] shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                      selectedId === node.id ? "border-accent bg-accent-soft text-ink" : "border-line bg-surface text-ink-2 hover:border-line-strong",
                    )}
                    style={{ left: point.x, top: point.y }}
                  >
                    <MapPin className="size-3.5 shrink-0" aria-hidden />
                    <span className="max-w-40 truncate">{node.name}</span>
                  </button>
                )
              })}
            </div>
            {visibleNodes.length === 0 && !activeMapApi.loading ? (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center text-[12px] text-ink-3">{tr("在左侧添加节点，或双击画布空白处。")}</div>
            ) : null}
          </div>
          <p className="sr-only" aria-live="polite">{selected ? tr("已选中地图节点：{name}", { name: selected.name }) : tr("未选中地图节点")}</p>
          {selected ? (
            <Card className="p-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-words text-[12.5px] font-medium text-ink">{selected.name}</p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-[11.5px] text-ink-3">{selected.summary || tr("暂无摘要")}</p>
                </div>
                <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => setNodeEditor({ mode: "edit", item: selected })}>{tr("编辑")}</Button>
              </div>
            </Card>
          ) : null}
        </section>
      </div>

      <Card className="min-w-0 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-[13px] font-medium text-ink">{tr("迁徙事件")}</h3>
          <Button size="sm" variant="secondary" icon={<Plus className="size-3.5" />} disabled={!charactersApi.items.length || !migrationNodes.length} onClick={() => setMigrationEditor(true)}>{tr("创建迁徙事件")}</Button>
        </div>
        <p className="mt-1 text-[11px] leading-relaxed text-ink-3">{tr("迁徙事件属于当前作品，可使用本作品或所属宇宙的地图节点。")}</p>
        {migrationEditor ? (
          <div className="mt-3">
            <MigrationEditor
              novelId={novelId}
              nodes={migrationNodes}
              characters={charactersApi.items}
              chapters={chapters}
              write={write}
              onCancel={() => setMigrationEditor(false)}
              onSaved={(saved) => { migrationsApi.setItems((prev) => [saved, ...prev]); setMigrationEditor(false) }}
            />
          </div>
        ) : null}
        {migrationsApi.error ? <WorkbenchError message={migrationsApi.error} onRetry={migrationsApi.refresh} /> : null}
        {migrationsApi.loading && !migrationsApi.data ? <WorkbenchLoading /> : null}
        <ul className="mt-3 divide-y divide-line/70">
          {migrationsApi.items.map((migration) => (
            <li key={migration.id} className="flex min-w-0 items-start gap-3 py-3">
              <Badge tone="gold" className="mt-0.5 shrink-0">{characterTitles.get(migration.characterId) ?? tr("未知角色")}</Badge>
              <div className="min-w-0 flex-1">
                <p className="break-words text-[12px] text-ink">
                  {migration.fromLocationId ? nodeTitles.get(migration.fromLocationId) ?? tr("未知地点") : tr("未指定起点")}
                  <span className="mx-1.5 text-ink-4">→</span>
                  {migration.toLocationId ? nodeTitles.get(migration.toLocationId) ?? tr("未知地点") : tr("未指定终点")}
                </p>
                <p className="mt-1 break-words text-[10.5px] leading-relaxed text-ink-3">
                  {[migration.storyTime, migration.chapterId ? chapterTitles.get(migration.chapterId) : "", migration.note].filter(Boolean).join(" · ") || tr("暂无备注")}
                </p>
              </div>
              <IconButton label={tr("删除迁徙事件")} size="sm" onClick={() => setDeleteMigration(migration)}><Trash2 className="size-3.5" /></IconButton>
            </li>
          ))}
          {!migrationsApi.loading && migrationsApi.items.length === 0 ? <li className="py-4 text-center text-[12px] text-ink-3">{tr("还没有迁徙事件。")}</li> : null}
        </ul>
      </Card>

      <ConfirmDialog
        open={Boolean(deleteNode)}
        title={tr("删除地图节点？")}
        description={tr("「{name}」将被删除；子节点会解除父子关系，迁徙事件需先移除引用。", { name: deleteNode?.name ?? "" })}
        confirmText={tr("删除")}
        danger
        loading={deleting}
        onClose={() => setDeleteNode(null)}
        onConfirm={() => void confirmNodeDelete()}
      />
      <ConfirmDialog
        open={Boolean(deleteMigration)}
        title={tr("删除迁徙事件？")}
        description={tr("这条迁徙记录将从当前作品中删除。")}
        confirmText={tr("删除")}
        danger
        loading={deleting}
        onClose={() => setDeleteMigration(null)}
        onConfirm={() => void confirmMigrationDelete()}
      />
    </div>
  )
}
