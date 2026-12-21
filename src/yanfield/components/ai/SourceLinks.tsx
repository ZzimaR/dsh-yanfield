"use client"

import { useEditorBridge } from "@/lib/editor/bridge"
import type { Passage } from "@/lib/editor/passage"
import type { AgentRun } from "@/lib/ai/agent/types"
import { useT } from "@/lib/i18n"

export function SourceLink({ source }: { source: Passage }) {
  const bridge = useEditorBridge()
  const tr = useT()
  const number = (bridge?.chapterIds?.indexOf(source.chapterId) ?? -1) + 1
  return <button type="button" disabled={!bridge?.openPassage} onClick={() => void bridge?.openPassage?.(source)}
      className="my-1 block w-full rounded-md border-l-2 border-jade bg-surface-2 px-3 py-2 text-left text-xs leading-5 text-ink-2 hover:text-jade">
    <span className="block truncate font-medium text-jade">{number || tr("章节")} · {source.title} ↗</span>
    <span className="break-words">{source.before}<strong className="text-ink">{source.quote}</strong>{source.after}</span>
  </button>
}

export function SourceLinks({ run }: { run: AgentRun }) {
  const tr = useT()
  if (!run.reading?.length && !run.citations?.length) return null
  return <div className="my-2 text-xs text-ink-3">
    {!!run.citations?.length && <>
      <p>{tr("已核对引文，分析与建议仍需判断")}</p>
      {run.citations.map((source, i) => <SourceLink key={i} source={source} />)}
    </>}
    {!!run.reading?.length && <details>
      <summary className="cursor-pointer py-1">{tr("正文读取范围 · {count} 章", { count: run.reading.length })}</summary>
      {run.reading.map(item => <p className="break-words" key={item.chapterId}>{item.title} · {item.complete ? tr("已读全文") :
        tr("部分读取 · 字符 {range}", { range: item.ranges.map(([a,b]) => (a + 1) + "–" + b).join(", ") })}</p>)}
    </details>}
  </div>
}
