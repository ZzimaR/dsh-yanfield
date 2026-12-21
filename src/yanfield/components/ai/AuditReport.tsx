"use client"

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react"
import { Button, Dialog, Select, Spinner, useToast } from "@/components/ui/kit"
import { broadcastRun } from "@/lib/ai/agent/client"
import { decisions, topicLabels, type Decision, type Finding } from "@/lib/ai/agent/audit-types"
import type { AgentRun } from "@/lib/ai/agent/types"
import { apiPatch } from "@/lib/client/api"
import { handToAssistant } from "@/lib/editor/hand-off"
import { useT } from "@/lib/i18n"
import { SourceLink } from "./SourceLinks"

const statusLabels = { open: "待判断", intentional: "有意安排", ignored: "已忽略", resolved: "已解决" }
const levels = { conflict: "疑似明确冲突", possible: "需要确认", advice: "写作建议" }

// Model anchors are scoped to a review snapshot, not paragraph numbers.
function readable(text: string, from: number, to: number, label: (chapter: number) => string) {
  return text.replace(/\[?\bC(\d+)(P\d+)?\b\]?/g, (token, chapter, anchor) => {
    const n = Number(chapter)
    return anchor || (n >= from && n <= to) ? label(n) : token
  })
}

interface Viewer {
  run: AgentRun
  disabled: boolean
  open: boolean
  finding?: number
}

export const AuditNavigation = createContext<{
  show: (run: AgentRun, disabled?: boolean) => void
  sync: (run: AgentRun, disabled?: boolean) => void
} | null>(null)

// The editor outlives the chat drawer and the recent-reports picker.
export function useAuditNavigation() {
  const [viewer, setViewer] = useState<Viewer>()
  const navigation = useMemo(() => ({
    show(run: AgentRun, disabled = false) {
      setViewer(current => ({ run, disabled, open: true,
        finding: current?.run.id === run.id ? current.finding : undefined }))
    },
    sync(run: AgentRun, disabled?: boolean) {
      setViewer(current => current?.run.id === run.id && run.updatedAt >= current.run.updatedAt
        ? { ...current, run, disabled: disabled ?? current.disabled } : current)
    },
  }), [])
  return {
    navigation,
    finding: viewer?.finding,
    count: viewer?.run.audit?.findings.length,
    reopen: () => setViewer(current => current && { ...current, open: true }),
    dismiss: () => setViewer(undefined),
    dialog: viewer && <AuditReportDialog key={viewer.run.id} run={viewer.run} open={viewer.open}
      disabled={viewer.disabled} onSaved={navigation.sync}
      onClose={finding => setViewer(current => current && { ...current, open: false, finding: finding ?? current.finding })} />,
  }
}

export function AuditReport({ run, disabled, onResume }: {
  run: AgentRun
  disabled: boolean
  onResume?: (failedOnly?: boolean) => void
}) {
  const tr = useT()
  const navigation = useContext(AuditNavigation)
  useEffect(() => navigation?.sync(run, disabled), [navigation, run, disabled])
  const report = run.audit
  const review = run.review
  if (!report || !review) return null
  const running = run.status === "running"
  const finished = review.finished
  const total = review.chapters.length
  const read = review.chapters.filter(chapter => chapter.note).length
  const progress = review.phase === "verifying" ? tr("正在复核引文")
    : review.phase === "comparing" ? tr("正在比对章节")
    : tr("正在逐章阅读")
  return <section className="my-3 space-y-2 text-xs leading-5 text-ink-2">
    <div className="rounded-lg border border-line bg-surface-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <strong className="text-ink">{tr("一致性检查")}</strong>
        <span className="tabular-nums">{tr("已交叉核对 {done}/{total} 章", { done: report.through, total })}</span>
      </div>
      {running && <div role="status" className="mt-2 flex items-center gap-2 text-accent">
        <Spinner size="sm" />{progress} · {tr("已读 {done}/{total} 章", { done: read, total })}
      </div>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {(!running || report.through > 0) && <Button size="sm" variant="secondary" onClick={() => navigation?.show(run, disabled)}>
          {tr("查看报告 · {count} 条意见", { count: report.findings.length })}
        </Button>}
        {!running && !finished && onResume && <Button size="sm" disabled={disabled} onClick={() => onResume()}>{tr("继续审稿")}</Button>}
      </div>
    </div>
  </section>
}

function AuditReportDialog({ run, open, disabled, onClose, onSaved }: {
  run: AgentRun
  open: boolean
  disabled: boolean
  onClose: (finding?: number) => void
  onSaved?: (run: AgentRun) => void
}) {
  const tr = useT()
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const [activeSource, setActiveSource] = useState<Finding["evidence"][number]>()
  const body = useRef<HTMLDivElement>(null)
  const scroll = useRef(0)
  const expanded = useRef(new Map<string, boolean>())
  const attachBody = useCallback((element: HTMLDivElement | null) => {
    body.current = element
    if (element) element.scrollTop = scroll.current
  }, [])
  const report = run.audit
  const review = run.review
  if (!report || !review) return null
  const finished = review.finished
  const explain = (text: string) => readable(text, review.from, review.to, n => tr("第 {n} 章", { n }))
  const close = (finding?: number) => {
    scroll.current = body.current?.scrollTop ?? 0
    onClose(finding)
  }
  function disclosure(key: string, initial = false) {
    const states = expanded.current
    return {
      open: states.get(key) ?? initial,
      onToggle: (event: React.SyntheticEvent<HTMLDetailsElement>) => {
        states.set(key, event.currentTarget.open)
      },
    }
  }
  const update = async (findingId: string, decision: Decision) => {
    setBusy(true)
    try {
      const saved = await apiPatch<AgentRun>("/api/ai/agent/" + run.id, {
        op: "finding", findingId, decision, novelId: run.novelId, expectedUpdatedAt: run.updatedAt,
      })
      onSaved?.(saved)
      broadcastRun(saved)
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : tr("操作失败"), tone: "error" })
    } finally { setBusy(false) }
  }
  const suggest = (item: Finding) => {
    const source = item.evidence.at(-1)!
    const prompt = tr("请核对以下审稿意见，仅为《{title}》生成修订候选，保留无关文字。", { title: source.title })
    close()
    handToAssistant({ revision: source, reference: { type: "chapter", id: source.chapterId, label: source.title },
      taskId: "audit-fix", taskLabel: tr("根据检查结果修订"),
      prompt: [prompt, explain(item.reason), explain(item.suggestion), ...item.evidence.map(e => e.title + " · “" + e.quote + "”")].join("\n") })
  }
  return <Dialog open={open} onClose={() => close()} bodyRef={attachBody} width={760} title={tr("一致性检查")} description={run.request}>
    <div className="space-y-3 text-sm leading-relaxed text-ink-2">
    <details {...disclosure("notes")}>
      <summary className="cursor-pointer text-xs">{tr("查看逐章笔记")}</summary>
      {review.chapters.map(item => <div key={item.chapterId} className="mt-3 break-words">
        <strong>{item.title}</strong>
        <p className="whitespace-pre-wrap">{item.note === "本章暂无正文" ? tr("本章暂无正文") : item.note
          ? explain(item.note.replace(/^\[C\d+P\d+\] /gm, "")) : tr("待审稿")}</p>
      </div>)}
    </details>
    {finished && !report.findings.length && <p>{tr("未发现有可定位引文支持的问题。")}</p>}
    {!!report.omitted && <p>{tr("另有 {count} 条意见超出批次上限，尚未核验。可缩小范围复查。", { count: report.omitted })}</p>}
    {!!report.unverified && <p>{tr("{count} 条结果缺少可核验的依据或不在检查范围内，已略过。", { count: report.unverified })}</p>}
    <div className="divide-y divide-line">
      {report.findings.map((item, index) => <details key={item.id} {...disclosure(item.id, item.decision === "open")}
        className="py-5 first:pt-1 last:pb-1">
        <summary className="cursor-pointer text-xs text-ink-3">
          <span className="ml-1 mr-3 font-semibold text-ink">{index + 1}. {tr(topicLabels[item.category])}</span>
          {tr(levels[item.severity])} · {tr(statusLabels[item.decision])}
        </summary>
        <p className="mt-3 break-words text-[15px] leading-7 text-ink">{explain(item.reason)}</p>
        {item.suggestion && <p className="mt-3 break-words text-[15px] leading-7 text-ink">
          <span className="mr-2 inline-block rounded bg-accent-soft px-1.5 text-[13px] font-semibold leading-6 text-accent">{tr("修订建议")}</span>{explain(item.suggestion)}
        </p>}
        <details {...disclosure(item.id + "-sources")} className="mt-2">
          <summary className="w-fit cursor-pointer py-1 text-[13px] font-medium text-jade hover:underline">
            {tr("原文依据 · {count}", { count: item.evidence.length })}
          </summary>
          <div className="my-1 space-y-3 py-1">
            {item.evidence.map((source, i) => <SourceLink key={i} compact source={source}
              current={source === activeSource} onNavigate={() => {
                setActiveSource(source)
                close(index + 1)
              }} />)}
          </div>
        </details>
        {finished && <div className="mt-2 flex flex-wrap items-center gap-2">
          <div className="w-32">
            <Select aria-label={tr("处理检查项")} value={item.decision} disabled={busy || disabled}
              className="h-8 text-xs"
              options={decisions.map(value => ({ value, label: tr(statusLabels[value]) }))}
              onChange={event => void update(item.id, event.target.value as Decision)} />
          </div>
          <Button variant="ghost" size="sm" className="text-accent" disabled={disabled} onClick={() => suggest(item)}>{tr("准备修订请求")}</Button>
        </div>}
      </details>)}
    </div>
    </div>
    </Dialog>
}
