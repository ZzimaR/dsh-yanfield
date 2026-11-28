"use client";

import * as React from "react";
import { Button, EmptyState, Sheet, Spinner } from "@/components/ui/kit";
import { useApi, useDataChanged } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { NarrativeOverview, ScenePack } from "@/lib/types";
import { handToAssistant } from "@/lib/editor/hand-off";
import { ForeshadowBoard } from "./ForeshadowBoard";
import { PacingChart } from "./PacingChart";
import { ScenePackView } from "./ScenePackView";
import { StoryGraphView } from "./StoryGraphView";
import { SwimlaneView } from "./SwimlaneView";
import { listenNarrativeView, type NarrativeView, type NarrativeViewDetail } from "./open";

export function NarrativeWorkbenchHost({ novelId, currentChapterId, onSelectChapter }: {
  novelId: string;
  currentChapterId: string | null;
  onSelectChapter: (chapterId: string) => Promise<boolean>;
}) {
  const tr = useT();
  const [active, setActive] = React.useState<NarrativeViewDetail | null>(null);
  React.useEffect(() => listenNarrativeView((detail) => {
    if (detail.novelId === novelId) setActive({ ...detail, chapterId: detail.chapterId ?? currentChapterId });
  }), [novelId, currentChapterId]);
  React.useEffect(() => { setActive(null) }, [novelId]);
  const overviewApi = useApi<NarrativeOverview>(`/api/narrative?novelId=${encodeURIComponent(novelId)}`);
  useDataChanged(overviewApi.refresh, ["foreshadow", "foreshadows", "chapter", "chapters", "blueprint", "archives", "agent"]);
  const sceneChapterId = active?.view === "scene" ? active.chapterId ?? null : null;
  const sceneApi = useApi<ScenePack>(sceneChapterId ? `/api/narrative/scene-pack?novelId=${encodeURIComponent(novelId)}&chapterId=${encodeURIComponent(sceneChapterId)}` : null);
  useDataChanged(sceneApi.refresh, ["chapter", "chapters", "blueprint", "character", "characters", "world", "location", "locations", "foreshadow", "foreshadows", "archives"]);
  const overview = overviewApi.data;
  const scene = sceneApi.data;
  const title: Record<NarrativeView, string> = {
    board: tr("伏笔看板"),
    swimlane: tr("多线叙事泳道"),
    pacing: tr("节奏心电图"),
    scene: tr("场景资料包"),
    graph: tr("关系图与时间线"),
  };
  const close = React.useCallback(() => setActive(null), []);
  const openChapter = React.useCallback(async (chapterId: string) => {
    close();
    return onSelectChapter(chapterId);
  }, [close, onSelectChapter]);

  return (
    <Sheet
      open={Boolean(active)}
      onClose={close}
      title={active ? title[active.view] : tr("叙事工作台")}
      width={1080}
      footer={active ? <div className="flex justify-end"><Button variant="secondary" size="sm" onClick={close}>{tr("关闭")}</Button></div> : null}
    >
      {active ? (
        <div className="min-h-full">
          {active.view === "board" ? <div className="p-4">{overviewApi.loading && !overview ? <Spinner size="sm" /> : overview ? <ForeshadowBoard novelId={novelId} chapters={overview.chapters} /> : <EmptyState title={tr("无法读取伏笔数据")} description={overviewApi.error || tr("请稍后重试。")} />}</div> : null}
          {active.view === "swimlane" || active.view === "pacing" ? <div className="p-4">{overviewApi.loading && !overview ? <Spinner size="sm" /> : overview ? (active.view === "swimlane" ? <SwimlaneView chapters={overview.chapters} foreshadows={overview.foreshadows} /> : <PacingChart chapters={overview.chapters} />) : <EmptyState title={tr("无法读取叙事数据")} description={overviewApi.error || tr("请稍后重试。")} />}</div> : null}
          {active.view === "graph" ? <StoryGraphView novelId={novelId} currentChapterId={currentChapterId} onSelectChapter={openChapter} /> : null}
          {active.view === "scene" ? (
            sceneChapterId
              ? sceneApi.loading && !scene
                ? <div className="p-4"><Spinner size="sm" /></div>
                : scene
                  ? <div className="p-4"><ScenePackView pack={scene} onSendToAi={(text) => {
                    handToAssistant({
                      reference: { type: "chapter", id: scene.chapterId, label: scene.chapterTitle },
                      taskId: "scene-pack",
                      taskLabel: tr("场景资料包"),
                      prompt: tr("请结合场景资料包给出写作建议；先展示方案，不要自动改稿。"),
                      scenePackText: text,
                    });
                    close();
                  }} /></div>
                  : <EmptyState title={tr("无法读取场景资料")} description={sceneApi.error || tr("请稍后重试。")} />
              : <EmptyState title={tr("请先选择章节")} description={tr("场景资料包需要一章作为打包范围。")} />
          ) : null}
        </div>
      ) : null}
    </Sheet>
  );
}
