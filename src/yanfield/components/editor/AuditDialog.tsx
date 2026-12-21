"use client"

import { useContext, useEffect, useRef, useState } from "react"
import { AuditNavigation } from "@/components/ai/AuditReport"
import { apiGet } from "@/lib/client/api"
import type { AgentRun } from "@/lib/ai/agent/types"
import { Button, Dialog, Select, Spinner } from "@/components/ui/kit"
import { auditBatchSize, topics, topicLabels, type Topic } from "@/lib/ai/agent/audit-types"
import { estimateAiCost, formatCny, type TokenPrice } from "@/lib/ai/cost"
import { handToAssistant } from "@/lib/editor/hand-off"
import { useT } from "@/lib/i18n"
import type { Chapter, Volume } from "@/lib/types"

type RecentAudit = Pick<AgentRun, "id" | "createdAt" | "request"> & { count: number }

export function AuditDialog({ novelId, chapters, volumes, current, price, onClose }: {
  novelId: string; chapters: Chapter[]; volumes: Volume[]; current: string | null; price?: TokenPrice; onClose: () => void
}) {
  const tr = useT()
  const position = chapters.findIndex(c => c.id === current) + 1 || 1
  const [from, setFrom] = useState(position)
  const [to, setTo] = useState(position)
  const [scope, setScope] = useState("current")
  const [selected, setSelected] = useState<Topic[]>([...topics])
  const [focus, setFocus] = useState("")
  const [history, setHistory] = useState<RecentAudit[]>()
  const navigation = useContext(AuditNavigation)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState("")
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [])
  async function load(id?: string) {
    const controller = new AbortController()
    pending.current = controller
    setLoading(true)
    setError("")
    const query = "?novelId=" + encodeURIComponent(novelId)
    try {
      if (id) {
        const run = await apiGet<AgentRun>("/api/ai/agent/" + encodeURIComponent(id) + query, { signal: controller.signal })
        onClose()
        navigation?.show(run)
      } else setHistory((await apiGet<{ items: RecentAudit[] }>("/api/ai/agent" + query + "&view=recent-audits", { signal: controller.signal })).items)
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("操作失败"))
    } finally { setLoading(false) }
  }
  const options = chapters.map((c, i) => ({ value: String(i + 1), label: (i + 1) + " · " + c.title }))
  const rows = chapters.slice(from - 1, to)
  const count = rows.length
  const words = rows.reduce((total, c) => total + c.wordCount, 0)
  const batches = Math.ceil(count / auditBatchSize)
  const estimate = price && estimateAiCost(Math.ceil(words * 1.6 + count * 950 + batches * 5500), count * 700 + batches * 1800, price)
  const start = () => {
    const names = selected.map(t => tr(topicLabels[t])).join(", ")
    const prompt = tr("检查第 {from} 到 {to} 章的一致性（{names}）", { from, to, names }) + (focus.trim() ? " — " + focus.trim() : "")
    onClose()
    handToAssistant({ reference: null, taskId: "audit", taskLabel: tr("一致性检查"), prompt,
      audit: { from, to, topics: selected, firstId: rows[0].id, lastId: rows[count - 1].id } })
  }
  return <Dialog open onClose={onClose} title={tr("一致性检查")} description={tr("只读审稿。逐章阅读保存的正文，按批次交叉核对。")}
    footer={<><Button className="mr-auto" variant="ghost" disabled={loading}
      onClick={() => history ? setHistory(undefined) : void load()}>{history ? tr("新检查") : tr("最近报告")}</Button>
      <Button variant="ghost" onClick={onClose}>{tr("取消")}</Button>
      {!history && <Button onClick={start} disabled={!count || !selected.length}>{tr("开始检查")}</Button>}</>}>
    {loading && <div role="status" className="py-2"><Spinner size="sm" /></div>}
    {error && <p role="alert" className="text-sm text-danger">{error}</p>}
    {history ? <div className="divide-y divide-line text-sm">
      {!history.length && <p className="py-4 text-ink-3">{tr("暂无已完成的检查报告")}</p>}
      {history.map(entry => <button type="button" key={entry.id} disabled={loading} onClick={() => void load(entry.id)}
        className="block w-full py-3 text-left text-ink hover:text-accent">
        <span className="block text-xs text-ink-3">{new Date(entry.createdAt).toLocaleString()} · {tr("查看报告 · {count} 条意见", { count: entry.count })}</span>
        <span className="mt-1 block break-words leading-6">{entry.request}</span>
      </button>)}
    </div> :
    <div className="space-y-3 text-sm">
      <Select aria-label={tr("章节范围")} value={scope} options={[
        { value: "current", label: tr("当前章节") }, { value: "whole", label: tr("全书") },
        { value: "range", label: tr("指定章节范围") },
        ...volumes.filter(v => chapters.some(c => c.volumeId === v.id)).map(v => ({ value: v.id, label: v.title })),
      ]} onChange={e => {
        const id = e.target.value
        setScope(id)
        if (id === "range") return
        if (id === "current") { setFrom(position); setTo(position); return }
        setFrom(id === "whole" ? 1 : chapters.findIndex(c => c.volumeId === id) + 1)
        setTo(id === "whole" ? chapters.length : chapters.findLastIndex(c => c.volumeId === id) + 1)
      }} />
      {scope === "range" && <div className="grid grid-cols-2 gap-2">
        <Select aria-label={tr("起始章节")} value={String(from)} options={options} onChange={e => setFrom(+e.target.value)} />
        <Select aria-label={tr("结束章节")} value={String(to)} options={options} onChange={e => setTo(+e.target.value)} />
      </div>}
      <div className="grid grid-cols-2 gap-2">
        {topics.map(topic => <label className="flex items-center gap-2" key={topic}>
          <input type="checkbox" checked={selected.includes(topic)} onChange={event => setSelected(event.target.checked
            ? [...selected, topic] : selected.filter(t => t !== topic))} />{tr(topicLabels[topic])}
        </label>)}
      </div>
      <textarea maxLength={500} value={focus} onChange={e => setFocus(e.target.value)} placeholder={tr("补充关注点（可选）")}
        aria-label={tr("补充关注点（可选）")} className="w-full rounded-md border border-line bg-surface p-2" />
      <p className="text-xs leading-5 text-ink-2">{tr("{count} 章 · 约 {calls} 次模型请求", { count, calls: count + 2 * batches })} · {estimate == null ? tr("未设置单价") : tr("预估费用 {amount}", { amount: formatCny(estimate) })}</p>
      <p className="text-xs text-ink-3">{tr("按字数和预计输出估算。实际费用取决于模型、缓存和回复长度。可中途停止并继续。")}</p>
    </div>}
  </Dialog>
}
