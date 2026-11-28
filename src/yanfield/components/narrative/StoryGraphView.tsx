"use client";

import * as React from "react";
import { Archive, Network } from "lucide-react";
import { Badge, Button, Card, EmptyState, Spinner } from "@/components/ui/kit";
import { useApi } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { GraphNode, NovelGraph } from "@/lib/types";
import { RelationGraph } from "@/components/editor/RelationGraph";

function graphThroughChapter(graph: NovelGraph, cutoff: number): NovelGraph {
  const chapterNodes = graph.nodes.filter((node) => node.kind === "chapter");
  const chapterIds = new Set(chapterNodes.filter((node) => (node.orderIndex ?? 0) <= cutoff).map((node) => node.id));
  const linkedForeshadows = new Set<string>();
  const visibleForeshadows = new Set<string>();
  for (const node of graph.nodes) {
    if (node.kind !== "foreshadow") continue;
    const links = graph.edges.filter((edge) => edge.sourceId === node.id && chapterIds.size > 0 && edge.targetId.startsWith("chapter:"));
    if (links.some((edge) => chapterIds.has(edge.targetId))) visibleForeshadows.add(node.id);
    if (graph.edges.some((edge) => edge.sourceId === node.id && edge.targetId.startsWith("chapter:"))) linkedForeshadows.add(node.id);
  }
  const nodes = graph.nodes.filter((node) => {
    if (node.kind === "chapter") return chapterIds.has(node.id);
    if (node.kind === "foreshadow" && linkedForeshadows.has(node.id)) return visibleForeshadows.has(node.id);
    return true;
  });
  const ids = new Set(nodes.map((node) => node.id));
  return {
    ...graph,
    nodes,
    edges: graph.edges.filter((edge) => ids.has(edge.sourceId) && ids.has(edge.targetId)),
    timeline: graph.timeline.filter((entry) => entry.chapterId === null || entry.chapterOrder <= cutoff),
  };
}

export function StoryGraphView({ novelId, currentChapterId, onSelectChapter }: {
  novelId: string;
  currentChapterId: string | null;
  onSelectChapter: (chapterId: string) => Promise<boolean>;
}) {
  const tr = useT();
  const api = useApi<NovelGraph>(`/api/graph?novelId=${encodeURIComponent(novelId)}`);
  const [limit, setLimit] = React.useState<number | null>(null);
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const graph = api.data;
  const chapters = React.useMemo(() => (graph?.nodes ?? [])
    .filter((node): node is GraphNode => node.kind === "chapter")
    .sort((a, b) => (a.orderIndex ?? 0) - (b.orderIndex ?? 0)), [graph]);
  const cutoff = limit === null ? chapters.length : Math.min(Math.max(1, limit), Math.max(1, chapters.length));
  const visible = React.useMemo(() => graph ? graphThroughChapter(graph, cutoff) : null, [graph, cutoff]);
  const currentOrder = chapters.find((chapter) => chapter.entityId === currentChapterId)?.orderIndex ?? chapters.length;
  const selected = visible?.nodes.find((node) => node.id === selectedId);

  if (api.loading && !graph) return <div className="p-4"><Spinner size="sm" /></div>;
  if (!graph || !visible) return <EmptyState title={tr("无法读取关系数据")} description={api.error || tr("请稍后重试。")} />;

  return (
    <div className="space-y-3 p-4">
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-1.5 text-[12px] font-medium text-ink"><Network className="size-3.5 text-ink-3" aria-hidden />{tr("图谱时间滑块")}</h3>
          <Button variant="ghost" size="sm" disabled={cutoff === chapters.length} onClick={() => setLimit(null)}>{tr("显示全书")}</Button>
        </div>
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-ink-2">
            <label htmlFor="narrative-graph-cutoff">{chapters.length ? tr("截至第 {n} / {total} 章", { n: cutoff, total: chapters.length }) : tr("尚无章节")}</label>
            <span className="text-ink-3">{chapters[cutoff - 1]?.label ?? ""}</span>
          </div>
          <input
            id="narrative-graph-cutoff"
            type="range"
            min={1}
            max={Math.max(1, chapters.length)}
            value={cutoff}
            disabled={!chapters.length}
            aria-label={tr("图谱章节进度")}
            onChange={(event) => setLimit(Number(event.target.value))}
            className="w-full accent-accent"
          />
          <div className="flex flex-wrap gap-1.5">
            <Button variant="ghost" size="sm" disabled={!currentChapterId} onClick={() => setLimit(currentOrder)}>{tr("定位当前章")}</Button>
            <Badge>{tr("{count} 个节点", { count: visible.nodes.length })}</Badge>
            <Badge>{tr("{count} 条关系", { count: visible.edges.length })}</Badge>
          </div>
        </div>
      </Card>
      <RelationGraph graph={visible} selectedId={selected?.id ?? null} onSelect={setSelectedId} />
      {selected ? (
        <Card className="flex flex-wrap items-center justify-between gap-2 p-3">
          <div className="min-w-0">
            <p className="text-[12px] font-medium text-ink">{selected.label}</p>
            {selected.subtitle ? <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-5 text-ink-3">{selected.subtitle}</p> : null}
          </div>
          {selected.chapterId ? <Button variant="secondary" size="sm" onClick={() => { void onSelectChapter(selected.chapterId!) }}>{tr("打开章节")}</Button> : null}
        </Card>
      ) : null}
      <Card className="p-4">
        <h3 className="flex items-center gap-1.5 text-[12px] font-medium text-ink"><Archive className="size-3.5 text-ink-3" aria-hidden />{tr("时间线")} · {visible.timeline.length}</h3>
        <ol className="mt-3 max-h-72 space-y-2 overflow-y-auto scroll-thin border-l border-line pl-4">
          {visible.timeline.map((entry) => (
            <li key={entry.id} className="relative">
              <span className="absolute -left-[19px] top-1.5 size-1.5 rounded-full bg-accent" />
              <button type="button" disabled={!entry.chapterId} className="w-full text-left disabled:cursor-default" onClick={() => { if (entry.chapterId) void onSelectChapter(entry.chapterId) }}>
                <span className="block text-[10px] text-ink-3">{entry.chapterTitle}{entry.storyTime ? ` · ${entry.storyTime}` : ""}</span>
                <span className="mt-0.5 block text-[11px] leading-5 text-ink-2">{entry.event}</span>
              </button>
            </li>
          ))}
          {!visible.timeline.length ? <li className="text-[11px] text-ink-3">{tr("这个时间点还没有档案条目。")}</li> : null}
        </ol>
      </Card>
      <p className="text-[10px] leading-5 text-ink-3">{tr("时间滑块只隐藏尚未到的章节与未来伏笔，不会修改作品资料。人物、地点和设定等静态关系保持可见。")}</p>
    </div>
  );
}
