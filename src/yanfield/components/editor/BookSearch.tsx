"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { Button, Dialog, Select } from "@/components/ui/kit"
import { apiGet } from "@/lib/client/api"
import { handToAssistant } from "@/lib/editor/hand-off"
import { searchKinds, searchLabels, type BookHit, type BookResults } from "@/lib/editor/passage"
import { useT } from "@/lib/i18n"
import type { Chapter, Volume } from "@/lib/types"

export interface SearchPosition {
  query: string
  index: number
  total: number
}

export function BookSearch({ initialProseQuery, onMinimize, novelId, chapters, volumes, open, onClose, onOpen }: {
  initialProseQuery?: string
  novelId: string; chapters: Chapter[]; volumes: Volume[]; open: boolean
  onMinimize: (position?: SearchPosition) => void
  onClose: () => void; onOpen: (hit: BookHit) => void
}) {
  const tr = useT()
  const [query, setQuery] = useState(initialProseQuery ?? "")
  const [kind, setKind] = useState(initialProseQuery ? "chapter" : "")
  const [scope, setScope] = useState("")
  const [from, setFrom] = useState(1)
  const [to, setTo] = useState(0)
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState<BookResults>()
  const [error, setError] = useState("")
  const params = new URLSearchParams({ novelId, q: query.trim(), offset: String(offset) })
  if (kind) params.set("kind", kind)
  if (scope) {
    const start = scope === "range" ? from : chapters.findIndex(c => c.volumeId === scope) + 1
    const end = scope === "range" ? to || chapters.length : chapters.findLastIndex(c => c.volumeId === scope) + 1
    params.set("from", String(start))
    params.set("to", String(end))
  }
  const position = useRef({ top: 0, selected: -1 })
  const [refresh, setRefresh] = useState(0)
  const restore = useCallback((element: HTMLDivElement | null) => {
    if (element && open) element.scrollTop = position.current.top
  }, [open])
  const url = query.trim() ? "/api/book-search?" + params : ""
  useEffect(() => {
    position.current = { top: 0, selected: -1 }
    onMinimize()
    setPage(undefined)
    setError("")
    if (!url) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const next = await apiGet<BookResults>(url, { signal: controller.signal })
        if (!controller.signal.aborted) setPage(next)
      } catch (err) {
        if (!controller.signal.aborted) setError(String(err))
      }
    }, 180)
    return () => { clearTimeout(timer); controller.abort() }
  }, [url, refresh, onMinimize])
  const options = chapters.map((c, i) => ({ value: String(i + 1), label: (i + 1) + " · " + c.title }))
  return <Dialog open={open} onClose={onClose} title={tr("全书搜索")} width={680}>
    <input autoFocus value={query} maxLength={160} aria-label={tr("搜索正文和资料")} placeholder={tr("搜索正文和资料")}
      className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink"
      onChange={event => { setQuery(event.target.value); setOffset(0) }} />
    <div className="my-3 grid grid-cols-2 gap-2">
      <Select aria-label={tr("资料类型")} value={kind} onChange={e => { setKind(e.target.value); setOffset(0) }}
        options={[{ value: "", label: tr("全部资料类型") }, ...searchKinds.map(value => ({ value, label: tr(searchLabels[value]) }))]} />
      <Select aria-label={tr("章节范围")} value={scope} onChange={e => { setScope(e.target.value); setOffset(0) }}
        options={[{ value: "", label: tr("全书") }, { value: "range", label: tr("指定章节范围") },
          ...volumes.filter(v => chapters.some(c => c.volumeId === v.id)).map(v => ({ value: v.id, label: v.title }))]} />
      {scope === "range" && <>
        <Select aria-label={tr("起始章节")} value={String(from)} options={options} onChange={e => { setFrom(+e.target.value); setOffset(0) }} />
        <Select aria-label={tr("结束章节")} value={String(to || chapters.length)} options={options} onChange={e => { setTo(+e.target.value); setOffset(0) }} />
      </>}
    </div>
    <div className="flex items-center gap-2 text-xs text-ink-3" role="status">
      <span className="mr-auto">{error || (page ? tr("共 {count} 条结果", { count: page.total }) : url ? tr("搜索中…") : tr("输入关键词，按原文精确查找"))}</span>
      {page && <Button size="sm" variant="ghost" onClick={() => setRefresh(n => n + 1)}>{tr("刷新")}</Button>}
      {offset > 0 && <Button size="sm" variant="ghost" onClick={() => setOffset(offset - 50)}>{tr("上一页")}</Button>}
      {page && offset + 50 < page.total && <Button size="sm" variant="ghost" onClick={() => setOffset(offset + 50)}>{tr("下一页")}</Button>}
    </div>
    <div ref={restore} onScroll={event => { if (open) position.current.top = event.currentTarget.scrollTop }}
      className="scroll-thin mt-2 max-h-[45vh] divide-y divide-line overflow-y-auto" key={url}>
      {page?.items.map((hit, i) => <div key={i} className={position.current.selected === i
        ? "flex items-center gap-2 rounded-md bg-accent/10 py-2 ring-1 ring-inset ring-accent/30"
        : "flex items-center gap-2 py-2"}>
        <button type="button" aria-current={position.current.selected === i || undefined} onClick={() => {
          position.current.selected = i
          onMinimize({ query: query.trim(), index: offset + i + 1, total: page.total })
          onOpen(hit)
        }} className="min-w-0 flex-1 rounded-md p-1 text-left hover:bg-surface-2">
          <span className="block truncate text-xs text-ink-3">{tr(searchLabels[hit.kind])} · {hit.number ? hit.number + " · " : ""}{hit.title || tr("总纲")}</span>
          <span className="break-words text-sm leading-6">{hit.before}<mark className="bg-surface-2 font-semibold text-jade">{hit.quote}</mark>{hit.after}</span>
        </button>
        {hit.kind !== "outline" && <Button size="sm" variant="ghost" onClick={() => {
          if (hit.kind === "outline") return
          onClose()
          handToAssistant({ taskId: "book-search", taskLabel: hit.title, referenceOnly: true,
            reference: { type: hit.kind, id: hit.id, label: hit.title },
            prompt: hit.source ? tr("《{title}》中「{text}」", { title: hit.title, text: hit.before + hit.quote + hit.after }) : "" })
        }}>{tr("引用给 AI")}</Button>}
      </div>)}
    </div>
  </Dialog>
}
