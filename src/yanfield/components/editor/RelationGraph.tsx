"use client";

import * as React from "react";
import { useT } from "@/lib/i18n";
import type { GraphNode, NovelGraph } from "@/lib/types";

export const KINDS: GraphNode["kind"][] = ["character", "world", "location", "foreshadow", "chapter"];
const KIND_LABEL: Record<GraphNode["kind"], string> = {
  character: "角色", world: "设定", location: "地点", foreshadow: "伏笔", chapter: "章节",
};
const EDGE_LABEL: Record<string, string> = {
  "character-relation": "人物关系",
  "world-parent": "设定层级",
  "location-parent": "地点层级",
  "foreshadow-planted": "伏笔埋设",
  "foreshadow-payoff": "伏笔回收",
};
const COLUMN_WIDTH = 154;
const ROW_HEIGHT = 58;
const NODE_WIDTH = 132;
const NODE_HEIGHT = 40;

function short(value: string, max = 12): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

export function RelationGraph({ graph, selectedId, onSelect }: { graph: NovelGraph; selectedId: string | null; onSelect: (id: string) => void }) {
  const tr = useT();
  const layout = React.useMemo(() => {
    const positions = new Map<string, { x: number; y: number }>();
    let height = 80;
    KINDS.forEach((kind, column) => {
      const rows = graph.nodes.filter((node) => node.kind === kind);
      height = Math.max(height, rows.length * ROW_HEIGHT + 40);
      rows.forEach((node, row) => positions.set(node.id, { x: 16 + column * COLUMN_WIDTH, y: 16 + row * ROW_HEIGHT }))
    })
    return { positions, width: KINDS.length * COLUMN_WIDTH + 16, height }
  }, [graph.nodes])

  return (
    <div className="scroll-thin max-h-[520px] overflow-auto rounded-md border border-line bg-surface-2/30">
      <svg width={layout.width} height={layout.height} viewBox={`0 0 ${layout.width} ${layout.height}`} className="block" role="img" aria-label={tr("结构化关系图")}>
        {graph.edges.map((edge) => {
          const from = layout.positions.get(edge.sourceId)
          const to = layout.positions.get(edge.targetId)
          if (!from || !to) return null
          const x1 = from.x + NODE_WIDTH
          const y1 = from.y + NODE_HEIGHT / 2
          const x2 = to.x
          const y2 = to.y + NODE_HEIGHT / 2
          const bend = Math.max(30, Math.abs(x2 - x1) * 0.45)
          return <path key={edge.id} d={`M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2} ${y2}`} className="stroke-line" strokeWidth={1.2} fill="none"><title>{edge.label || tr(EDGE_LABEL[edge.kind] ?? edge.kind)}</title></path>
        })}
        {graph.nodes.map((node) => {
          const position = layout.positions.get(node.id)
          if (!position) return null
          const active = selectedId === node.id
          return (
            <g key={node.id} transform={`translate(${position.x} ${position.y})`} role="button" tabIndex={0} aria-label={node.label} onClick={() => onSelect(node.id)} onKeyDown={(event) => { if (event.key === "Enter" || event.key === " ") { event.preventDefault(); onSelect(node.id) } }} className="cursor-pointer">
              <title>{node.label}{node.subtitle ? ` · ${node.subtitle}` : ""}</title>
              <rect width={NODE_WIDTH} height={NODE_HEIGHT} rx={7} className={active ? "fill-accent/15 stroke-accent" : "fill-surface stroke-line hover:fill-surface-2"} strokeWidth={active ? 1.8 : 1} />
              <text x={10} y={17} className={active ? "fill-accent" : "fill-ink"} fontSize={11.5} fontWeight={600}>{short(node.label)}</text>
              <text x={10} y={31} className="fill-ink-3" fontSize={9}>{short(node.subtitle || tr(KIND_LABEL[node.kind]), 18)}</text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}
