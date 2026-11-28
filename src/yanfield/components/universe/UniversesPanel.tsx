"use client"

import * as React from "react"
import { Globe, Pencil, Plus, Trash2, Users } from "lucide-react"
import { Badge, Button, Card, ConfirmDialog, EmptyState, IconButton, Input, Select, Textarea } from "@/components/ui/kit"
import { apiDelete, apiPost } from "@/lib/client/api"
import { useT } from "@/lib/i18n"
import type { Novel, Universe, UniverseEntity, UniverseEntityKind, UniverseMember } from "@/lib/types"
import { cn } from "@/lib/ui/cn"
import {
  useUniverseList,
  useUniverseWrite,
  WorkbenchError,
  WorkbenchLoading,
  splitList,
  type UniverseWrite,
} from "./workbench-shared"

const ENTITY_KIND_LABELS: Record<UniverseEntityKind, string> = {
  character: "角色",
  location: "地点",
  world: "设定",
  item: "道具",
  event: "事件",
}

const ENTITY_KIND_OPTIONS = (Object.keys(ENTITY_KIND_LABELS) as UniverseEntityKind[]).map((value) => ({ value, label: value }))

function UniverseEditor({ universe, write, refresh, onSaved, onCancel }: {
  universe?: Universe
  write: UniverseWrite
  refresh: () => Promise<unknown>
  onSaved: (item: Universe) => void
  onCancel: () => void
}) {
  const tr = useT()
  const [name, setName] = React.useState(universe?.name ?? "")
  const [description, setDescription] = React.useState(universe?.description ?? "")
  const [rules, setRules] = React.useState(universe?.rules.join("\n") ?? "")
  const [saving, setSaving] = React.useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!name.trim()) return
    setSaving(true)
    const body = { name: name.trim(), description, rules: splitList(rules) }
    const saved = universe
      ? await write.update(`/api/universes/${universe.id}`, universe, body, refresh, tr("宇宙已保存"), onCancel)
      : await write.create(() => apiPost<Universe>("/api/universes", body), tr("宇宙已创建"))
    setSaving(false)
    if (saved) onSaved(saved)
  }

  return (
    <Card className="p-3">
      <h3 className="text-[12.5px] font-medium text-ink">{universe ? tr("编辑宇宙") : tr("创建宇宙")}</h3>
      <form className="mt-3 space-y-3" onSubmit={(event) => void submit(event)}>
        <Input label={tr("宇宙名称")} value={name} onChange={(event) => setName(event.target.value)} required autoFocus />
        <Textarea label={tr("宇宙简介")} value={description} onChange={(event) => setDescription(event.target.value)} className="min-h-20" />
        <Textarea label={tr("世界规则")} hint={tr("每行一条")} value={rules} onChange={(event) => setRules(event.target.value)} className="min-h-20" />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>{tr("取消")}</Button>
          <Button type="submit" variant="primary" size="sm" loading={saving} disabled={!name.trim()}>{tr("保存")}</Button>
        </div>
      </form>
    </Card>
  )
}

function EntityEditor({ universeId, entity, write, refresh, onSaved, onCancel }: {
  universeId: string
  entity?: UniverseEntity
  write: UniverseWrite
  refresh: () => Promise<unknown>
  onSaved: (item: UniverseEntity) => void
  onCancel: () => void
}) {
  const tr = useT()
  const [kind, setKind] = React.useState<UniverseEntityKind>(entity?.kind ?? "character")
  const [name, setName] = React.useState(entity?.name ?? "")
  const [summary, setSummary] = React.useState(entity?.summary ?? "")
  const [details, setDetails] = React.useState(JSON.stringify(entity?.details ?? {}, null, 2))
  const [error, setError] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    let parsed: Record<string, unknown>
    try {
      const value: unknown = JSON.parse(details || "{}")
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("invalid")
      parsed = value as Record<string, unknown>
    } catch {
      setError(tr("详情必须是有效的 JSON 对象。"))
      return
    }
    if (!name.trim()) return
    setError(null)
    setSaving(true)
    const body = { kind, name: name.trim(), summary, details: parsed }
    const saved = entity
      ? await write.update(`/api/universe-entities/${entity.id}`, entity, body, refresh, tr("共享实体已保存"), onCancel)
      : await write.create(() => apiPost<UniverseEntity>("/api/universe-entities", { universeId, ...body }), tr("共享实体已创建"))
    setSaving(false)
    if (saved) onSaved(saved)
  }

  return (
    <Card className="p-3">
      <h3 className="text-[12.5px] font-medium text-ink">{entity ? tr("编辑共享实体") : tr("创建共享实体")}</h3>
      <form className="mt-3 space-y-3" onSubmit={(event) => void submit(event)}>
        <Select
          label={tr("实体类型")}
          value={kind}
          onChange={(event) => setKind(event.target.value as UniverseEntityKind)}
          options={ENTITY_KIND_OPTIONS.map((option) => ({ ...option, label: tr(ENTITY_KIND_LABELS[option.value as UniverseEntityKind]) }))}
        />
        <Input label={tr("实体名称")} value={name} onChange={(event) => setName(event.target.value)} required autoFocus />
        <Textarea label={tr("实体摘要")} value={summary} onChange={(event) => setSummary(event.target.value)} className="min-h-20" />
        <Textarea label={tr("实体详情（JSON）")} value={details} onChange={(event) => setDetails(event.target.value)} error={error} className="min-h-28 font-mono text-[12px]" />
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" size="sm" onClick={onCancel}>{tr("取消")}</Button>
          <Button type="submit" variant="primary" size="sm" loading={saving} disabled={!name.trim()}>{tr("保存")}</Button>
        </div>
      </form>
    </Card>
  )
}

function MemberNote({ member, write, refresh, onSaved }: {
  member: UniverseMember
  write: UniverseWrite
  refresh: () => Promise<unknown>
  onSaved: (item: UniverseMember) => void
}) {
  const tr = useT()
  const [note, setNote] = React.useState(member.note)
  const [saving, setSaving] = React.useState(false)
  const save = async () => {
    setSaving(true)
    const saved = await write.update(`/api/universe-members/${member.id}`, member, { note }, refresh, tr("成员备注已保存"))
    setSaving(false)
    if (saved) onSaved(saved)
  }
  return (
    <div className="mt-2 flex items-center gap-2">
      <Input value={note} onChange={(event) => setNote(event.target.value)} aria-label={tr("成员备注")} placeholder={tr("补充这部作品在宇宙中的位置")} className="min-w-0 flex-1" />
      <Button variant="ghost" size="sm" loading={saving} onClick={() => void save()}>{tr("保存")}</Button>
    </div>
  )
}

export function UniversesPanel({ novelId, wide }: { novelId: string; wide: boolean }) {
  const tr = useT()
  const write = useUniverseWrite()
  const universesApi = useUniverseList<Universe>("/api/universes")
  const novelsApi = useUniverseList<Novel>("/api/novels")
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [universeEditor, setUniverseEditor] = React.useState<{ mode: "create" } | { mode: "edit"; item: Universe } | null>(null)
  const [entityEditor, setEntityEditor] = React.useState<{ mode: "create" } | { mode: "edit"; item: UniverseEntity } | null>(null)
  const [memberNovelId, setMemberNovelId] = React.useState("")
  const [memberNote, setMemberNote] = React.useState("")
  const [addingMember, setAddingMember] = React.useState(false)
  const [deleteUniverse, setDeleteUniverse] = React.useState<Universe | null>(null)
  const [deleteEntity, setDeleteEntity] = React.useState<UniverseEntity | null>(null)
  const [deleteMember, setDeleteMember] = React.useState<UniverseMember | null>(null)
  const [deleting, setDeleting] = React.useState(false)

  const selected = universesApi.items.find((item) => item.id === selectedId) ?? null
  const membersApi = useUniverseList<UniverseMember>(selected ? `/api/universes/${selected.id}/members` : null)
  const entitiesApi = useUniverseList<UniverseEntity>(selected ? `/api/universe-entities?universeId=${encodeURIComponent(selected.id)}` : null)

  React.useEffect(() => {
    if (selectedId && universesApi.items.some((item) => item.id === selectedId)) return
    setSelectedId(universesApi.items[0]?.id ?? null)
  }, [selectedId, universesApi.items])

  React.useEffect(() => {
    setEntityEditor(null)
    setMemberNovelId("")
    setMemberNote("")
  }, [selectedId])

  const novelTitles = React.useMemo(() => new Map(novelsApi.items.map((novel) => [novel.id, novel.title])), [novelsApi.items])
  const availableNovels = novelsApi.items.filter((novel) => !membersApi.items.some((member) => member.novelId === novel.id))

  const saveUniverse = (item: Universe) => {
    universesApi.setItems((prev) => prev.some((entry) => entry.id === item.id) ? prev.map((entry) => entry.id === item.id ? item : entry) : [item, ...prev])
    setSelectedId(item.id)
    setUniverseEditor(null)
  }

  const addMember = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!selected || !memberNovelId) return
    setAddingMember(true)
    const member = await write.create(
      () => apiPost<UniverseMember>(`/api/universes/${selected.id}/members`, { novelId: memberNovelId, note: memberNote }),
      tr("作品已加入宇宙"),
    )
    setAddingMember(false)
    if (member) {
      membersApi.setItems((prev) => [...prev, member])
      setMemberNovelId("")
      setMemberNote("")
    }
  }

  const confirmUniverseDelete = async () => {
    if (!deleteUniverse) return
    setDeleting(true)
    const ok = await write.remove(() => apiDelete(`/api/universes/${deleteUniverse.id}`), tr("宇宙已删除"))
    setDeleting(false)
    if (ok) {
      setDeleteUniverse(null)
      setSelectedId(null)
      await universesApi.refresh()
    }
  }

  const confirmEntityDelete = async () => {
    if (!deleteEntity) return
    setDeleting(true)
    const ok = await write.remove(() => apiDelete(`/api/universe-entities/${deleteEntity.id}`), tr("共享实体已删除"))
    setDeleting(false)
    if (ok) {
      setDeleteEntity(null)
      await entitiesApi.refresh()
    }
  }

  const confirmMemberDelete = async () => {
    if (!deleteMember) return
    setDeleting(true)
    const ok = await write.remove(() => apiDelete(`/api/universe-members/${deleteMember.id}`), tr("作品已移出宇宙"))
    setDeleting(false)
    if (ok) {
      setDeleteMember(null)
      await membersApi.refresh()
    }
  }

  return (
    <div className={cn("grid min-w-0 gap-4 p-4", wide ? "grid-cols-[280px_minmax(0,1fr)]" : "grid-cols-1")}>
      <section className="min-w-0 space-y-3" aria-label={tr("宇宙列表")}>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-medium text-ink">{tr("宇宙列表")}</h3>
          <Button size="sm" variant="primary" icon={<Plus className="size-3.5" />} onClick={() => setUniverseEditor({ mode: "create" })}>{tr("新建")}</Button>
        </div>
        {universesApi.loading && !universesApi.data ? <WorkbenchLoading /> : null}
        {universesApi.error ? <WorkbenchError message={universesApi.error} onRetry={universesApi.refresh} /> : null}
        <div className="space-y-2">
          {universesApi.items.map((universe) => (
            <Card key={universe.id} padded={false} className={cn("border", selectedId === universe.id ? "border-accent/50 bg-accent-soft/30" : "border-line")}>
              <button type="button" onClick={() => setSelectedId(universe.id)} className="flex w-full items-center gap-2.5 p-3 text-left">
                <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-surface-2 text-ink-3"><Globe className="size-4" aria-hidden /></span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-medium text-ink">{universe.name}</span>
                  <span className="mt-0.5 block truncate text-[10.5px] text-ink-3">{universe.description || tr("暂无简介")}</span>
                </span>
              </button>
            </Card>
          ))}
          {!universesApi.loading && universesApi.items.length === 0 ? <EmptyState title={tr("还没有宇宙")} description={tr("创建一个宇宙，把多部作品与共享资料放进同一空间。")} /> : null}
        </div>
        {universeEditor ? (
          <UniverseEditor
            key={universeEditor.mode === "edit" ? `${universeEditor.item.id}:${universeEditor.item.updatedAt}` : "create"}
            universe={universeEditor.mode === "edit" ? universeEditor.item : undefined}
            write={write}
            refresh={universesApi.refresh}
            onCancel={() => setUniverseEditor(null)}
            onSaved={saveUniverse}
          />
        ) : null}
      </section>

      {selected ? (
        <section className="min-w-0 space-y-4" aria-label={tr("宇宙详情")}>
          <Card className="p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="break-words font-serif text-[20px] text-ink">{selected.name}</h3>
                <p className="mt-1 whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-ink-2">{selected.description || tr("暂无简介")}</p>
              </div>
              <div className="flex shrink-0 gap-1">
                <Button size="sm" variant="ghost" icon={<Pencil className="size-3.5" />} onClick={() => setUniverseEditor({ mode: "edit", item: selected })}>{tr("编辑")}</Button>
                <IconButton label={tr("删除宇宙")} size="sm" onClick={() => setDeleteUniverse(selected)}><Trash2 className="size-3.5" /></IconButton>
              </div>
            </div>
            {selected.rules.length ? (
              <div className="mt-3 rounded-md bg-surface-2 p-3">
                <p className="text-[11px] font-medium text-ink-3">{tr("世界规则")}</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[12px] leading-relaxed text-ink-2">{selected.rules.map((rule, index) => <li key={`${index}:${rule}`} className="break-words">{rule}</li>)}</ul>
              </div>
            ) : null}
          </Card>

          <Card className="min-w-0 p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="inline-flex items-center gap-2 text-[13px] font-medium text-ink"><Users className="size-4 text-ink-3" aria-hidden />{tr("成员作品")}</h3>
              <Badge>{tr("{count} 部", { count: membersApi.items.length })}</Badge>
            </div>
            {membersApi.error ? <WorkbenchError message={membersApi.error} onRetry={membersApi.refresh} /> : null}
            {membersApi.loading && !membersApi.data ? <WorkbenchLoading /> : null}
            <ul className="mt-3 divide-y divide-line/70">
              {membersApi.items.map((member) => (
                <li key={member.id} className="min-w-0 py-3">
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-medium text-ink">{novelTitles.get(member.novelId) ?? member.novelId}</p>
                      {member.novelId === novelId ? <Badge tone="accent" className="mt-1">{tr("当前作品")}</Badge> : null}
                    </div>
                    <IconButton label={tr("移除作品")} size="sm" onClick={() => setDeleteMember(member)}><Trash2 className="size-3.5" /></IconButton>
                  </div>
                  <MemberNote key={`${member.id}:${member.updatedAt}`} member={member} write={write} refresh={membersApi.refresh} onSaved={(saved) => membersApi.setItems((prev) => prev.map((item) => item.id === saved.id ? saved : item))} />
                </li>
              ))}
              {!membersApi.loading && membersApi.items.length === 0 ? <li className="py-3 text-[12px] text-ink-3">{tr("还没有成员作品。")}</li> : null}
            </ul>
            {availableNovels.length ? (
              <form className="mt-3 space-y-2 border-t border-line pt-3" onSubmit={(event) => void addMember(event)}>
                <Select label={tr("加入作品")} value={memberNovelId} onChange={(event) => setMemberNovelId(event.target.value)} options={availableNovels.map((novel) => ({ value: novel.id, label: novel.title }))} placeholder={tr("选择作品")} required />
                <Input label={tr("成员备注")} value={memberNote} onChange={(event) => setMemberNote(event.target.value)} placeholder={tr("补充这部作品在宇宙中的位置")} />
                <Button type="submit" size="sm" variant="secondary" loading={addingMember} disabled={!memberNovelId}>{tr("加入宇宙")}</Button>
              </form>
            ) : null}
          </Card>

          <Card className="min-w-0 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[13px] font-medium text-ink">{tr("共享实体")}</h3>
              <Button size="sm" variant="secondary" icon={<Plus className="size-3.5" />} onClick={() => setEntityEditor({ mode: "create" })}>{tr("新建实体")}</Button>
            </div>
            {entityEditor ? (
              <div className="mt-3">
                <EntityEditor
                  key={entityEditor.mode === "edit" ? entityEditor.item.id : "create"}
                  universeId={selected.id}
                  entity={entityEditor.mode === "edit" ? entityEditor.item : undefined}
                  write={write}
                  refresh={entitiesApi.refresh}
                  onCancel={() => setEntityEditor(null)}
                  onSaved={(saved) => {
                    entitiesApi.setItems((prev) => prev.some((item) => item.id === saved.id) ? prev.map((item) => item.id === saved.id ? saved : item) : [saved, ...prev])
                    setEntityEditor(null)
                  }}
                />
              </div>
            ) : null}
            {entitiesApi.error ? <WorkbenchError message={entitiesApi.error} onRetry={entitiesApi.refresh} /> : null}
            {entitiesApi.loading && !entitiesApi.data ? <WorkbenchLoading /> : null}
            <div className="mt-3 grid gap-2 sm:grid-cols-2">
              {entitiesApi.items.map((entity) => (
                <Card key={entity.id} className="min-w-0 p-3">
                  <div className="flex items-start gap-2">
                    <Badge tone="jade" className="shrink-0">{tr(ENTITY_KIND_LABELS[entity.kind])}</Badge>
                    <div className="min-w-0 flex-1">
                      <p className="break-words text-[12.5px] font-medium text-ink">{entity.name}</p>
                      <p className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-[11.5px] leading-relaxed text-ink-3">{entity.summary || tr("暂无摘要")}</p>
                    </div>
                    <div className="flex shrink-0">
                      <IconButton label={tr("编辑共享实体")} size="sm" onClick={() => setEntityEditor({ mode: "edit", item: entity })}><Pencil className="size-3.5" /></IconButton>
                      <IconButton label={tr("删除共享实体")} size="sm" onClick={() => setDeleteEntity(entity)}><Trash2 className="size-3.5" /></IconButton>
                    </div>
                  </div>
                </Card>
              ))}
              {!entitiesApi.loading && entitiesApi.items.length === 0 ? <p className="rounded-md border border-dashed border-line p-4 text-center text-[12px] text-ink-3">{tr("还没有共享实体。")}</p> : null}
            </div>
          </Card>
        </section>
      ) : (
        <EmptyState title={tr("选择一个宇宙")} description={tr("查看成员作品、世界规则与共享实体。")} />
      )}

      <ConfirmDialog
        open={Boolean(deleteUniverse)}
        title={tr("删除宇宙？")}
        description={tr("将删除「{name}」及其成员关系和共享实体。", { name: deleteUniverse?.name ?? "" })}
        confirmText={tr("删除")}
        danger
        loading={deleting}
        onClose={() => setDeleteUniverse(null)}
        onConfirm={() => void confirmUniverseDelete()}
      />
      <ConfirmDialog
        open={Boolean(deleteEntity)}
        title={tr("删除共享实体？")}
        description={tr("「{name}」将从宇宙中删除。", { name: deleteEntity?.name ?? "" })}
        confirmText={tr("删除")}
        danger
        loading={deleting}
        onClose={() => setDeleteEntity(null)}
        onConfirm={() => void confirmEntityDelete()}
      />
      <ConfirmDialog
        open={Boolean(deleteMember)}
        title={tr("移出这部作品？")}
        description={tr("只会解除宇宙成员关系，不会删除作品本身。")}
        confirmText={tr("移除")}
        danger
        loading={deleting}
        onClose={() => setDeleteMember(null)}
        onConfirm={() => void confirmMemberDelete()}
      />
    </div>
  )
}
