"use client";

import * as React from "react";
import { Badge, Card, Spinner } from "@/components/ui/kit";
import { apiGet, useApi } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { AppSettings, ChapterBlueprint, Character, Foreshadow, Location, StoryArchive, WorldSetting } from "@/lib/types";
import { FloatWindow } from "./FloatWindow";

export type ReferenceKind = "outline" | "codex" | "archive" | "golden";
export interface ReferenceWindowDetail {
  id: string;
  kind: ReferenceKind;
  novelId: string;
  targetId?: string | null;
  title: string;
}
const OPEN_REFERENCE_EVENT = "yanfield:open-reference";

export function openReferenceWindow(detail: ReferenceWindowDetail): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent<ReferenceWindowDetail>(OPEN_REFERENCE_EVENT, { detail }));
}

function OutlineReference({ targetId }: { targetId: string }) {
  const tr = useT();
  const api = useApi<ChapterBlueprint>(`/api/chapters/${targetId}/blueprint`);
  if (api.loading) return <Spinner size="sm" />;
  if (!api.data) return <p className="text-[11px] text-ink-3">{api.error || tr("本章暂无章纲")}</p>;
  const data = api.data;
  return (
    <div className="space-y-3 text-[11.5px] leading-6 text-ink-2">
      {data.goal ? <p><span className="text-ink-3">{tr("目标")}：</span>{data.goal}</p> : null}
      {data.conflict ? <p><span className="text-ink-3">{tr("冲突")}：</span>{data.conflict}</p> : null}
      {data.plotPoints?.length ? <div><p className="text-ink-3">{tr("情节点")}</p><ul className="list-disc pl-4">{data.plotPoints.map((item, index) => <li key={index}>{item}</li>)}</ul></div> : null}
      {data.hooks?.length ? <div><p className="text-ink-3">{tr("章末钩子")}</p><ul className="list-disc pl-4">{data.hooks.map((item, index) => <li key={index}>{item}</li>)}</ul></div> : null}
    </div>
  );
}

function CodexReference({ novelId }: { novelId: string }) {
  const tr = useT();
  const [data, setData] = React.useState<{ characters: Character[]; world: WorldSetting[]; locations: Location[]; foreshadows: Foreshadow[] } | null>(null);
  const [error, setError] = React.useState("");
  React.useEffect(() => {
    let alive = true;
    void Promise.all([
      apiGet<{ items: Character[] }>(`/api/characters?novelId=${novelId}`),
      apiGet<{ items: WorldSetting[] }>(`/api/world?novelId=${novelId}`),
      apiGet<{ items: Location[] }>(`/api/locations?novelId=${novelId}`),
      apiGet<{ items: Foreshadow[] }>(`/api/foreshadows?novelId=${novelId}`),
    ]).then(([characters, world, locations, foreshadows]) => {
      if (alive) setData({ characters: characters.items, world: world.items, locations: locations.items, foreshadows: foreshadows.items });
    }).catch((cause) => { if (alive) setError(cause instanceof Error ? cause.message : tr("读取失败")) });
    return () => { alive = false };
  }, [novelId]);
  if (!data) return error ? <p className="text-[11px] text-danger">{error}</p> : <Spinner size="sm" />;
  return (
    <div className="space-y-3">
      {([
        [tr("角色"), data.characters.map((item) => [item.name, item.identity])],
        [tr("地点"), data.locations.map((item) => [item.name, item.summary])],
        [tr("设定"), data.world.map((item) => [item.title, item.summary])],
        [tr("伏笔"), data.foreshadows.map((item) => [item.title, item.description])],
      ] as Array<[string, Array<[string, string]>]>).map(([label, rows]) => (
        <Card key={label} className="p-2.5"><h4 className="text-[11px] font-medium text-ink">{label} · {rows.length}</h4><div className="mt-1 space-y-1">{rows.slice(0, 30).map(([title, summary], index) => <div key={`${title}:${index}`}><p className="text-[11px] text-ink-2">{title}</p>{summary ? <p className="line-clamp-2 text-[10px] leading-4 text-ink-3">{summary}</p> : null}</div>)}</div></Card>
      ))}
    </div>
  );
}

function ArchiveReference({ targetId }: { targetId: string }) {
  const tr = useT();
  const api = useApi<{ items: StoryArchive[] }>(`/api/archives?chapterId=${targetId}`);
  if (api.loading) return <Spinner size="sm" />;
  const archive = api.data?.items[0];
  if (!archive) return <p className="text-[11px] text-ink-3">{api.error || tr("本章暂无档案")}</p>;
  return (
    <div className="space-y-3 text-[11.5px] leading-6 text-ink-2">
      {archive.chapterSummary ? <p>{archive.chapterSummary}</p> : null}
      {archive.timeline?.length ? <div><p className="text-ink-3">{tr("时间线")}</p><ul className="space-y-1">{archive.timeline.map((entry, index) => <li key={index}><span className="text-accent">{entry.storyTime}</span> · {entry.event}</li>)}</ul></div> : null}
      {archive.conflicts?.length ? <div className="rounded-md bg-gold/10 p-2"><p className="text-gold">{tr("待确认冲突")}</p>{archive.conflicts.map((item, index) => <p key={index}>{item.topic}：{item.detail}</p>)}</div> : null}
    </div>
  );
}

function GoldenReference() {
  const tr = useT();
  const api = useApi<AppSettings>("/api/settings");
  if (api.loading) return <Spinner size="sm" />;
  const snippets = api.data?.goldenSnippets ?? [];
  return <div className="space-y-2">{snippets.map((item) => <Card key={item.id} className="p-2.5"><Badge>{tr(item.tag)}</Badge><p className="mt-1 text-[11px] leading-5 text-ink-2">{item.text}</p></Card>)}{!snippets.length ? <p className="text-[11px] text-ink-3">{tr("金句库还是空的。")}</p> : null}</div>;
}

function ReferenceContent({ detail }: { detail: ReferenceWindowDetail }) {
  if (detail.kind === "outline") return detail.targetId ? <OutlineReference targetId={detail.targetId} /> : null;
  if (detail.kind === "codex") return <CodexReference novelId={detail.novelId} />;
  if (detail.kind === "archive") return detail.targetId ? <ArchiveReference targetId={detail.targetId} /> : null;
  return <GoldenReference />;
}

export function ReferenceWindowsHost({ novelId }: { novelId: string }) {
  const tr = useT();
  const [windows, setWindows] = React.useState<Array<ReferenceWindowDetail & { minimized: boolean }>>([]);
  React.useEffect(() => {
    const handler = (event: Event) => {
      const detail = (event as CustomEvent<ReferenceWindowDetail>).detail;
      if (!detail || detail.novelId !== novelId) return;
      setWindows((current) => current.some((item) => item.id === detail.id) ? current.map((item) => item.id === detail.id ? { ...item, minimized: false } : item) : [...current, { ...detail, minimized: false }]);
    };
    window.addEventListener(OPEN_REFERENCE_EVENT, handler);
    return () => window.removeEventListener(OPEN_REFERENCE_EVENT, handler);
  }, [novelId]);
  React.useEffect(() => { setWindows([]) }, [novelId]);

  return windows.map((item, index) => (
    <FloatWindow
      key={item.id}
      open
      title={item.title}
      minimized={item.minimized}
      initialOffset={index}
      onMinimizedChange={(minimized) => setWindows((current) => current.map((entry) => entry.id === item.id ? { ...entry, minimized } : entry))}
      onClose={() => setWindows((current) => current.filter((entry) => entry.id !== item.id))}
    >
      <ReferenceContent detail={item} />
    </FloatWindow>
  ))
}
