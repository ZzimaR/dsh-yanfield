"use client";

import * as React from "react";
import { Check, Settings2 } from "lucide-react";
import { localizedAgentName } from "@/lib/ai/agent-display";
import { DiffReview } from "@/components/diff/DiffReview";
import { Button, Sheet } from "@/components/ui/kit";
import type { EditorBridge } from "@/lib/editor/bridge";
import { useT } from "@/lib/i18n";
import type { AgentDef, AgentId, ChatSession, ContextConfig } from "@/lib/types";
import { cn } from "@/lib/ui/cn";
import { ActionReview } from "./ActionReview";
import { ChatHistorySheet } from "./ChatHistorySheet";
import { CompareView } from "./CompareView";
import { ContextDrawer } from "./ContextDrawer";
import type { DiffState } from "./request-context";
import type { ContextPreview, MentionRef, PendingAction } from "./types";
import { ACTION_LABEL, AGENT_TINT_CLASS, agentInitial } from "./utils";

interface AiPanelOverlaysProps {
  novelId: string;
  chapterId?: string | null;
  bridge: EditorBridge | null;
  agents: AgentDef[];
  activeAgentId: AgentId;
  activeSessionId: string | null;
  busySessionId: string | null | undefined;
  maxTabsReached: boolean;
  onSelectAgent: (agentId: AgentId) => void;
  agentSheetOpen: boolean;
  onCloseAgentSheet: () => void;
  onOpenAgentSettings: () => void;
  historyOpen: boolean;
  onCloseHistory: () => void;
  onOpenSession: (session: ChatSession) => void;
  onCreateSession: (session: ChatSession | null) => void;
  onDeletedSession: (sessionId: string) => void;
  contextOpen: boolean;
  onCloseContext: () => void;
  previewData: ContextPreview | null;
  previewLoading: boolean;
  previewError: string | null;
  onRefreshPreview: () => void;
  contextConfig: ContextConfig;
  onContextConfigChange: React.Dispatch<React.SetStateAction<ContextConfig>>;
  budget: number;
  modelContextWindow?: number | null;
  modelMaxOutputTokens?: number | null;
  onBudgetChange: (next: number) => void;
  pendingAction: PendingAction | null;
  onClosePendingAction: () => void;
  onApplyPendingAction: () => void;
  diffState: DiffState | null;
  onCloseDiff: () => void;
  onApplyDiff: (html: string, acceptedIds: string[]) => void;
  compareOpen: boolean;
  onCloseCompare: () => void;
  mentions: MentionRef[];
  draft: string;
  onCompareStreamingChange: (streaming: boolean) => void;
  compareAbortRef: React.MutableRefObject<AbortController | null>;
}

/**
 * AI 面板附属浮层集合：智能体选择器、历史会话抽屉、上下文详情、ActionReview、DiffReview 与多模型对比。
 */
export function AiPanelOverlays({
  novelId,
  chapterId,
  bridge,
  agents,
  activeAgentId,
  activeSessionId,
  busySessionId,
  maxTabsReached,
  onSelectAgent,
  agentSheetOpen,
  onCloseAgentSheet,
  onOpenAgentSettings,
  historyOpen,
  onCloseHistory,
  onOpenSession,
  onCreateSession,
  onDeletedSession,
  contextOpen,
  onCloseContext,
  previewData,
  previewLoading,
  previewError,
  onRefreshPreview,
  contextConfig,
  onContextConfigChange,
  budget,
  modelContextWindow,
  modelMaxOutputTokens,
  onBudgetChange,
  pendingAction,
  onClosePendingAction,
  onApplyPendingAction,
  diffState,
  onCloseDiff,
  onApplyDiff,
  compareOpen,
  onCloseCompare,
  mentions,
  draft,
  onCompareStreamingChange,
  compareAbortRef,
}: AiPanelOverlaysProps) {
  const tr = useT();

  return (
    <>
      <Sheet open={agentSheetOpen} onClose={onCloseAgentSheet} title={tr("选择智能体")} width={380}>
        <div className="flex flex-col gap-1 px-3 py-3">
          {agents.map((agent) => {
            const active = agent.id === activeAgentId;
            const tint = AGENT_TINT_CLASS[agent.tint];
            return (
              <button
                key={agent.id}
                type="button"
                onClick={() => {
                  onSelectAgent(agent.id);
                  onCloseAgentSheet();
                }}
                className={cn(
                  "flex items-start gap-2 rounded-md border px-2.5 py-2 text-left transition-colors duration-150",
                  active ? "border-accent/30 bg-accent-soft" : "border-line bg-surface hover:bg-surface-2",
                )}
              >
                <span
                  className={cn("flex size-8 shrink-0 items-center justify-center rounded-md font-serif text-[15px]", tint.avatar)}
                  aria-hidden
                >
                  {agentInitial(agent)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5">
                    <span className="truncate text-[13px] text-ink">{localizedAgentName(agent)}</span>
                    {agent.id === "custom" ? (
                      <span className="shrink-0 rounded-full border border-line px-1 text-[9.5px] text-ink-4">
                        {tr("可配置")}
                      </span>
                    ) : null}
                    {active ? <Check className="ml-auto size-3.5 shrink-0 text-accent" /> : null}
                  </span>
                  <span className="mt-0.5 block truncate text-[11px] text-ink-4">{tr(agent.role)}</span>
                  <span className="mt-0.5 line-clamp-2 block text-[10.5px] leading-snug text-ink-4">
                    {tr(agent.description)}
                  </span>
                </span>
              </button>
            );
          })}
          <div className="mt-1 border-t border-line pt-2">
            <Button
              variant="ghost"
              size="sm"
              icon={<Settings2 className="size-3.5" />}
              onClick={onOpenAgentSettings}
              className="w-full justify-start"
            >
              {tr("编辑人设")}
            </Button>
            <p className="mt-0.5 px-1 text-[10.5px] leading-snug text-ink-4">
              {tr("智能体的名字、职责、人设与额外要求都在「设置 · 智能体」里配置。")}
            </p>
          </div>
        </div>
      </Sheet>

      <ChatHistorySheet
        open={historyOpen}
        onClose={onCloseHistory}
        novelId={novelId}
        activeSessionId={activeSessionId}
        busySessionId={busySessionId}
        defaultAgentId={activeAgentId}
        maxTabsReached={maxTabsReached}
        onOpenSession={onOpenSession}
        onCreateSession={onCreateSession}
        onDeleted={onDeletedSession}
      />

      <ContextDrawer
        open={contextOpen}
        onClose={onCloseContext}
        data={previewData}
        loading={previewLoading}
        error={previewError}
        onRefresh={onRefreshPreview}
        config={contextConfig}
        onConfigChange={onContextConfigChange}
        budget={budget}
        modelContextWindow={modelContextWindow}
        modelMaxOutputTokens={modelMaxOutputTokens}
        onBudgetChange={onBudgetChange}
      />

      <ActionReview
        pending={pendingAction}
        onClose={onClosePendingAction}
        onApply={onApplyPendingAction}
        canApply={Boolean(bridge)}
        applyDisabledHint={tr("当前页面没有编辑器桥，无法写入正文；可先复制内容手动粘贴。")}
      />

      <DiffReview
        open={diffState !== null}
        beforeHtml={diffState?.beforeHtml ?? ""}
        afterHtml={diffState?.afterHtml ?? ""}
        title={
          diffState
            ? tr("{label} · 逐块审阅", { label: tr(ACTION_LABEL[diffState.action.type] ?? diffState.action.label) })
            : undefined
        }
        description={tr("AI 修改了整章正文。请逐块确认要写入的内容，未勾选的块会保留当前正文。")}
        canApply={Boolean(bridge?.setHtml)}
        applyDisabledHint={tr("当前编辑器未暴露整章替换能力（bridge.setHtml），请改用插入/替换选区或手动复制。")}
        onClose={onCloseDiff}
        onApply={onApplyDiff}
      />

      <CompareView
        open={compareOpen}
        onClose={onCloseCompare}
        novelId={novelId}
        chapterId={chapterId ?? null}
        selection={bridge?.getSelectionText().trim() || undefined}
        mentions={mentions}
        context={contextConfig}
        initialPrompt={draft}
        onStreamingChange={onCompareStreamingChange}
        abortRef={compareAbortRef}
      />
    </>
  );
}
