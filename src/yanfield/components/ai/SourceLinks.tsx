"use client"

import { useEditorBridge } from "@/lib/editor/bridge"
import type { Passage } from "@/lib/editor/passage"
import type { AgentRun } from "@/lib/ai/agent/types"
import { useT } from "@/lib/i18n"

export function SourceLink({ source, onNavigate, compact, current }: { source: Passage; current?: boolean; compact?: boolean; onNavigate?: () => void }) {
  const bridge = useEditorBridge()
  const tr = useT()
  const number = (bridge?.chapterIds?.indexOf(source.chapterId) ?? -1) + 1
  const navigate = () => { onNavigate?.(); void bridge?.openPassage?.(source) }
  if (compact) return <button type="button" aria-current={current || undefined} disabled={!bridge?.openPassage} onClick={navigate}
    className="group block w-full border-l-2 border-jade/50 pl-3 text-left text-[13px] leading-6 text-ink-2 hover:border-jade hover:text-ink aria-[current=true]:border-jade aria-[current=true]:bg-jade-soft/50 aria-[current=true]:text-ink">
    <span className="mr-3 inline-block max-w-full break-words text-xs font-semibold text-jade underline-offset-4 group-hover:underline">{source.title || number || tr("章节")} ↗</span>
    <span className="break-words">{source.quote}</span>
  </button>
  return <button type="button" disabled={!bridge?.openPassage} onClick={navigate}
      className="my-1 block w-full rounded-md border-l-2 border-jade bg-surface-2 px-3 py-2 text-left text-xs leading-5 text-ink-2 hover:text-jade">
    <span className="block truncate font-medium text-jade">{number || tr("章节")} · {source.title} ↗</span>
    <span className="break-words">{source.before}<strong className="text-ink">{source.quote}</strong>{source.after}</span>
  </button>
}

export function SourceLinks({ run }: { run: AgentRun }) {
  const tr = useT()
  if (!run.reading?.length && !run.citations?.length && !run.unverifiedQuotes) return null
  return <div className="my-2 text-xs text-ink-3">
    {run.unverifiedQuotes && <p role="status" className="text-gold">{tr("部分引文未能逐字核对，请以正文为准。")}</p>}
    {!!run.citations?.length && <>
      <p>{tr("原文片段 · 点击回到正文核对")}</p>
      {run.citations.map((source, i) => <SourceLink key={i} source={source} />)}
    </>}
    {!!run.reading?.length && <details>
      <summary className="cursor-pointer py-1">{tr("正文读取范围 · {count} 章", { count: run.reading.length })}</summary>
      {run.reading.map(item => <p className="break-words" key={item.chapterId}>{item.title} · {item.complete ? tr("已读全文") :
        tr("部分读取 · 字符 {range}", { range: item.ranges.map(([a,b]) => (a + 1) + "–" + b).join(", ") })}</p>)}
    </details>}
  </div>
}
