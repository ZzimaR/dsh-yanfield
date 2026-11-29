"use client";

import * as React from "react";
import { Activity, Columns3, FlaskConical, GitBranch, Globe, Network, PackageOpen, ShieldCheck } from "lucide-react";
import { Badge, Button, Card, Spinner } from "@/components/ui/kit";
import { useApi, useDataChanged } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { NarrativeIssue, NarrativeOverview } from "@/lib/types";
import { RelationsPanel } from "@/components/editor/RelationsPanel";
import { openNarrativeView, type NarrativeView } from "./open";
import { openUniverseWorkbench } from "@/components/universe/open";
import { openReviewWorkbench } from "@/components/review/open";
import { openSandboxWorkbench } from "@/components/sandbox/open";

export function NarrativeWorkbenchPanel({ novelId, currentChapterId, onSelectChapter }: {
  novelId: string;
  currentChapterId: string | null;
  onSelectChapter: (chapterId: string) => Promise<boolean>;
}) {
  const tr = useT();
  const api = useApi<NarrativeOverview>(`/api/narrative?novelId=${encodeURIComponent(novelId)}`);
  useDataChanged(api.refresh, ["foreshadow", "foreshadows", "chapter", "chapters", "blueprint", "archives", "agent"]);
  const overview = api.data;
  const current = overview?.chapters.find((chapter) => chapter.id === currentChapterId);
  const issueText = (issue: NarrativeIssue): string => {
    switch (issue.code) {
      case "missing-planted-chapter": return tr("伏笔「{title}」的埋设章节已不存在", { title: issue.title });
      case "missing-payoff-chapter": return tr("伏笔「{title}」的回收章节已不存在", { title: issue.title });
      case "payoff-before-planted": return tr("伏笔「{title}」的回收早于埋设", { title: issue.title });
      case "paid-without-payoff": return tr("伏笔「{title}」已回收但未指定回收章节", { title: issue.title });
      case "advanced-without-planted": return tr("伏笔「{title}」正在推进但未指定埋设章节", { title: issue.title });
      case "orphan-archive": return tr("档案「{title}」未关联有效章节", { title: issue.title });
      case "duplicate-archive": return tr("章节「{title}」存在多份档案", { title: issue.title });
    }
  };
  const entries: Array<{ view: NarrativeView; label: string; description: string; icon: React.ReactNode; disabled?: boolean }> = [
    { view: "board", label: tr("伏笔看板"), description: tr("按状态拖动伏笔卡片"), icon: <Columns3 className="size-4" /> },
    { view: "swimlane", label: tr("多线泳道"), description: tr("对照章节节拍与伏笔推进"), icon: <GitBranch className="size-4" /> },
    { view: "pacing", label: tr("节奏心电图"), description: tr("扫读字数、强度与冲突"), icon: <Activity className="size-4" /> },
    { view: "scene", label: tr("场景资料包"), description: tr("汇总当前章人物、地点与资料"), icon: <PackageOpen className="size-4" />, disabled: !currentChapterId },
    { view: "graph", label: tr("图谱时间滑块"), description: tr("按章节进度回看关系与时间线"), icon: <Network className="size-4" /> },
  ];

  return (
    <div className="space-y-3 p-3">
      <Card className="p-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[12px] font-medium text-ink">{tr("叙事工作台")}</h3>
          {overview ? <Badge tone="jade">{tr("{count} 章", { count: overview.chapters.length })}</Badge> : null}
        </div>
        <p className="mt-1 text-[10.5px] leading-5 text-ink-3">{current ? `${tr("当前章节")}：${current.title}` : tr("选择章节后可打包场景资料。")}</p>
        <div className="mt-2 flex flex-wrap gap-1.5 text-[10px] text-ink-3">
          <span>{tr("{count} 条伏笔", { count: overview?.foreshadows.length ?? 0 })}</span>
          <span>·</span>
          <span>{tr("{count} 处档案冲突", { count: overview?.chapters.reduce((sum, chapter) => sum + chapter.conflictCount, 0) ?? 0 })}</span>
        </div>
      </Card>
      {api.loading && !overview ? <Spinner size="sm" /> : null}
      {api.error ? <p className="text-[11px] text-danger">{api.error}</p> : null}
      {overview?.issues.length ? (
        <details className="rounded-md border border-gold/30 bg-gold/5 p-2.5">
          <summary className="cursor-pointer text-[11px] font-medium text-gold">{tr("叙事数据提示")} · {overview.issues.length}</summary>
          <ul className="mt-2 space-y-1 text-[10px] leading-5 text-ink-3">{overview.issues.slice(0, 12).map((issue, index) => <li key={`${issue.code}:${issue.foreshadowId ?? issue.chapterId ?? index}`}>{issueText(issue)}</li>)}</ul>
        </details>
      ) : null}
      <div className="space-y-1.5">
        {entries.map((entry) => (
          <Button
            key={entry.view}
            variant="secondary"
            fullWidth
            className="h-auto min-h-12 justify-start gap-2 px-2.5 py-2 text-left"
            icon={entry.icon}
            disabled={entry.disabled}
            onClick={() => openNarrativeView({ novelId, view: entry.view, chapterId: currentChapterId })}
          >
            <span className="min-w-0">
              <span className="block text-[11.5px] text-ink">{entry.label}</span>
              <span className="mt-0.5 block text-[9.5px] font-normal leading-4 text-ink-3">{entry.description}</span>
            </span>
          </Button>
        ))}
      </div>
      <Button
        variant="secondary"
        fullWidth
        className="h-auto min-h-12 justify-start gap-2 px-2.5 py-2 text-left"
        icon={<ShieldCheck className="size-4" />}
        onClick={() => openReviewWorkbench({ novelId, tab: "audit" })}
      >
        <span className="min-w-0">
          <span className="block text-[11.5px] text-ink">{tr("审阅与试读")}</span>
          <span className="mt-0.5 block text-[9.5px] font-normal leading-4 text-ink-3">{tr("吃书体检、本地存证与试读批注")}</span>
        </span>
      </Button>
      <Button
        variant="secondary"
        fullWidth
        className="h-auto min-h-12 justify-start gap-2 px-2.5 py-2 text-left"
        icon={<FlaskConical className="size-4" />}
        onClick={() => openSandboxWorkbench({ novelId, tab: "sandbox" })}
      >
        <span className="min-w-0">
          <span className="block text-[11.5px] text-ink">{tr("剧情沙盘")}</span>
          <span className="mt-0.5 block text-[9.5px] font-normal leading-4 text-ink-3">{tr("推演分支、编剧圆桌与双文风竞技场")}</span>
        </span>
      </Button>
      <Button
        variant="secondary"
        fullWidth
        className="h-auto min-h-12 justify-start gap-2 px-2.5 py-2 text-left"
        icon={<Globe className="size-4" />}
        onClick={() => openUniverseWorkbench({ novelId, view: "universes" })}
      >
        <span className="min-w-0">
          <span className="block text-[11.5px] text-ink">{tr("宇宙与资产")}</span>
          <span className="mt-0.5 block text-[9.5px] font-normal leading-4 text-ink-3">{tr("共享宇宙、地图、道具与情绪板")}</span>
        </span>
      </Button>
      <div className="border-t border-line pt-1">
        <RelationsPanel novelId={novelId} currentChapterId={currentChapterId} onSelectChapter={(id) => { void onSelectChapter(id) }} />
      </div>
    </div>
  );
}
