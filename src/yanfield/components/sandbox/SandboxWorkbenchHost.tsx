"use client";

import * as React from "react";
import { Columns2, FlaskConical, MessagesSquare, type LucideIcon } from "lucide-react";
import { Button, Sheet, Tabs } from "@/components/ui/kit";
import { useT } from "@/lib/i18n";
import { useYanfieldPanelBounds } from "@/lib/ui/hooks";
import type { SelectionInfo } from "@/lib/editor/types";
import type { Chapter } from "@/lib/types";
import { SandboxPanel } from "./SandboxPanel";
import { StyleArenaPanel } from "./StyleArenaPanel";
import {
  listenSandboxWorkbench,
  takePendingSandboxWorkbench,
  type SandboxTab,
  type SandboxWorkbenchDetail,
} from "./open";

export interface SandboxWorkbenchProps {
  novelId: string;
  currentChapterId: string | null;
  chapters: Chapter[];
  selection: SelectionInfo;
  flush: () => Promise<void>;
}

const SANDBOX_TABS: { value: SandboxTab; label: string; icon: LucideIcon }[] = [
  { value: "sandbox", label: "剧情沙盘", icon: FlaskConical },
  { value: "roundtable", label: "编剧圆桌", icon: MessagesSquare },
  { value: "arena", label: "双文风竞技场", icon: Columns2 },
];

export function SandboxWorkbenchHost({
  novelId,
  currentChapterId,
  chapters,
  selection,
  flush,
}: SandboxWorkbenchProps) {
  const tr = useT();
  const [active, setActive] = React.useState<SandboxWorkbenchDetail | null>(null);
  const bounds = useYanfieldPanelBounds(Boolean(active));
  const wide = (bounds?.width ?? 0) >= 1200;

  React.useEffect(() => {
    setActive(null);
  }, [novelId]);

  React.useEffect(() => {
    const queued = takePendingSandboxWorkbench();
    if (queued?.novelId === novelId) setActive(queued);
    return listenSandboxWorkbench((detail) => {
      if (detail.novelId === novelId) setActive(detail);
    });
  }, [novelId]);

  const close = React.useCallback(() => setActive(null), []);
  const shared = { novelId, currentChapterId, chapters, selection, flush, onHandoff: close };

  return (
    <Sheet
      open={Boolean(active)}
      onClose={close}
      title={tr("剧情创作工作台")}
      width={wide ? 1320 : "100%"}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0 text-[10.5px] leading-5 text-ink-3">{tr("生成与采用都不会自动改写正文；关闭或切换页签会停止流式生成。")}</span>
          <Button variant="secondary" size="sm" onClick={close}>{tr("关闭")}</Button>
        </div>
      }
    >
      {active ? (
        <div className="flex h-full min-h-0 min-w-0 flex-col">
          <Tabs
            className="scroll-thin shrink-0 overflow-x-auto px-2 pt-1"
            value={active.tab}
            onChange={(tab) => setActive((current) => current ? { ...current, tab: tab as SandboxTab } : current)}
            tabs={SANDBOX_TABS.map(({ value, label, icon: Icon }) => ({
              value,
              label: <span className="inline-flex min-w-0 items-center gap-1.5 whitespace-nowrap"><Icon className="size-3.5 shrink-0" aria-hidden />{tr(label)}</span>,
            }))}
          />
          <div className="min-h-0 min-w-0 flex-1">
            {active.tab === "sandbox" ? <SandboxPanel key={`sandbox:${novelId}`} {...shared} initialMode="model" /> : null}
            {active.tab === "roundtable" ? <SandboxPanel key={`roundtable:${novelId}`} {...shared} initialMode="roundtable" /> : null}
            {active.tab === "arena" ? <StyleArenaPanel key={`arena:${novelId}`} {...shared} /> : null}
          </div>
        </div>
      ) : null}
    </Sheet>
  );
}
