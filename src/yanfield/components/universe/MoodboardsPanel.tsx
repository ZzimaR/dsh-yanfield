"use client"

import * as React from "react"
import { ImagePlus, Pencil, Plus, Trash2, Type } from "lucide-react"
import { Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, Input, Textarea } from "@/components/ui/kit"
import { apiDelete, apiPost } from "@/lib/client/api"
import { useT } from "@/lib/i18n"
import type { AssetFile, Moodboard, MoodboardCard } from "@/lib/types"
import { cn } from "@/lib/ui/cn"
import { readMoodboardImage } from "@/lib/universe/image-upload"
import {
  clampMoodboardCard,
  MOODBOARD_CARD_MIN_HEIGHT,
  MOODBOARD_CARD_MIN_WIDTH,
  MOODBOARD_HEIGHT,
  MOODBOARD_WIDTH,
  resizeMoodboardCard,
} from "@/lib/universe/moodboard"
import {
  splitList,
  useUniverseList,
  useUniverseWrite,
  WorkbenchError,
  WorkbenchLoading,
  type UniverseWrite,
} from "./workbench-shared"
import { MoodboardCanvas } from "./MoodboardCanvas"

function BoardEditor({ novelId, board, write, refresh, onSaved, onCancel }: {
  novelId: string
  board?: Moodboard
  write: UniverseWrite
  refresh: () => Promise<unknown>
  onSaved: (board: Moodboard) => void
  onCancel: () => void
}) {
  const tr = useT()
  const [title, setTitle] = React.useState(board?.title ?? "")
  const [description, setDescription] = React.useState(board?.description ?? "")
  const [saving, setSaving] = React.useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!title.trim()) return
    setSaving(true)
    const body = { title: title.trim(), description }
    const saved = board
      ? await write.update(`/api/moodboards/${board.id}`, board, body, refresh, tr("情绪板已保存"), onCancel)
      : await write.create(() => apiPost<Moodboard>("/api/moodboards", { novelId, ...body }), tr("情绪板已创建"))
    setSaving(false)
    if (saved) onSaved(saved)
  }

  return (
    <Card className="p-3">
      <h3 className="text-[12.5px] font-medium text-ink">{board ? tr("编辑情绪板") : tr("创建情绪板")}</h3>
      <form className="mt-3 space-y-3" onSubmit={(event) => void submit(event)}>
        <Input label={tr("情绪板标题")} value={title} onChange={(event) => setTitle(event.target.value)} required autoFocus />
        <Textarea label={tr("笔记")} value={description} onChange={(event) => setDescription(event.target.value)} placeholder={tr("记录这块情绪板的色调、氛围或写作目标")} className="min-h-24" />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>{tr("取消")}</Button>
          <Button type="submit" variant="primary" size="sm" loading={saving} disabled={!title.trim()}>{tr("保存")}</Button>
        </div>
      </form>
    </Card>
  )
}

function CardEditor({ card, write, refresh, onSaved, onCancel, onDelete }: {
  card: MoodboardCard
  write: UniverseWrite
  refresh: () => Promise<unknown>
  onSaved: (card: MoodboardCard) => void
  onCancel: () => void
  onDelete: () => void
}) {
  const tr = useT()
  const [title, setTitle] = React.useState(card.title)
  const [note, setNote] = React.useState(card.note)
  const [tags, setTags] = React.useState(card.tags.join(", "))
  const [width, setWidth] = React.useState(String(card.width))
  const [height, setHeight] = React.useState(String(card.height))
  const [saving, setSaving] = React.useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const nextWidth = Math.max(1, Math.round(Number(width) || card.width))
    const nextHeight = Math.max(1, Math.round(Number(height) || card.height))
    const size = resizeMoodboardCard({ width: card.width, height: card.height }, nextWidth, nextHeight)
    const point = clampMoodboardCard({ x: card.x, y: card.y }, size)
    setSaving(true)
    const saved = await write.update(`/api/moodboard-cards/${card.id}`, card, {
      title,
      note,
      tags: splitList(tags),
      ...point,
      ...size,
    }, refresh, tr("情绪板卡片已保存"), onCancel)
    setSaving(false)
    if (saved) onSaved(saved)
  }

  return (
    <Card className="min-w-0 p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-[12.5px] font-medium text-ink">{tr("编辑卡片")}</h3>
        <IconButton label={tr("删除卡片")} size="sm" onClick={onDelete}><Trash2 className="size-3.5" /></IconButton>
      </div>
      <form className="mt-3 space-y-3" onSubmit={(event) => void submit(event)}>
        <Input label={tr("卡片标题")} value={title} onChange={(event) => setTitle(event.target.value)} />
        <Textarea label={tr("卡片笔记")} value={note} onChange={(event) => setNote(event.target.value)} className="min-h-24" />
        <Input label={tr("标签")} hint={tr("逗号分隔")} value={tags} onChange={(event) => setTags(event.target.value)} />
        <div className="grid grid-cols-2 gap-2">
          <Input label={tr("宽度")} type="number" min={MOODBOARD_CARD_MIN_WIDTH} max={MOODBOARD_WIDTH} step={1} value={width} onChange={(event) => setWidth(event.target.value)} />
          <Input label={tr("高度")} type="number" min={MOODBOARD_CARD_MIN_HEIGHT} max={MOODBOARD_HEIGHT} step={1} value={height} onChange={(event) => setHeight(event.target.value)} />
        </div>
        <p className="text-[10.5px] leading-relaxed text-ink-3">{tr("画布为 1600 × 1000，卡片尺寸会保存为整数。")}</p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>{tr("取消")}</Button>
          <Button type="submit" variant="primary" size="sm" loading={saving}>{tr("保存")}</Button>
        </div>
      </form>
    </Card>
  )
}

function nextCardPoint(cards: MoodboardCard[], size: { width: number; height: number }) {
  for (let y = 0; y <= MOODBOARD_HEIGHT - size.height; y += 40) {
    for (let x = 0; x <= MOODBOARD_WIDTH - size.width; x += 40) {
      const overlaps = cards.some((card) => x < card.x + card.width && x + size.width > card.x && y < card.y + card.height && y + size.height > card.y)
      if (!overlaps) return { x, y }
    }
  }
  return clampMoodboardCard({ x: cards.length * 36, y: cards.length * 28 }, size)
}

export function MoodboardsPanel({ novelId, wide }: { novelId: string; wide: boolean }) {
  const tr = useT()
  const write = useUniverseWrite()
  const boardsApi = useUniverseList<Moodboard>(`/api/moodboards?novelId=${encodeURIComponent(novelId)}`)
  const [selectedBoardId, setSelectedBoardId] = React.useState<string | null>(null)
  const [selectedCardId, setSelectedCardId] = React.useState<string | null>(null)
  const [boardEditor, setBoardEditor] = React.useState<{ mode: "create" } | { mode: "edit"; item: Moodboard } | null>(null)
  const [deleteBoard, setDeleteBoard] = React.useState<Moodboard | null>(null)
  const [deleteCard, setDeleteCard] = React.useState<MoodboardCard | null>(null)
  const [deleting, setDeleting] = React.useState(false)
  const [uploading, setUploading] = React.useState(false)
  const fileInput = React.useRef<HTMLInputElement>(null)
  const cardsApi = useUniverseList<MoodboardCard>(selectedBoardId ? `/api/moodboard-cards?moodboardId=${encodeURIComponent(selectedBoardId)}` : null)

  const selectedBoard = boardsApi.items.find((board) => board.id === selectedBoardId) ?? null
  const selectedCard = cardsApi.items.find((card) => card.id === selectedCardId) ?? null

  React.useEffect(() => {
    if (selectedBoardId && boardsApi.items.some((board) => board.id === selectedBoardId)) return
    setSelectedBoardId(boardsApi.items[0]?.id ?? null)
  }, [selectedBoardId, boardsApi.items])
  React.useEffect(() => { setSelectedCardId(null) }, [selectedBoardId])

  const addTextCard = async () => {
    if (!selectedBoard) return
    const size = { width: 240, height: 180 }
    const point = nextCardPoint(cardsApi.items, size)
    const card = await write.create(() => apiPost<MoodboardCard>("/api/moodboard-cards", {
      moodboardId: selectedBoard.id,
      title: tr("文字卡片"),
      note: "",
      tags: [],
      ...point,
      ...size,
    }), tr("文字卡片已添加"))
    if (card) {
      cardsApi.setItems((prev) => [...prev, card])
      setSelectedCardId(card.id)
    }
  }

  const uploadImage = async (file: File) => {
    if (!selectedBoard) return
    setUploading(true)
    const image = await readMoodboardImage(file)
    if (!image.ok) {
      const message = image.reason === "type"
        ? tr("仅支持 PNG、JPEG 或 WebP 图片。")
        : image.reason === "size"
          ? tr("图片不能超过 5 MB。")
          : tr("无法读取这张图片，请换一张重试。")
      write.fail(new Error(message))
      setUploading(false)
      return
    }
    const boardId = selectedBoard.id
    const fit = Math.min(360 / image.width, 260 / image.height, 1)
    const size = resizeMoodboardCard(
      { width: 220, height: 180 },
      Math.max(MOODBOARD_CARD_MIN_WIDTH, Math.round(image.width * fit)),
      Math.max(MOODBOARD_CARD_MIN_HEIGHT, Math.round(image.height * fit)),
    )
    const point = nextCardPoint(cardsApi.items, size)
    const card = await write.create(async () => {
      const asset = await apiPost<AssetFile>("/api/assets", {
        novelId,
        name: image.name,
        mime: image.mime,
        dataBase64: image.dataBase64,
        width: image.width,
        height: image.height,
      })
      try {
        return await apiPost<MoodboardCard>("/api/moodboard-cards", {
          moodboardId: boardId,
          assetId: asset.id,
          title: image.name,
          note: "",
          tags: [],
          ...point,
          ...size,
        })
      } catch (cause) {
        await apiDelete(`/api/assets/${asset.id}`).catch(() => undefined)
        throw cause
      }
    }, tr("图片卡片已添加"))
    setUploading(false)
    if (card && selectedBoardId === boardId) {
      cardsApi.setItems((prev) => [...prev, card])
      setSelectedCardId(card.id)
    }
  }

  const moveCard = async (card: MoodboardCard, point: { x: number; y: number }) => {
    const saved = await write.update(`/api/moodboard-cards/${card.id}`, card, point, cardsApi.refresh, tr("卡片位置已保存"))
    if (saved) cardsApi.setItems((prev) => prev.map((item) => item.id === saved.id ? saved : item))
  }

  const confirmBoardDelete = async () => {
    if (!deleteBoard) return
    setDeleting(true)
    const ok = await write.remove(() => apiDelete(`/api/moodboards/${deleteBoard.id}`), tr("情绪板已删除"))
    setDeleting(false)
    if (ok) {
      setDeleteBoard(null)
      setSelectedBoardId(null)
      await boardsApi.refresh()
    }
  }

  const confirmCardDelete = async () => {
    if (!deleteCard) return
    setDeleting(true)
    const ok = await write.remove(() => apiDelete(`/api/moodboard-cards/${deleteCard.id}`), tr("情绪板卡片已删除"))
    setDeleting(false)
    if (ok) {
      setDeleteCard(null)
      setSelectedCardId(null)
      await cardsApi.refresh()
    }
  }

  return (
    <div className={cn("grid min-w-0 gap-4 p-4", wide ? "grid-cols-[280px_minmax(0,1fr)]" : "grid-cols-1")}>
      <section className="min-w-0 space-y-3" aria-label={tr("情绪板列表")}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-medium text-ink">{tr("情绪板")}</h3>
          <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setBoardEditor({ mode: "create" })}>{tr("新建情绪板")}</Button>
        </div>
        {boardsApi.error ? <WorkbenchError message={boardsApi.error} onRetry={boardsApi.refresh} /> : null}
        {boardsApi.loading && !boardsApi.data ? <WorkbenchLoading /> : null}
        <div className="space-y-2">
          {boardsApi.items.map((board) => (
            <Card key={board.id} padded={false} className={cn("border", selectedBoardId === board.id ? "border-accent/50 bg-accent-soft/30" : "border-line")}>
              <button type="button" disabled={uploading} onClick={() => setSelectedBoardId(board.id)} className="w-full p-3 text-left disabled:opacity-60">
                <span className="block truncate text-[12.5px] font-medium text-ink">{board.title}</span>
                <span className="mt-0.5 block truncate text-[10.5px] text-ink-3">{board.description || tr("暂无笔记")}</span>
              </button>
            </Card>
          ))}
          {!boardsApi.loading && boardsApi.items.length === 0 ? <EmptyState title={tr("还没有情绪板")} description={tr("创建一块情绪板，用图片与文字收集氛围和灵感。")} /> : null}
        </div>
        {boardEditor ? (
          <BoardEditor
            key={boardEditor.mode === "edit" ? `${boardEditor.item.id}:${boardEditor.item.updatedAt}` : "create"}
            novelId={novelId}
            board={boardEditor.mode === "edit" ? boardEditor.item : undefined}
            write={write}
            refresh={boardsApi.refresh}
            onCancel={() => setBoardEditor(null)}
            onSaved={(saved) => {
              boardsApi.setItems((prev) => prev.some((board) => board.id === saved.id) ? prev.map((board) => board.id === saved.id ? saved : board) : [saved, ...prev])
              setSelectedBoardId(saved.id)
              setBoardEditor(null)
            }}
          />
        ) : null}
      </section>

      {selectedBoard ? (
        <section className="min-w-0 space-y-3" aria-label={tr("情绪板画布区域")}>
          <Card className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="break-words font-serif text-[20px] text-ink">{selectedBoard.title}</h3>
                <p className="mt-1 whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-ink-3">{selectedBoard.description || tr("暂无笔记")}</p>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => setBoardEditor({ mode: "edit", item: selectedBoard })}>{tr("编辑与笔记")}</Button>
                <IconButton label={tr("删除情绪板")} size="sm" onClick={() => setDeleteBoard(selectedBoard)}><Trash2 className="size-3.5" /></IconButton>
              </div>
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line pt-3">
              <Button size="sm" variant="secondary" icon={<Type className="size-3.5" />} onClick={() => void addTextCard()}>{tr("添加文字卡片")}</Button>
              <Button size="sm" variant="secondary" icon={<ImagePlus className="size-3.5" />} loading={uploading} onClick={() => fileInput.current?.click()}>{tr("上传图片")}</Button>
              <input
                ref={fileInput}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                aria-label={tr("上传情绪板图片")}
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0]
                  event.target.value = ""
                  if (file) void uploadImage(file)
                }}
              />
              <Badge>{tr("{count} 张卡片", { count: cardsApi.items.length })}</Badge>
            </div>
          </Card>

          {cardsApi.error ? <WorkbenchError message={cardsApi.error} onRetry={cardsApi.refresh} /> : null}
          {cardsApi.loading && !cardsApi.data ? <WorkbenchLoading /> : null}
          <div className={cn("grid min-w-0 items-start gap-3", wide ? "grid-cols-[minmax(0,1fr)_260px]" : "grid-cols-1")}>
            <MoodboardCanvas
              cards={cardsApi.items}
              selectedId={selectedCardId}
              onSelect={setSelectedCardId}
              onMove={(card, point) => void moveCard(card, point)}
            />
            {selectedCard ? (
              <CardEditor
                key={`${selectedCard.id}:${selectedCard.updatedAt}`}
                card={selectedCard}
                write={write}
                refresh={cardsApi.refresh}
                onCancel={() => setSelectedCardId(null)}
                onDelete={() => setDeleteCard(selectedCard)}
                onSaved={(saved) => cardsApi.setItems((prev) => prev.map((card) => card.id === saved.id ? saved : card))}
              />
            ) : (
              <Card className="p-4 text-[11.5px] leading-relaxed text-ink-3">{tr("选择卡片后可编辑标题、笔记、标签与尺寸。拖动卡片或使用方向键调整位置。")}</Card>
            )}
          </div>
        </section>
      ) : (
        <EmptyState title={tr("选择情绪板")} description={tr("创建或选择一块情绪板后开始拼贴。")} />
      )}

      <ConfirmDialog
        open={Boolean(deleteBoard)}
        title={tr("删除情绪板？")}
        description={tr("「{name}」及其全部卡片将被删除。", { name: deleteBoard?.title ?? "" })}
        confirmText={tr("删除")}
        danger
        loading={deleting}
        onClose={() => setDeleteBoard(null)}
        onConfirm={() => void confirmBoardDelete()}
      />
      <ConfirmDialog
        open={Boolean(deleteCard)}
        title={tr("删除卡片？")}
        description={tr("这张卡片将从情绪板中删除。")}
        confirmText={tr("删除")}
        danger
        loading={deleting}
        onClose={() => setDeleteCard(null)}
        onConfirm={() => void confirmCardDelete()}
      />
    </div>
  )
}
