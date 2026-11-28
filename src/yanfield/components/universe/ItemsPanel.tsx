"use client"

import * as React from "react"
import { Package, Pencil, Plus, Trash2 } from "lucide-react"
import { Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, Input, Select, Textarea } from "@/components/ui/kit"
import { apiDelete, apiPost } from "@/lib/client/api"
import { useT } from "@/lib/i18n"
import type { ChapterSummary, Character, ItemLedgerAction, ItemLedgerEntry, StoryItem, WorldSetting } from "@/lib/types"
import { cn } from "@/lib/ui/cn"
import {
  useUniverseList,
  useUniverseResource,
  useUniverseWrite,
  WorkbenchError,
  WorkbenchLoading,
  splitList,
  type UniverseWrite,
} from "./workbench-shared"

const ITEM_ACTION_LABELS: Record<ItemLedgerAction, string> = {
  acquired: "获得",
  transferred: "转移",
  lost: "遗失",
  used: "使用",
  changed: "变化",
}

const ITEM_ACTION_OPTIONS = (Object.keys(ITEM_ACTION_LABELS) as ItemLedgerAction[]).map((value) => ({ value, label: value }))

interface NovelTreeData {
  volumes: { chapters: ChapterSummary[] }[]
  looseChapters: ChapterSummary[]
}

function ItemEditor({ novelId, item, sources, write, refresh, onSaved, onCancel }: {
  novelId: string
  item?: StoryItem
  sources: WorldSetting[]
  write: UniverseWrite
  refresh: () => Promise<unknown>
  onSaved: (item: StoryItem) => void
  onCancel: () => void
}) {
  const tr = useT()
  const [name, setName] = React.useState(item?.name ?? "")
  const [description, setDescription] = React.useState(item?.description ?? "")
  const [tags, setTags] = React.useState(item?.tags.join(", ") ?? "")
  const [sourceWorldId, setSourceWorldId] = React.useState(item?.sourceWorldId ?? "")
  const [saving, setSaving] = React.useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return
    setSaving(true)
    const body = { name: name.trim(), description, tags: splitList(tags), sourceWorldId: sourceWorldId || null }
    const saved = item
      ? await write.update(`/api/items/${item.id}`, item, body, refresh, tr("道具已保存"), onCancel)
      : await write.create(() => apiPost<StoryItem>("/api/items", { novelId, ...body }), tr("道具已创建"))
    setSaving(false)
    if (saved) onSaved(saved)
  }

  return (
    <Card className="p-3">
      <h3 className="text-[12.5px] font-medium text-ink">{item ? tr("编辑道具") : tr("创建道具")}</h3>
      <form className="mt-3 space-y-3" onSubmit={(event) => void submit(event)}>
        <Input label={tr("道具名称")} value={name} onChange={(event) => setName(event.target.value)} required autoFocus />
        <Textarea label={tr("道具描述")} value={description} onChange={(event) => setDescription(event.target.value)} className="min-h-20" />
        <Input label={tr("标签")} hint={tr("逗号分隔")} value={tags} onChange={(event) => setTags(event.target.value)} />
        <Select
          label={tr("来源道具设定")}
          hint={tr("可选")}
          value={sourceWorldId}
          onChange={(event) => setSourceWorldId(event.target.value)}
          options={sources.map((source) => ({ value: source.id, label: source.title }))}
          placeholder={tr("不关联设定")}
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>{tr("取消")}</Button>
          <Button type="submit" variant="primary" size="sm" loading={saving} disabled={!name.trim()}>{tr("保存")}</Button>
        </div>
      </form>
    </Card>
  )
}

function LedgerEditor({ novelId, items, characters, chapters, defaultItemId, entry, write, refresh, onSaved, onCancel }: {
  novelId: string
  items: StoryItem[]
  characters: Character[]
  chapters: ChapterSummary[]
  defaultItemId: string
  entry?: ItemLedgerEntry
  write: UniverseWrite
  refresh: () => Promise<unknown>
  onSaved: (entry: ItemLedgerEntry) => void
  onCancel: () => void
}) {
  const tr = useT()
  const [itemId, setItemId] = React.useState(entry?.itemId ?? defaultItemId)
  const [action, setAction] = React.useState<ItemLedgerAction>(entry?.action ?? "acquired")
  const [chapterId, setChapterId] = React.useState(entry?.chapterId ?? "")
  const [actorCharacterId, setActorCharacterId] = React.useState(entry?.actorCharacterId ?? "")
  const [holderCharacterId, setHolderCharacterId] = React.useState(entry?.holderCharacterId ?? "")
  const [state, setState] = React.useState(entry?.state ?? "")
  const [storyTime, setStoryTime] = React.useState(entry?.storyTime ?? "")
  const [note, setNote] = React.useState(entry?.note ?? "")
  const [saving, setSaving] = React.useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!itemId) return
    setSaving(true)
    const body = {
      action,
      chapterId: chapterId || null,
      actorCharacterId: actorCharacterId || null,
      holderCharacterId: holderCharacterId || null,
      state,
      storyTime,
      note,
    }
    const saved = entry
      ? await write.update(`/api/item-ledger/${entry.id}`, entry, body, refresh, tr("账本条目已保存"), onCancel)
      : await write.create(() => apiPost<ItemLedgerEntry>("/api/item-ledger", { novelId, itemId, ...body }), tr("账本条目已创建"))
    setSaving(false)
    if (saved) onSaved(saved)
  }

  return (
    <Card className="p-3">
      <h3 className="text-[12.5px] font-medium text-ink">{entry ? tr("编辑账本条目") : tr("创建账本条目")}</h3>
      <form className="mt-3 space-y-3" onSubmit={(event) => void submit(event)}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label={tr("道具")} value={itemId} onChange={(event) => setItemId(event.target.value)} options={items.map((item) => ({ value: item.id, label: item.name }))} placeholder={tr("选择道具")} required disabled={Boolean(entry)} />
          <Select label={tr("动作")} value={action} onChange={(event) => setAction(event.target.value as ItemLedgerAction)} options={ITEM_ACTION_OPTIONS.map((option) => ({ ...option, label: tr(ITEM_ACTION_LABELS[option.value as ItemLedgerAction]) }))} />
          <Select label={tr("章节")} value={chapterId} onChange={(event) => setChapterId(event.target.value)} options={chapters.map((chapter) => ({ value: chapter.id, label: chapter.title }))} placeholder={tr("不关联章节")} />
          <Input label={tr("故事时间")} value={storyTime} onChange={(event) => setStoryTime(event.target.value)} />
          <Select label={tr("行动角色")} value={actorCharacterId} onChange={(event) => setActorCharacterId(event.target.value)} options={characters.map((character) => ({ value: character.id, label: character.name }))} placeholder={tr("未指定")} />
          <Select label={tr("持有角色")} value={holderCharacterId} onChange={(event) => setHolderCharacterId(event.target.value)} options={characters.map((character) => ({ value: character.id, label: character.name }))} placeholder={tr("未指定")} />
        </div>
        <Input label={tr("道具状态")} value={state} onChange={(event) => setState(event.target.value)} placeholder={tr("例如：破损、封印中、已耗尽")} />
        <Textarea label={tr("条目备注")} value={note} onChange={(event) => setNote(event.target.value)} className="min-h-16" />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>{tr("取消")}</Button>
          <Button type="submit" variant="primary" size="sm" loading={saving} disabled={!itemId}>{tr("保存")}</Button>
        </div>
      </form>
    </Card>
  )
}

export function ItemsPanel({ novelId, wide }: { novelId: string; wide: boolean }) {
  const tr = useT()
  const write = useUniverseWrite()
  const itemsApi = useUniverseList<StoryItem>(`/api/items?novelId=${encodeURIComponent(novelId)}`)
  const ledgerApi = useUniverseList<ItemLedgerEntry>(`/api/item-ledger?novelId=${encodeURIComponent(novelId)}`)
  const charactersApi = useUniverseList<Character>(`/api/characters?novelId=${encodeURIComponent(novelId)}`)
  const worldsApi = useUniverseList<WorldSetting>(`/api/world?novelId=${encodeURIComponent(novelId)}`)
  const treeApi = useUniverseResource<NovelTreeData>(`/api/novels/${novelId}/tree?view=summary`)
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [itemEditor, setItemEditor] = React.useState<{ mode: "create" } | { mode: "edit"; item: StoryItem } | null>(null)
  const [ledgerEditor, setLedgerEditor] = React.useState<{ mode: "create" } | { mode: "edit"; item: ItemLedgerEntry } | null>(null)
  const [deleteItem, setDeleteItem] = React.useState<StoryItem | null>(null)
  const [deleteEntry, setDeleteEntry] = React.useState<ItemLedgerEntry | null>(null)
  const [deleting, setDeleting] = React.useState(false)

  const selected = itemsApi.items.find((item) => item.id === selectedId) ?? null
  const chapters = React.useMemo(() => [
    ...(treeApi.data?.volumes.flatMap((volume) => volume.chapters) ?? []),
    ...(treeApi.data?.looseChapters ?? []),
  ], [treeApi.data])
  const itemTitles = React.useMemo(() => new Map(itemsApi.items.map((item) => [item.id, item.name])), [itemsApi.items])
  const characterTitles = React.useMemo(() => new Map(charactersApi.items.map((character) => [character.id, character.name])), [charactersApi.items])
  const chapterTitles = React.useMemo(() => new Map(chapters.map((chapter) => [chapter.id, chapter.title])), [chapters])
  const sources = worldsApi.items.filter((world) => world.category === "item")
  const visibleLedger = selected ? ledgerApi.items.filter((entry) => entry.itemId === selected.id) : ledgerApi.items

  React.useEffect(() => {
    if (selectedId && itemsApi.items.some((item) => item.id === selectedId)) return
    setSelectedId(itemsApi.items[0]?.id ?? null)
  }, [selectedId, itemsApi.items])

  const confirmItemDelete = async () => {
    if (!deleteItem) return
    setDeleting(true)
    const ok = await write.remove(() => apiDelete(`/api/items/${deleteItem.id}`), tr("道具已删除"))
    setDeleting(false)
    if (ok) {
      setDeleteItem(null)
      setSelectedId(null)
      await itemsApi.refresh()
      await ledgerApi.refresh()
    }
  }

  const confirmEntryDelete = async () => {
    if (!deleteEntry) return
    setDeleting(true)
    const ok = await write.remove(() => apiDelete(`/api/item-ledger/${deleteEntry.id}`), tr("账本条目已删除"))
    setDeleting(false)
    if (ok) {
      setDeleteEntry(null)
      await ledgerApi.refresh()
    }
  }

  return (
    <div className={cn("grid min-w-0 gap-4 p-4", wide ? "grid-cols-[300px_minmax(0,1fr)]" : "grid-cols-1")}>
      <section className="min-w-0 space-y-3" aria-label={tr("道具定义")}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-medium text-ink">{tr("道具定义")}</h3>
          <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setItemEditor({ mode: "create" })}>{tr("新建道具")}</Button>
        </div>
        {itemsApi.error ? <WorkbenchError message={itemsApi.error} onRetry={itemsApi.refresh} /> : null}
        {itemsApi.loading && !itemsApi.data ? <WorkbenchLoading /> : null}
        <div className="space-y-2">
          {itemsApi.items.map((item) => (
            <Card key={item.id} padded={false} className={cn("border", selectedId === item.id ? "border-accent/50 bg-accent-soft/30" : "border-line")}>
              <div className="flex items-center gap-1 p-2">
                <button type="button" onClick={() => setSelectedId(item.id)} className="flex min-w-0 flex-1 items-center gap-2.5 p-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-surface-2 text-ink-3"><Package className="size-4" aria-hidden /></span>
                  <span className="min-w-0">
                    <span className="block truncate text-[12.5px] font-medium text-ink">{item.name}</span>
                    <span className="mt-0.5 block truncate text-[10.5px] text-ink-3">{item.description || tr("暂无描述")}</span>
                  </span>
                </button>
                <IconButton label={tr("编辑道具")} size="sm" onClick={() => setItemEditor({ mode: "edit", item })}><Pencil className="size-3.5" /></IconButton>
                <IconButton label={tr("删除道具")} size="sm" onClick={() => setDeleteItem(item)}><Trash2 className="size-3.5" /></IconButton>
              </div>
            </Card>
          ))}
          {!itemsApi.loading && itemsApi.items.length === 0 ? <EmptyState title={tr("还没有道具")} description={tr("先定义道具，再记录获得、转移、遗失与使用。")} /> : null}
        </div>
        {itemEditor ? (
          <ItemEditor
            key={itemEditor.mode === "edit" ? `${itemEditor.item.id}:${itemEditor.item.updatedAt}` : "create"}
            novelId={novelId}
            item={itemEditor.mode === "edit" ? itemEditor.item : undefined}
            sources={sources}
            write={write}
            refresh={itemsApi.refresh}
            onCancel={() => setItemEditor(null)}
            onSaved={(saved) => {
              itemsApi.setItems((prev) => prev.some((item) => item.id === saved.id) ? prev.map((item) => item.id === saved.id ? saved : item) : [saved, ...prev])
              setSelectedId(saved.id)
              setItemEditor(null)
            }}
          />
        ) : null}
      </section>

      <section className="min-w-0 space-y-3" aria-label={tr("道具账本")}>
        <Card className="p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h3 className="text-[13px] font-medium text-ink">{selected ? tr("{name} 的道具账本", { name: selected.name }) : tr("道具账本")}</h3>
              {selected ? <p className="mt-1 whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-ink-3">{selected.description || tr("暂无描述")}</p> : null}
              {selected?.tags.length ? <div className="mt-2 flex flex-wrap gap-1">{selected.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}</div> : null}
            </div>
            <Button size="sm" variant="secondary" icon={<Plus className="size-3.5" />} disabled={!itemsApi.items.length} onClick={() => setLedgerEditor({ mode: "create" })}>{tr("添加条目")}</Button>
          </div>
        </Card>

        {ledgerEditor ? (
          <LedgerEditor
            key={ledgerEditor.mode === "edit" ? `${ledgerEditor.item.id}:${ledgerEditor.item.updatedAt}` : `create:${selectedId ?? ""}`}
            novelId={novelId}
            items={itemsApi.items}
            characters={charactersApi.items}
            chapters={chapters}
            defaultItemId={selectedId ?? itemsApi.items[0]?.id ?? ""}
            entry={ledgerEditor.mode === "edit" ? ledgerEditor.item : undefined}
            write={write}
            refresh={ledgerApi.refresh}
            onCancel={() => setLedgerEditor(null)}
            onSaved={(saved) => {
              ledgerApi.setItems((prev) => prev.some((entry) => entry.id === saved.id) ? prev.map((entry) => entry.id === saved.id ? saved : entry) : [saved, ...prev])
              setSelectedId(saved.itemId)
              setLedgerEditor(null)
            }}
          />
        ) : null}

        {ledgerApi.error ? <WorkbenchError message={ledgerApi.error} onRetry={ledgerApi.refresh} /> : null}
        {ledgerApi.loading && !ledgerApi.data ? <WorkbenchLoading /> : null}
        <Card className="p-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[12.5px] font-medium text-ink">{tr("账本条目")}</h3>
            <Badge>{tr("{count} 条", { count: visibleLedger.length })}</Badge>
          </div>
          <ul className="mt-2 divide-y divide-line/70">
            {visibleLedger.map((entry) => (
              <li key={entry.id} className="flex min-w-0 items-start gap-3 py-3">
                <Badge tone="jade" className="mt-0.5 shrink-0">{tr(ITEM_ACTION_LABELS[entry.action])}</Badge>
                <div className="min-w-0 flex-1">
                  <p className="break-words text-[12px] font-medium text-ink">{itemTitles.get(entry.itemId) ?? tr("未知道具")}</p>
                  <p className="mt-1 break-words text-[10.5px] leading-relaxed text-ink-3">
                    {[
                      entry.actorCharacterId ? characterTitles.get(entry.actorCharacterId) ?? tr("未知角色") : "",
                      entry.holderCharacterId ? tr("持有者：{name}", { name: characterTitles.get(entry.holderCharacterId) ?? tr("未知角色") }) : "",
                      entry.chapterId ? chapterTitles.get(entry.chapterId) : "",
                      entry.storyTime,
                      entry.state,
                      entry.note,
                    ].filter(Boolean).join(" · ") || tr("暂无备注")}
                  </p>
                </div>
                <div className="flex shrink-0">
                  <IconButton label={tr("编辑账本条目")} size="sm" onClick={() => setLedgerEditor({ mode: "edit", item: entry })}><Pencil className="size-3.5" /></IconButton>
                  <IconButton label={tr("删除账本条目")} size="sm" onClick={() => setDeleteEntry(entry)}><Trash2 className="size-3.5" /></IconButton>
                </div>
              </li>
            ))}
            {!ledgerApi.loading && visibleLedger.length === 0 ? <li className="py-5 text-center text-[12px] text-ink-3">{tr("还没有账本条目。")}</li> : null}
          </ul>
        </Card>
      </section>

      <ConfirmDialog
        open={Boolean(deleteItem)}
        title={tr("删除道具？")}
        description={tr("「{name}」将被删除；请先删除或转移它的账本条目。", { name: deleteItem?.name ?? "" })}
        confirmText={tr("删除")}
        danger
        loading={deleting}
        onClose={() => setDeleteItem(null)}
        onConfirm={() => void confirmItemDelete()}
      />
      <ConfirmDialog
        open={Boolean(deleteEntry)}
        title={tr("删除账本条目？")}
        description={tr("这条道具流转记录将被删除。")}
        confirmText={tr("删除")}
        danger
        loading={deleting}
        onClose={() => setDeleteEntry(null)}
        onConfirm={() => void confirmEntryDelete()}
      />
    </div>
  )
}
