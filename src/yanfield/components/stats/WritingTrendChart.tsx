"use client";

import * as React from "react";
import { useT } from "@/lib/i18n";
import { cn } from "@/lib/ui/cn";

export interface WritingTrendPoint {
  key: string;
  label: string;
  value: number;
}

export function WritingTrendChart({ points, className, label }: { points: WritingTrendPoint[]; className?: string; label?: string }) {
  const tr = useT();
  const titleId = React.useId();
  const width = 640;
  const height = 190;
  const padding = { top: 18, right: 12, bottom: 30, left: 38 };
  const innerWidth = width - padding.left - padding.right;
  const innerHeight = height - padding.top - padding.bottom;
  const maxValue = Math.max(1, ...points.map((point) => point.value));
  const average = points.length ? points.reduce((sum, point) => sum + point.value, 0) / points.length : 0;
  const slot = innerWidth / Math.max(1, points.length);
  const barWidth = Math.max(5, Math.min(30, slot * 0.58));
  const averageY = padding.top + innerHeight - (average / maxValue) * innerHeight;
  const labelEvery = Math.max(1, Math.ceil(points.length / 8));

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      className={cn("h-auto w-full overflow-visible text-ink-2", className)}
      role="img"
      aria-labelledby={titleId}
    >
      <title id={titleId}>{label ?? tr("写作字数趋势")}</title>
      <desc>{tr("共 {count} 天，合计 {words} 字", { count: points.length, words: points.reduce((sum, point) => sum + point.value, 0) })}</desc>
      {[0, 0.5, 1].map((ratio) => {
        const y = padding.top + innerHeight - ratio * innerHeight;
        return (
          <g key={ratio}>
            <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} className="stroke-line" strokeWidth="1" />
            <text x={padding.left - 7} y={y + 3} textAnchor="end" className="fill-ink-4 text-[9px]">{Math.round(maxValue * ratio)}</text>
          </g>
        );
      })}
      {average > 0 ? (
        <g>
          <line x1={padding.left} x2={width - padding.right} y1={averageY} y2={averageY} className="stroke-gold" strokeWidth="1" strokeDasharray="4 4" opacity="0.75" />
          <text x={width - padding.right} y={averageY - 5} textAnchor="end" className="fill-gold text-[9px]">{tr("日均 {words}", { words: Math.round(average) })}</text>
        </g>
      ) : null}
      {points.map((point, index) => {
        const x = padding.left + slot * index + (slot - barWidth) / 2;
        const barHeight = point.value > 0 ? Math.max(2, (point.value / maxValue) * innerHeight) : 1;
        const y = padding.top + innerHeight - barHeight;
        return (
          <g key={point.key}>
            <rect x={x} y={y} width={barWidth} height={barHeight} rx="2" className={point.value > 0 ? "fill-accent" : "fill-line"} />
            <title>{`${point.label}: ${point.value} ${tr("字")}`}</title>
            {index % labelEvery === 0 || index === points.length - 1 ? (
              <text x={x + barWidth / 2} y={height - 10} textAnchor="middle" className="fill-ink-4 text-[9px]">{point.label}</text>
            ) : null}
          </g>
        );
      })}
    </svg>
  );
}
