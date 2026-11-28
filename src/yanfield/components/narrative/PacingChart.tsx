"use client";

import * as React from "react";
import { Activity } from "lucide-react";
import { Card } from "@/components/ui/kit";
import { useT } from "@/lib/i18n";
import type { NarrativeChapter } from "@/lib/types";

export function PacingChart({ chapters }: { chapters: NarrativeChapter[] }) {
  const tr = useT();
  if (!chapters.length) return <Card className="p-4 text-[11px] text-ink-3">{tr("还没有章节数据。")}</Card>;
  const width = Math.max(620, chapters.length * 46 + 48);
  const height = 230;
  const left = 36;
  const top = 22;
  const chartHeight = 150;
  const step = (width - left - 20) / chapters.length;
  const maxWords = Math.max(1000, ...chapters.map((chapter) => chapter.wordCount));
  const maxIntensity = Math.max(8, ...chapters.map((chapter) => chapter.intensity ?? 0));
  const segments: string[][] = []
  let segment: string[] = []
  chapters.forEach((chapter, index) => {
    if (chapter.intensity === null) {
      if (segment.length) segments.push(segment)
      segment = []
      return
    }
    const x = left + step * index + step / 2
    const y = top + chartHeight * (1 - chapter.intensity / maxIntensity)
    segment.push(`${x},${y}`)
  })
  if (segment.length) segments.push(segment)

  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[12px] font-medium text-ink"><Activity className="size-3.5 text-ink-3" aria-hidden />{tr("节奏心电图")}</h3>
        <div className="flex flex-wrap items-center gap-2 text-[9.5px] text-ink-3">
          <span className="flex items-center gap-1"><span className="h-2 w-3 rounded-sm bg-accent/40" />{tr("字数")}</span>
          <span className="flex items-center gap-1"><span className="h-0.5 w-3 bg-jade" />{tr("剧情强度")}</span>
          <span className="flex items-center gap-1"><span className="size-1.5 rounded-full bg-gold" />{tr("档案冲突")}</span>
        </div>
      </div>
      <div className="scroll-thin overflow-x-auto">
        <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={tr("章节字数与剧情强度曲线")}>
          {[0, 0.5, 1].map((ratio) => (
            <line key={ratio} x1={left} x2={width - 20} y1={top + chartHeight * ratio} y2={top + chartHeight * ratio} className="stroke-line" strokeDasharray="3 4" />
          ))}
          {chapters.map((chapter, index) => {
            const barHeight = chapter.wordCount / maxWords * chartHeight
            const x = left + step * index + step * 0.22
            const y = top + chartHeight - barHeight
            const label = chapter.title.length > 7 ? `${chapter.title.slice(0, 7)}…` : chapter.title
            return (
              <g key={chapter.id}>
                <title>{`${chapter.title} · ${tr("字数")} ${chapter.wordCount} · ${chapter.intensity === null ? tr("暂无强度估算") : tr("强度 {value}", { value: chapter.intensity })}`}</title>
                <rect x={x} y={y} width={step * 0.56} height={barHeight} rx={2} className="fill-accent/35" />
                <text x={left + step * index + step / 2} y={height - 12} textAnchor="middle" className="fill-ink-3" fontSize={9}>{label}</text>
                {chapter.conflictCount > 0 && chapter.intensity !== null ? <circle cx={left + step * index + step / 2} cy={top + chartHeight * (1 - chapter.intensity / maxIntensity) - 7} r={3} className="fill-gold" /> : null}
              </g>
            )
          })}
          {segments.map((points, index) => <polyline key={index} points={points.join(" ")} className="stroke-jade" strokeWidth={2} fill="none" />)}
          {chapters.map((chapter, index) => chapter.intensity === null ? null : (
            <circle key={`point:${chapter.id}`} cx={left + step * index + step / 2} cy={top + chartHeight * (1 - chapter.intensity / maxIntensity)} r={2.5} className="fill-jade" />
          ))}
        </svg>
      </div>
      <p className="text-[10px] leading-5 text-ink-3">{tr("强度由悬念、转折、字数与档案冲突综合估算；缺少已填写章纲时不画强度点，只用于发现节奏问题，不代表写作质量。")}</p>
    </Card>
  )
}
