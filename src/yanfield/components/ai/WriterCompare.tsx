"use client"

import { useEffect, useRef, useState } from "react"
import { Button, Dialog, Select, Spinner, Textarea, useToast } from "@/components/ui/kit"
import type { WriterRequest, WriterResult } from "@/lib/ai/writer-compare"
import { apiPatch, notifyDataChanged, streamWriterComparison, useApi } from "@/lib/client/api"
import { useEditorBridge } from "@/lib/editor/bridge"
import { useT } from "@/lib/i18n"
import type { AppSettings, Chapter, ContextConfig, ProviderConfig } from "@/lib/types"
import { cn } from "@/lib/ui/cn"

export type WithSavedChapter = <T>(chapterId: string, write: (revision: string) => Promise<T>) => Promise<T>

interface Props {
  novelId: string
  chapterId: string
  context?: Partial<ContextConfig>
  withSavedChapter: WithSavedChapter
  onClose: () => void
}

export function WriterCompare({ novelId, chapterId, context, withSavedChapter, onClose }: Props) {
  const tr = useT()
  const bridge = useEditorBridge()
  const { toast } = useToast()
  const providers = useApi<{ items: ProviderConfig[] }>("/api/providers")
  const settings = useApi<AppSettings>("/api/settings")
  const [snapshot] = useState(() => ({
    selection: bridge?.getSelectionText().trim() ?? "",
    range: bridge?.getSelectionRange?.(),
    html: bridge?.getHtml(),
  }))
  const { selection, range } = snapshot
  const fragments = selection.split("\n").flatMap((text, i) => text.trim() ? [{ id: i + 1, text }] : [])
  const [first, setFirst] = useState("")
  const [second, setSecond] = useState("")
  const [instruction, setInstruction] = useState("")
  const [busy, setBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const [revision, setRevision] = useState("")
  const [names, setNames] = useState<string[]>([])
  const [results, setResults] = useState<WriterResult[]>([])
  const [showAll, setShowAll] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [picks, setPicks] = useState<Record<number, number>>({})
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])

  const catalog = (providers.data?.items ?? []).flatMap(p =>
    p.enabled && p.available !== false && p.kind !== "demo" ? p.models.map(model => ({
      value: JSON.stringify([p.id, model.id]), label: p.name + " · " + (model.label || model.id),
      target: { providerId: p.id, model: model.id },
    })) : [])
  const defaults = settings.data?.defaultContext
  const blocked = !range || !fragments.length || fragments.length > 200 || selection.length > 12000
    ? tr("请选中 1 至 200 段正文，最多 12000 个字符。")
    : context?.outlineOnly || context?.includeSelection === false || defaults?.outlineOnly || defaults?.includeSelection === false
    ? tr("请允许使用选区，并关闭仅大纲模式。")
    : providers.error || settings.error || (providers.data && catalog.length < 2 ? tr("请先在模型设置中启用两个可用模型。") : "")

  const review = names.length > 0 && results.length > 0 && !busy
  const drafts = [0, 1].map(side => {
    const result = results.find(item => item.side === side)
    return result?.replacements ? new Map(result.replacements.map(change => [change.id, change.text])) : null
  })
  const changed = fragments.filter(({ id, text }) =>
    drafts.some(draft => draft?.has(id) && draft.get(id) !== text.trim()))
  const replacements = fragments.flatMap(({ id, text }) => {
    const revised = drafts[picks[id]]?.get(id)
    return revised !== undefined && revised !== text.trim() ? [{ id, text: revised }] : []
  })
  const clearsAll = replacements.length === fragments.length && replacements.every(item => item.text === "")
  const sideLabel = (side: number) => side === 0 ? "A" : "B"
  const requireSnapshot = () => {
    if (!bridge || bridge.getChapterId?.() !== chapterId || bridge.getHtml() !== snapshot.html) {
      throw new Error(tr("章节已有新修改，请重新打开后再操作"))
    }
    return bridge
  }

  async function start() {
    const a = catalog.find(item => item.value === first)
    const b = catalog.find(item => item.value === second)
    if (!a || !b || a.value === b.value || blocked || !range || active.current) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError("")
    setResults([])
    setPicks({})
    setRevealed(false)
    setShowAll(false)
    try {
      const expectedUpdatedAt = await withSavedChapter(chapterId, async value => {
        requireSnapshot()
        return value
      })
      if (controller.signal.aborted) return
      setRevision(expectedUpdatedAt)
      const order = crypto.getRandomValues(new Uint8Array(1))[0] % 2 ? [b, a] : [a, b]
      setNames(order.map(item => item.label))
      const writers: WriterRequest["writers"] = [order[0].target, order[1].target]
      const { includeSelection, outlineOnly, contextBudget, maxTokens } = context ?? {}
      let received = false
      await streamWriterComparison({
        novelId, chapterId, expectedUpdatedAt, selection, range, instruction, writers,
        context: { includeSelection, outlineOnly, contextBudget, maxTokens },
      }, {
        signal: controller.signal,
        onEvent(event) {
          if (controller.signal.aborted) return
          received = true
          if (event.type === "writer-result") setResults(current => [...current, event])
          if (event.type === "error") setError(tr(event.message))
        },
      })
      if (!received && !controller.signal.aborted) setError(tr("生成失败"))
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof Error ? tr(err.message) : tr("生成失败"))
    } finally {
      active.current = null
      setBusy(false)
    }
  }

  async function apply() {
    if (!range || saving || !replacements.length) return
    setSaving(true)
    setError("")
    try {
      await withSavedChapter(chapterId, async expectedUpdatedAt => {
        const editor = requireSnapshot()
        if (revision !== expectedUpdatedAt) throw new Error(tr("章节已有新修改，请重新打开后再操作"))
        const saved = await apiPatch<Chapter>("/api/ai/compare", {
          novelId, chapterId, expectedUpdatedAt, selection, range, replacements,
        })
        editor.syncSaved?.(saved)
      })
      notifyDataChanged("agent")
      toast({ title: tr("已应用所选段落，原稿可从章节版本恢复。"), tone: "success" })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? tr(err.message) : tr("保存失败"))
    } finally {
      setSaving(false)
    }
  }

  function close() {
    if (saving) return
    active.current?.abort()
    onClose()
  }

  return <Dialog open onClose={close} title={tr("双写手盲选")} width={review ? 940 : 620}
    description={review ? tr("逐段点选原文、A 或 B。应用前会自动保存原稿版本。")
      : tr("仅将选区和指令发给两个模型，将并行调用两次，可能产生费用。")}
    footer={busy ? <Button onClick={() => active.current?.abort()}>{tr("停止生成")}</Button> : <>
      <Button onClick={close} disabled={saving}>{tr("取消")}</Button>
      {review ? <>
        <Button disabled={saving} onClick={() => { setNames([]); setError("") }}>{tr("重新选模型")}</Button>
        <Button variant="primary" loading={saving} disabled={!replacements.length || clearsAll} onClick={apply}>
          {tr("应用 {count} 段", { count: replacements.length })}
        </Button>
      </> : <Button variant="primary" onClick={start}
        disabled={!!blocked || !defaults || !first || !second || first === second || !instruction.trim()}>
        {tr("开始盲选")}
      </Button>}
    </>}>
    {error && <p role="alert" className="mb-3 text-sm text-danger">{error}</p>}
    {busy ? <div role="status" className="flex items-center gap-3 py-6 text-sm">
      <Spinner />{tr("写手已返回 {count}/2", { count: results.length })}
    </div> : !review ? blocked ? <p className="text-sm text-ink-2">{blocked}</p> :
      <div className="space-y-4">
        <div className="max-h-36 overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface-2 p-3 text-sm">{selection}</div>
        {[first, second].map((value, i) => <Select key={i} value={value}
          label={tr("模型 {n}", { n: i + 1 })} placeholder={tr("请选择模型")}
          options={catalog.map(item => ({ ...item, disabled: item.value === (i ? first : second) }))}
          onChange={event => (i ? setSecond : setFirst)(event.target.value)} />)}
        <Textarea label={tr("共同改写指令")} value={instruction} onChange={e => setInstruction(e.target.value)}
          rows={3} maxLength={2000} placeholder={tr("例如，去掉说教式结尾，保留对话和原有语气。")} />
      </div> :
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => setPicks({})}>{tr("全选原文")}</Button>
          {drafts.map((draft, side) => <Button key={side} size="sm" disabled={!draft?.size}
            onClick={() => setPicks(Object.fromEntries(fragments.map(({ id }) => [id, side])))}>
            {tr("全选 {side}", { side: sideLabel(side) })}
          </Button>)}
          <Button size="sm" variant="ghost" onClick={() => setRevealed(!revealed)}>
            {revealed ? tr("隐藏写手") : tr("揭晓写手")}
          </Button>
          <span className="text-xs text-ink-2">≈ {results.reduce((sum, r) => sum + r.tokens, 0)}{tr(" tokens")}</span>
        </div>
        {drafts.map((draft, side) => <div className="text-sm text-ink-2" key={side}>
          {revealed && <p>{sideLabel(side)} · {names[side]}</p>}
          {!draft ? <p role="alert">{tr("{side} 未返回有效稿件。", { side: sideLabel(side) })}</p> :
            !draft.size && <p>{tr("{side} 保留了原文。", { side: sideLabel(side) })}</p>}
        </div>)}
        {clearsAll && <p role="alert" className="text-sm text-danger">{tr("不能清空整个选区。")}</p>}
        {changed.length < fragments.length && <label className="flex items-center gap-2 text-xs text-ink-2">
          <input type="checkbox" checked={showAll} onChange={event => setShowAll(event.target.checked)} />
          {tr("显示未改动的段落（{n}）", { n: fragments.length - changed.length })}
        </label>}
        {(showAll ? fragments : changed).map(({ id, text }) => <div key={id} className="grid gap-2 border-t border-line pt-3">
          <p className="text-xs text-ink-3">{tr("选区第 {n} 行", { n: id })}</p>
          {[-1, 0, 1].map(side => {
            const original = side === -1
            const candidate = original ? text : drafts[side]?.get(id)
            if (!original && !drafts[side]) return null
            const selected = (picks[id] ?? -1) === side
            return <button type="button" key={side} aria-pressed={selected} disabled={saving}
              onClick={() => setPicks(current => ({ ...current, [id]: side }))}
              className={cn("flex items-start gap-3 rounded-md border p-3 text-left text-sm [overflow-wrap:anywhere]",
                selected ? "border-accent bg-accent/10" : "border-line hover:bg-surface-2")}>
              <strong className="min-w-16 text-accent">{original ? tr("原文") : sideLabel(side)}</strong>
              <span className="min-w-0 whitespace-pre-wrap break-words">{candidate === "" ? <span className="text-danger">{tr("清空该片段")}</span> : candidate ?? tr("同原文")}</span>
            </button>
          })}
        </div>)}
      </div>}
  </Dialog>
}
