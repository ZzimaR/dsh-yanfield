"use client"

import { useState } from "react"
import { Button, Select, useToast } from "@/components/ui/kit"
import { broadcastRun } from "@/lib/ai/agent/client"
import { decisions, topicLabels, type Decision, type Finding } from "@/lib/ai/agent/audit-types"
import type { AgentRun } from "@/lib/ai/agent/types"
import { apiPatch } from "@/lib/client/api"
import { handToAssistant } from "@/lib/editor/hand-off"
import { useT } from "@/lib/i18n"
import { SourceLink } from "./SourceLinks"

const statusLabels = { open: "待判断", intentional: "有意安排", ignored: "已忽略", resolved: "已解决" }
const levels = { conflict: "疑似明确冲突", possible: "需要确认", advice: "写作建议" }

export function AuditReport({ run, disabled }: { run: AgentRun; disabled: boolean }) {
  const tr = useT()
  const { toast } = useToast()
  const [busy, setBusy] = useState(false)
  const report = run.audit
  if (!report) return null
  const finished = run.review?.finished
  const update = async (findingId: string, decision: Decision) => {
    setBusy(true)
    try {
      broadcastRun(await apiPatch<AgentRun>("/api/ai/agent/" + run.id, {
        op: "finding", findingId, decision, novelId: run.novelId, expectedUpdatedAt: run.updatedAt,
      }))
    } catch (err) {
      toast({ title: err instanceof Error ? err.message : tr("操作失败"), tone: "error" })
    } finally { setBusy(false) }
  }
  const suggest = (item: Finding) => {
    const source = item.evidence.at(-1)!
    const prompt = tr("请核对以下审稿意见，仅为《{title}》生成修订候选，保留无关文字。", { title: source.title })
    handToAssistant({ revision: source, reference: { type: "chapter", id: source.chapterId, label: source.title },
      taskId: "audit-fix", taskLabel: tr("根据检查结果修订"),
      prompt: [prompt, item.reason, item.suggestion, ...item.evidence.map(e => e.title + " · “" + e.quote + "”")].join("\n") })
  }
  return <section className="my-3 space-y-2 text-xs leading-5 text-ink-2">
    <strong>{tr("已交叉核对 {done}/{total} 章", { done: report.through, total: run.review?.chapters.length ?? 0 })}</strong>
    {finished && !report.findings.length && <p>{tr("未发现有可定位引文支持的问题。")}</p>}
    {!!report.omitted && <p>{tr("另有 {count} 条意见超出批次上限，尚未核验。可缩小范围复查。", { count: report.omitted })}</p>}
    {!!report.unverified && <p>{tr("{count} 条结果缺少可核验的依据或不在检查范围内，已略过。", { count: report.unverified })}</p>}
    {report.findings.map(item => <details key={item.id} open={item.decision === "open"} className="rounded-lg border border-line p-2">
      <summary className="cursor-pointer font-medium">{tr(topicLabels[item.category])} · {tr(levels[item.severity])} · {tr(statusLabels[item.decision])}</summary>
      <p className="my-2 break-words">{item.reason}</p>
      {item.evidence.map((source, i) => <SourceLink key={i} source={source} />)}
      <p className="my-2 break-words">{item.suggestion}</p>
      {finished && <div className="flex flex-wrap items-center gap-2">
        <Select aria-label={tr("处理检查项")} value={item.decision} disabled={busy || disabled}
          options={decisions.map(value => ({ value, label: tr(statusLabels[value]) }))}
          onChange={event => void update(item.id, event.target.value as Decision)} />
        <Button variant="secondary" size="sm" disabled={disabled} onClick={() => suggest(item)}>{tr("准备修订请求")}</Button>
      </div>}
    </details>)}
  </section>
}
