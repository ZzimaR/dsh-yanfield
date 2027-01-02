"use client"

import * as React from "react"
import { Search } from "lucide-react"
import { stripChapterNumber } from "@/components/outline/form-kit"
import { Button, Input } from "@/components/ui/kit"
import { traceChapters, traceKinds, type TraceKind } from "@/lib/archive-trace"
import { useEditorBridge } from "@/lib/editor/bridge"
import { useT } from "@/lib/i18n"
import type { Chapter, StoryArchive } from "@/lib/types"

const PAGE = 30

export function ArchiveTrace({ chapters, archives, onArchive, onNavigate }: {
  chapters: Chapter[]
  archives: ReadonlyMap<string, StoryArchive>
  onArchive: (chapterId: string) => void
  onNavigate: () => void
}) {
  const tr = useT()
  const bridge = useEditorBridge()
  const [search, setSearch] = React.useState("")
  const [kind, setKind] = React.useState<TraceKind>("all")
  const [limit, setLimit] = React.useState(PAGE)
  const query = React.useDeferredValue(search)
  const { items, more } = React.useMemo(
    () => traceChapters(chapters, archives, kind, query, limit),
    [chapters, archives, kind, query, limit],
  )
  const prompt = tr("搜索人物、物件或事件")
  return (
    <div className="px-4 pb-4 text-[13px] leading-5 text-ink-2">
      <div className="sticky top-0 z-10 space-y-2 border-b border-line bg-surface py-3">
        <Input type="search" aria-label={prompt} placeholder={prompt} value={search}
          prefix={<Search className="size-4" aria-hidden />}
          onChange={e => { setSearch(e.target.value); setLimit(PAGE) }} />
        <div className="flex flex-wrap gap-1">
          {(Object.keys(traceKinds) as TraceKind[]).map(value => (
            <Button key={value} size="sm" variant={kind === value ? "primary" : "ghost"}
              aria-pressed={kind === value} onClick={() => { setKind(value); setLimit(PAGE) }}>
              {tr(traceKinds[value])}
            </Button>
          ))}
        </div>
        <p className="text-[11.5px] leading-4 text-ink-3">
          {tr("按章节顺序列出已关联的档案。正文线索也包含未建档章节，仅表示关键词出现。")}
        </p>
      </div>
      {!items.length && (
        <p className="py-6 text-center text-ink-3" role="status">
          {kind === "prose" && !query.trim() ? tr("输入关键词查找正文线索。") : tr("没有匹配记录。可更换关键词或补齐档案。")}
        </p>
      )}
      <ol className="divide-y divide-line" aria-busy={query !== search}>
        {items.map((entry, index) => {
          const { chapter, source } = entry
          return (
            <li key={chapter.id + "-" + index} className="space-y-1.5 py-3 [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[12px]">
                <span className="font-medium text-ink">
                  {tr("第 {n} 章 · {title}", { n: chapter.orderIndex + 1, title: stripChapterNumber(chapter.title) })}
                </span>
                <span className="text-accent">{tr(traceKinds[entry.kind])}</span>
                {entry.kind !== "prose" && (
                  <>
                    <span className="text-ink-3">{entry.archive.generatedBy === "ai" ? tr("AI 推断，待核实") : tr("手动维护")}</span>
                    {entry.archive.status === "stale" && <span className="text-danger">{tr("档案已过期")}</span>}
                    {entry.archive.status === "pending" && <span className="text-gold">{tr("待确认")}</span>}
                    {entry.archive.conflicts.length > 0 && <span className="text-danger">{tr("有冲突")}</span>}
                  </>
                )}
              </div>
              {entry.kind !== "prose" && (
                <>
                  <p><strong className="font-medium text-ink">{entry.name}</strong> {entry.change}</p>
                  {entry.state && <p>
                    <span className="mr-2 text-ink-3">{entry.kind === "character" ? tr("章末状态") : tr("持有人或结余")}</span>
                    {entry.state}
                  </p>}
                  {entry.note && entry.note !== source?.quote && <p>{entry.note}</p>}
                  <p className="text-[11.5px] text-ink-3">
                    {entry.evidence === "verbatim" ? tr("原句匹配") : entry.evidence === "mention" ? tr("仅匹配到关键词") : tr("未匹配到原文")}
                  </p>
                </>
              )}
              {source && (
                <blockquote className="border-l-2 border-line bg-surface-2 px-2.5 py-1.5 text-[12px]">
                  {source.before}<mark className="bg-accent-soft text-ink">{source.quote}</mark>{source.after}
                </blockquote>
              )}
              <div className="flex flex-wrap gap-1">
                {source && bridge?.openPassage && (
                  <Button size="sm" variant="secondary" onClick={() => {
                    onNavigate()
                    void bridge.openPassage?.(source)
                  }}>{tr("定位原文")}</Button>
                )}
                {entry.kind !== "prose" && (
                  <Button size="sm" variant="ghost" onClick={() => onArchive(chapter.id)}>{tr("查看档案")}</Button>
                )}
              </div>
            </li>
          )
        })}
      </ol>
      {more && <Button size="sm" variant="secondary" onClick={() => setLimit(limit + PAGE)}>{tr("加载更多")}</Button>}
    </div>
  )
}
