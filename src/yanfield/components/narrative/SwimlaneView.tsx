"use client";

import * as React from "react";
import { GitBranch } from "lucide-react";
import { Badge, Card } from "@/components/ui/kit";
import { useT } from "@/lib/i18n";
import type { NarrativeChapter, NarrativeForeshadow } from "@/lib/types";

export function SwimlaneView({ chapters, foreshadows }: { chapters: NarrativeChapter[]; foreshadows: NarrativeForeshadow[] }) {
  const tr = useT();
  const columns = `156px repeat(${Math.max(1, chapters.length)}, minmax(118px, 1fr))`;
  return (
    <Card className="space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[12px] font-medium text-ink"><GitBranch className="size-3.5 text-ink-3" aria-hidden />{tr("多线叙事泳道")}</h3>
        <Badge tone="jade">{tr("{count} 条伏笔线", { count: foreshadows.length })}</Badge>
      </div>
      <div className="scroll-thin overflow-x-auto">
        <div className="min-w-max text-[10.5px]">
          <div className="grid gap-1 border-b border-line pb-1" style={{ gridTemplateColumns: columns }}>
            <div className="px-2 py-1 text-ink-3">{tr("叙事线")}</div>
            {chapters.map((chapter) => (
              <div key={chapter.id} className="min-w-0 px-2 py-1">
                <p className="truncate font-medium text-ink" title={chapter.title}>{chapter.title}</p>
                <p className="mt-0.5 text-[9px] text-ink-4">{chapter.volumeTitle || tr("未分卷")}</p>
              </div>
            ))}
          </div>
          <div className="grid gap-1 border-b border-line py-1" style={{ gridTemplateColumns: columns }}>
            <div className="px-2 py-1 font-medium text-ink">{tr("主线与节拍")}</div>
            {chapters.map((chapter) => (
              <div key={chapter.id} className="min-h-16 rounded-md bg-surface-2/50 p-2">
                <p className="line-clamp-3 leading-4 text-ink-2">{chapter.goal || tr("暂无章纲目标")}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  {chapter.suspense ? <Badge tone={chapter.suspense === "high" ? "gold" : "default"}>{tr("悬念")} · {tr(chapter.suspense === "high" ? "高" : chapter.suspense === "low" ? "低" : "中")}</Badge> : null}
                  {chapter.twist ? <Badge tone={chapter.twist === "high" ? "gold" : "default"}>{tr("转折")} · {tr(chapter.twist === "high" ? "高" : chapter.twist === "low" ? "低" : "中")}</Badge> : null}
                </div>
              </div>
            ))}
          </div>
          {foreshadows.map((item) => {
            const start = item.plantedOrder ?? Infinity
            const end = item.payoffOrder ?? Infinity
            return (
              <div key={item.id} className="grid gap-1 border-b border-line py-1 last:border-0" style={{ gridTemplateColumns: columns }}>
                <div className="min-w-0 px-2 py-1">
                  <p className="truncate font-medium text-ink" title={item.title}>{item.title}</p>
                  <p className="mt-0.5 line-clamp-2 text-[9px] leading-4 text-ink-3">{item.description}</p>
                </div>
                {chapters.map((chapter) => {
                  const planted = item.plantedChapterId === chapter.id
                  const payoff = item.payoffChapterId === chapter.id
                  const active = chapter.orderIndex >= start && chapter.orderIndex <= end
                  return (
                    <div key={chapter.id} className={`flex min-h-12 items-center justify-center rounded-md p-1 text-center text-[9px] ${active ? "bg-accent/10" : "bg-surface-2/30"}`}>
                      {planted ? <Badge tone="gold">{tr("埋设")}</Badge> : payoff ? <Badge tone="jade">{tr("回收")}</Badge> : active ? <span className="h-1 w-8 rounded-full bg-accent/35" aria-label={tr("推进中")} /> : null}
                    </div>
                  )
                })}
              </div>
            )
          })}
          {!foreshadows.length ? <p className="py-6 text-center text-[11px] text-ink-3">{tr("还没有伏笔线。")}</p> : null}
        </div>
      </div>
    </Card>
  )
}
