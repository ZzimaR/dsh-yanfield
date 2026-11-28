"use client";

import * as React from "react";
import { ArrowRight, GripVertical } from "lucide-react";
import { Badge, Button, Card, Spinner, useToast } from "@/components/ui/kit";
import { ApiError, apiPatch, notifyDataChanged, useApi, useDataChanged } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import { FORESHADOW_STATUS_LABEL, type Foreshadow, type ForeshadowStatus, type NarrativeChapter } from "@/lib/types";

const STATUSES: ForeshadowStatus[] = ["planted", "advanced", "paid", "dropped"];
const STATUS_TONE: Record<ForeshadowStatus, "default" | "jade" | "gold"> = {
  planted: "default",
  advanced: "gold",
  paid: "jade",
  dropped: "default",
};

export function ForeshadowBoard({ novelId, chapters }: { novelId: string; chapters: NarrativeChapter[] }) {
  const tr = useT();
  const { toast } = useToast();
  const api = useApi<{ items: Foreshadow[] }>(`/api/foreshadows?novelId=${encodeURIComponent(novelId)}`);
  const [dragging, setDragging] = React.useState<string | null>(null);
  const [savingId, setSavingId] = React.useState<string | null>(null);
  const savingRef = React.useRef(false);
  const chapterTitle = React.useMemo(() => new Map(chapters.map((chapter) => [chapter.id, chapter.title])), [chapters]);
  useDataChanged(api.refresh, ["foreshadow", "foreshadows", "agent"]);

  const move = async (item: Foreshadow, status: ForeshadowStatus) => {
    if (item.status === status || savingRef.current) return;
    savingRef.current = true;
    setSavingId(item.id);
    try {
      await apiPatch(`/api/foreshadows/${item.id}`, { status, expectedUpdatedAt: item.updatedAt });
      await api.refresh();
      notifyDataChanged("foreshadows");
      toast({ title: tr("伏笔状态已更新"), tone: "success" });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) await api.refresh();
      toast({ title: tr("更新失败"), description: error instanceof Error ? error.message : tr("请刷新后重试"), tone: "error" });
    } finally {
      savingRef.current = false;
      setSavingId(null);
      setDragging(null);
    }
  };

  if (api.loading && !api.data) return <Spinner size="sm" />;
  const items = api.data?.items ?? [];
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[11px] text-ink-3">{tr("拖动卡片或使用状态按钮更新伏笔进展。")}</p>
        <Badge tone="jade">{tr("{count} 条", { count: items.length })}</Badge>
      </div>
      <div className="scroll-thin grid min-w-[720px] grid-cols-4 gap-2 overflow-x-auto pb-2">
        {STATUSES.map((status) => {
          const column = items.filter((item) => item.status === status);
          return (
            <section
              key={status}
              className={`min-h-48 rounded-lg border p-2 transition-colors ${dragging ? "border-accent/40 bg-accent/5" : "border-line bg-surface-2/30"}`}
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const id = event.dataTransfer.getData("text/yanfield-foreshadow") || dragging;
                const item = items.find((entry) => entry.id === id);
                if (item) void move(item, status);
              }}
            >
              <header className="mb-2 flex items-center justify-between gap-1 px-1">
                <h3 className="text-[11px] font-medium text-ink">{tr(FORESHADOW_STATUS_LABEL[status])}</h3>
                <Badge tone={STATUS_TONE[status]}>{column.length}</Badge>
              </header>
              <div className="space-y-2">
                {column.map((item) => (
                  <Card
                    key={item.id}
                    className="cursor-grab p-2.5 active:cursor-grabbing"
                    draggable={!savingId}
                    onDragStart={(event) => {
                      setDragging(item.id);
                      event.dataTransfer.setData("text/yanfield-foreshadow", item.id);
                      event.dataTransfer.effectAllowed = "move";
                    }}
                    onDragEnd={() => setDragging(null)}
                  >
                    <div className="flex items-start gap-1.5">
                      <GripVertical className="mt-0.5 size-3.5 shrink-0 text-ink-4" aria-hidden />
                      <div className="min-w-0 flex-1">
                        <p className="text-[11.5px] font-medium text-ink">{item.title}</p>
                        {item.description ? <p className="mt-1 line-clamp-3 text-[10.5px] leading-5 text-ink-3">{item.description}</p> : null}
                        <div className="mt-1.5 space-y-0.5 text-[9.5px] text-ink-4">
                          {item.plantedChapterId ? <p>{tr("埋设")}：{chapterTitle.get(item.plantedChapterId) ?? tr("未知章节")}</p> : null}
                          {item.payoffChapterId ? <p>{tr("回收")}：{chapterTitle.get(item.payoffChapterId) ?? tr("未知章节")}</p> : null}
                        </div>
                        <div className="mt-2 flex flex-wrap gap-1">
                          {STATUSES.filter((next) => next !== item.status).map((next) => (
                            <Button key={next} variant="ghost" size="sm" className="h-6 px-1.5 text-[9.5px]" disabled={Boolean(savingId)} onClick={() => void move(item, next)}>
                              {tr(FORESHADOW_STATUS_LABEL[next])}
                              <ArrowRight className="size-2.5" aria-hidden />
                            </Button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </Card>
                ))}
                {!column.length ? <p className="py-6 text-center text-[10px] text-ink-4">{tr("暂无伏笔")}</p> : null}
              </div>
            </section>
          )
        })}
      </div>
      {api.error ? <p className="text-[11px] text-danger">{api.error}</p> : null}
    </div>
  )
}
