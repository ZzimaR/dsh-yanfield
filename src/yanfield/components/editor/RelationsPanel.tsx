"use client";

import * as React from "react";
import { Archive, GitBranch, Network, TriangleAlert } from "lucide-react";
import { Badge, Button, Dialog, Spinner } from "@/components/ui/kit";
import { useApi } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { GraphIssue, GraphNode, NovelGraph } from "@/lib/types";
import { KINDS, RelationGraph } from "./RelationGraph";

const KIND_LABEL: Record<GraphNode["kind"], string> = {
  character: "角色", world: "设定", location: "地点", foreshadow: "伏笔", chapter: "章节",
};

export function RelationsPanel({ novelId, currentChapterId, onSelectChapter }: { novelId: string; currentChapterId?: string | null; onSelectChapter?: (id: string) => void }) {
  const tr = useT();
  const api = useApi<NovelGraph>(`/api/graph?novelId=${encodeURIComponent(novelId)}`);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [graphOpen, setGraphOpen] = React.useState(false);
  const [filter, setFilter] = React.useState<GraphNode["kind"] | "all">("all");
  const graph = api.data
  const nodes = graph?.nodes.filter((node) => filter === "all" || node.kind === filter) ?? []
  const selected = graph?.nodes.find((node) => node.id === selectedId)
  const connections = graph?.edges.filter((edge) => edge.sourceId === selectedId || edge.targetId === selectedId) ?? []
  const issueText = (issue: GraphIssue): string => {
    const name = issue.sourceTitle ?? "";
    if (issue.code === "orphan-archive") return tr("档案「{title}」未关联有效章节", { title: name });
    if (issue.code === "duplicate-archive") return tr("章节「{title}」存在多份档案", { title: name });
    if (issue.sourceId?.startsWith("character:")) return tr("角色「{title}」的关系目标已不存在", { title: name });
    if (issue.sourceId?.startsWith("world:")) return tr("设定「{title}」的父设定已不存在", { title: name });
    if (issue.sourceId?.startsWith("location:")) return tr("地点「{title}」的父地点已不存在", { title: name });
    return tr("伏笔「{title}」关联的章节已不存在", { title: name });
  };

  if (!graph) return <div className="p-3 text-[11px] text-ink-3">{api.loading ? <Spinner size="sm" /> : api.error || tr("无法读取关系数据")}</div>

  return (
    <div className="space-y-3 p-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="flex items-center gap-1.5 text-[12px] font-medium text-ink"><Network className="size-3.5 text-ink-3" aria-hidden />{tr("结构化关系")}</h3>
        <Badge tone="jade">{tr("{count} 个节点", { count: graph.nodes.length })}</Badge>
      </div>
      <p className="text-[10.5px] leading-5 text-ink-3">{tr("只展示有明确结构依据的关系；自由文本不会被自动推断成边。")}</p>
      <div className="flex flex-wrap gap-1.5">
        {(["all", "character", "world", "location", "foreshadow", "chapter"] as const).map((kind) => (
          <button key={kind} type="button" onClick={() => setFilter(kind)} className={`rounded-full border px-2 py-0.5 text-[10px] ${filter === kind ? "border-accent/50 bg-accent/10 text-accent" : "border-line text-ink-3 hover:text-ink"}`}>
            {kind === "all" ? tr("全部") : tr(KIND_LABEL[kind])}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" size="sm" icon={<GitBranch className="size-3.5" />} onClick={() => setGraphOpen(true)}>{tr("展开关系图")}</Button>
        <span className="text-[10px] text-ink-3">{tr("{count} 条关系", { count: graph.edges.length })}</span>
      </div>

      <div className="max-h-56 space-y-1 overflow-y-auto scroll-thin">
        {nodes.slice(0, 80).map((node) => (
          <button key={node.id} type="button" onClick={() => setSelectedId(node.id)} className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left ${selectedId === node.id ? "bg-accent/10" : "hover:bg-surface-2"}`}>
            <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink">{node.label}</span>
            <span className="shrink-0 text-[9.5px] text-ink-3">{tr(KIND_LABEL[node.kind])}</span>
            {node.chapterId && currentChapterId === node.chapterId ? <span className="size-1.5 rounded-full bg-accent" aria-label={tr("当前章节")} /> : null}
          </button>
        ))}
      </div>

      {selected ? (
        <div className="rounded-md border border-line bg-surface-2/40 p-2.5">
          <div className="flex items-center justify-between gap-2"><span className="text-[11.5px] font-medium text-ink">{selected.label}</span><Badge>{tr(KIND_LABEL[selected.kind])}</Badge></div>
          {selected.subtitle ? <p className="mt-1 line-clamp-3 text-[10.5px] leading-5 text-ink-3">{selected.subtitle}</p> : null}
          {selected.chapterId && onSelectChapter ? <Button variant="ghost" size="sm" onClick={() => onSelectChapter(selected.chapterId!)}>{tr("打开章节")}</Button> : null}
          {connections.length ? <p className="mt-1 text-[10px] text-ink-3">{tr("关联 {count} 条", { count: connections.length })}</p> : null}
        </div>
      ) : null}

      <details className="rounded-md border border-line bg-surface-2/30 p-2.5">
        <summary className="flex cursor-pointer items-center gap-1.5 text-[11.5px] font-medium text-ink"><Archive className="size-3.5 text-ink-3" aria-hidden />{tr("时间线")} · {graph.timeline.length}</summary>
        <ol className="mt-2 space-y-2 border-l border-line pl-3">
          {graph.timeline.slice(0, 120).map((entry) => (
            <li key={entry.id} className="relative">
              <span className="absolute -left-[15px] top-1 size-1.5 rounded-full bg-accent" />
              <button type="button" className="w-full text-left" onClick={() => { if (entry.chapterId) onSelectChapter?.(entry.chapterId) }}>
                <span className="block text-[10px] text-ink-3">{entry.chapterTitle}{entry.storyTime ? ` · ${entry.storyTime}` : ""}</span>
                <span className="mt-0.5 block text-[11px] leading-5 text-ink-2">{entry.event}</span>
              </button>
            </li>
          ))}
          {!graph.timeline.length ? <li className="text-[10.5px] text-ink-3">{tr("还没有时间线条目。")}</li> : null}
        </ol>
      </details>

      {graph.issues.length ? (
        <details className="rounded-md border border-gold/30 bg-gold/5 p-2.5">
          <summary className="flex cursor-pointer items-center gap-1.5 text-[11px] text-gold"><TriangleAlert className="size-3.5" aria-hidden />{tr("数据提示")} · {graph.issues.length}</summary>
          <ul className="mt-2 space-y-1 text-[10px] leading-5 text-ink-3">{graph.issues.slice(0, 30).map((issue, index) => <li key={`${issue.code}:${index}`}>{issueText(issue)}</li>)}</ul>
        </details>
      ) : null}

      <Dialog open={graphOpen} onClose={() => setGraphOpen(false)} title={tr("关系图")} width={940} footer={<Button variant="primary" size="sm" onClick={() => setGraphOpen(false)}>{tr("关闭")}</Button>}>
        <div className="space-y-3">
          <div className="flex flex-wrap gap-2 text-[10px] text-ink-3">{KINDS.map((kind) => <span key={kind} className="rounded-full border border-line px-2 py-0.5">{tr(KIND_LABEL[kind])}</span>)}</div>
          <RelationGraph graph={graph} selectedId={selectedId} onSelect={setSelectedId} />
          {selected ? <p className="text-[11px] text-ink-2">{selected.label}{selected.subtitle ? ` · ${selected.subtitle}` : ""}</p> : null}
        </div>
      </Dialog>
    </div>
  )
}
