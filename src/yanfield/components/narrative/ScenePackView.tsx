"use client";

import * as React from "react";
import { Bot, Copy, PackageOpen } from "lucide-react";
import { Badge, Button, Card, useToast } from "@/components/ui/kit";
import { copyText } from "@/lib/ui/clipboard";
import { useT } from "@/lib/i18n";
import type { ScenePack, ScenePackEntry } from "@/lib/types";

const KIND_LABEL: Record<ScenePackEntry["kind"], string> = {
  character: "角色",
  location: "地点",
  world: "设定",
  foreshadow: "伏笔",
  archive: "档案",
};

export function ScenePackView({ pack, onSendToAi }: { pack: ScenePack; onSendToAi?: (text: string) => void }) {
  const tr = useT();
  const { toast } = useToast();
  const groups = React.useMemo(() => (["character", "location", "world", "foreshadow", "archive"] as const).map((kind) => ({
    kind,
    items: pack.entries.filter((entry) => entry.kind === kind),
  })).filter((group) => group.items.length), [pack.entries]);
  const text = React.useMemo(() => {
    const lines = [tr("场景资料包 · {title}", { title: pack.chapterTitle })];
    if (pack.goal) lines.push(`${tr("本章目标")}：${pack.goal}`);
    if (pack.conflict) lines.push(`${tr("核心冲突")}：${pack.conflict}`);
    if (pack.emotionalArc) lines.push(`${tr("情绪曲线")}：${pack.emotionalArc}`);
    if (pack.scenes.length) {
      lines.push("", tr("场景安排"));
      pack.scenes.forEach((scene, index) => {
        const details = [scene.summary, scene.purpose, scene.emotion].filter(Boolean).join("；");
        lines.push(`${index + 1}. ${scene.title}${details ? `｜${details}` : ""}`);
        if (scene.characters.length) lines.push(`${tr("人物")}：${scene.characters.join("、")}`);
        if (scene.location) lines.push(`${tr("地点")}：${scene.location}`);
      });
    }
    for (const group of groups) {
      lines.push("", `【${tr(KIND_LABEL[group.kind])}】`);
      for (const item of group.items) lines.push(`${item.title}${item.summary ? `：${item.summary}` : ""}`);
    }
    if (pack.unresolved.length) lines.push("", `${tr("未匹配资料")}：${pack.unresolved.join("、")}`);
    return lines.join("\n").slice(0, 12000);
  }, [pack, tr, groups]);

  return (
    <div className="space-y-3">
      <Card className="p-4">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink"><PackageOpen className="size-3.5 text-ink-3" aria-hidden />{tr("场景资料包")} · {pack.chapterTitle}</h3>
            {pack.goal ? <p className="mt-1 text-[11.5px] leading-6 text-ink-2"><span className="text-ink-3">{tr("本章目标")}：</span>{pack.goal}</p> : null}
            {pack.conflict ? <p className="mt-1 text-[11.5px] leading-6 text-ink-2"><span className="text-ink-3">{tr("核心冲突")}：</span>{pack.conflict}</p> : null}
            {pack.emotionalArc ? <p className="mt-1 text-[11.5px] leading-6 text-ink-2"><span className="text-ink-3">{tr("情绪曲线")}：</span>{pack.emotionalArc}</p> : null}
          </div>
          <div className="flex shrink-0 flex-wrap gap-1.5">
            <Button variant="ghost" size="sm" icon={<Copy className="size-3.5" />} onClick={() => {
              void copyText(text).then(() => toast({ title: tr("场景包已复制"), tone: "success" })).catch(() => {
                toast({ title: tr("复制失败"), description: tr("请手动选中内容复制。"), tone: "error" });
              });
            }}>{tr("复制")}</Button>
            {onSendToAi ? <Button variant="primary" size="sm" icon={<Bot className="size-3.5" />} onClick={() => onSendToAi(text)}>{tr("带到 AI")}</Button> : null}
          </div>
        </div>
      </Card>
      {pack.scenes.length ? (
        <Card className="p-4">
          <h4 className="text-[11.5px] font-medium text-ink">{tr("场景安排")} · {pack.scenes.length}</h4>
          <div className="mt-2 grid gap-2 md:grid-cols-2">
            {pack.scenes.map((scene, index) => (
              <div key={scene.id || `${scene.title}:${index}`} className="rounded-md bg-surface-2/50 p-2.5">
                <p className="text-[11px] font-medium text-ink-2">{index + 1}. {scene.title}</p>
                {scene.summary ? <p className="mt-1 line-clamp-3 text-[10px] leading-5 text-ink-3">{scene.summary}</p> : null}
                <div className="mt-1 flex flex-wrap gap-1 text-[9.5px] text-ink-4">
                  {scene.characters.length ? <span>{tr("人物")}：{scene.characters.join("、")}</span> : null}
                  {scene.location ? <span>{tr("地点")}：{scene.location}</span> : null}
                  {scene.emotion ? <span>{scene.emotion}</span> : null}
                </div>
              </div>
            ))}
          </div>
        </Card>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {groups.map((group) => (
          <Card key={group.kind} className="p-3">
            <h4 className="flex items-center justify-between gap-2 text-[11.5px] font-medium text-ink"><span>{tr(KIND_LABEL[group.kind])}</span><Badge>{group.items.length}</Badge></h4>
            <div className="mt-2 space-y-2">
              {group.items.map((item) => (
                <div key={`${item.kind}:${item.id}`} className="rounded-md bg-surface-2/50 p-2">
                  <p className="text-[11px] font-medium text-ink-2">{item.title}</p>
                  {item.summary ? <p className="mt-0.5 line-clamp-4 text-[10px] leading-5 text-ink-3">{item.summary}</p> : null}
                </div>
              ))}
            </div>
          </Card>
        ))}
      </div>
      {pack.unresolved.length ? <p className="rounded-md border border-gold/30 bg-gold/5 p-2.5 text-[10.5px] leading-5 text-ink-3">{tr("未匹配资料")}：{pack.unresolved.join("、")}</p> : null}
      {!pack.entries.length && !pack.scenes.length ? <p className="py-6 text-center text-[11px] text-ink-3">{tr("当前章节没有可打包的资料。")}</p> : null}
    </div>
  );
}
