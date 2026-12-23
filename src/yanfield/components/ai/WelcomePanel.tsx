"use client";

import { localizedAgentName } from "@/lib/ai/agent-display";
import Link from "next/link";
import { ArrowRight, CircleAlert } from "lucide-react";
import type { AgentDef } from "@/lib/types";
import { cn } from "@/lib/ui/cn";
import { useT } from "@/lib/i18n";
import { openSettingsDialog } from "@/components/settings/open";
import { AGENT_TINT_CLASS, agentInitial } from "./utils";
import type { ModelTargetInfo } from "./model-info";

const START = [
  { label: "构思故事", prompt: "先问我故事的主角、目标与阻碍，再给我三个开篇方向，暂不写正文。" },
  { label: "拟定总纲", prompt: "根据已有简介和设定拟定总纲，信息不足时先向我提问。" },
  { label: "起草首章", prompt: "先检查目录、章纲和已有设定，起草第一章，不覆盖已有正文。" },
]
const EXAMPLES = [
  { label: "接着写", prompt: "先读当前章，沿用叙述声音在末尾续写，保留原文。" },
  { label: "检查伏笔", prompt: "对照已读章节和伏笔卡，列出尚未回收的伏笔，附原文依据，暂不改稿。" },
  { label: "检查节奏", prompt: "阅读当前章，指出节奏问题并引用原句，不改正文。" },
  { label: "校对错别字", prompt: "只校对当前章的错别字，保留其他内容。" },
  { label: "起草章纲", prompt: "为下一章写一个章纲" },
];

export interface WelcomePanelProps {
  hasText: boolean
  chapters: number
  agent: AgentDef;
  model: ModelTargetInfo | null;
  /** 把示例指令填入输入框。 */
  onPickSkill: (prompt: string, label: string) => void;
  disabled?: boolean;
  className?: string;
}

export function WelcomePanel({
  agent,
  chapters,
  hasText,
  model,
  onPickSkill,
  disabled = false,
  className,
}: WelcomePanelProps) {
  const tr = useT();
  const tint = AGENT_TINT_CLASS[agent.tint];
  const isDemo = model?.providerKind === "demo";
  const notReady = model === null || !model.ready;

  return (
    <div className={cn("fade-in flex flex-col gap-3.5 px-1 py-3", className)}>
      {/* 演示 / 未配置提示 */}
      {isDemo ? (
        <div className="rounded-md border border-gold/25 bg-gold-soft/60 px-3 py-2 text-[11px] leading-relaxed text-ink-2 dark:bg-gold-soft/30">
          <p className="flex items-center gap-1 font-medium text-ink">
            <CircleAlert className="size-3.5 shrink-0 text-gold" />
            {tr("离线演示模式（无需 Key）")}
          </p>
          <p className="mt-0.5 text-ink-3">
            {tr("当前不会调用外部服务。多步任务需要真实模型，请在设置 → 模型服务中配置。")}
          </p>
          <Link
            href="/settings"
            onClick={(event) => {
              event.preventDefault();
              openSettingsDialog("providers");
            }}
            className="mt-1 inline-flex items-center gap-0.5 font-medium text-accent underline-offset-2 hover:underline"
          >
            {tr("去设置模型与 API Key")}
            <ArrowRight className="size-3" />
          </Link>
        </div>
      ) : notReady ? (
        <div className="rounded-md border border-gold/25 bg-gold-soft/60 px-3 py-2 text-[11px] leading-relaxed text-ink-2 dark:bg-gold-soft/30">
          <p className="flex items-center gap-1 font-medium text-ink">
            <CircleAlert className="size-3.5 shrink-0 text-gold" />
            {tr("还没有可用的模型，发送会失败")}
          </p>
          <Link
            href="/settings"
            onClick={(event) => {
              event.preventDefault();
              openSettingsDialog("providers");
            }}
            className="mt-0.5 inline-flex items-center gap-0.5 font-medium text-accent underline-offset-2 hover:underline"
          >
            {tr("去设置添加 Provider")}
            <ArrowRight className="size-3" />
          </Link>
        </div>
      ) : null}

      {/* 智能体问候 */}
      <div className="flex flex-col items-center text-center">
        <span
          className={cn(
            "flex size-11 items-center justify-center rounded-lg font-serif text-[20px]",
            tint.avatar,
          )}
          aria-hidden
        >
          {agentInitial(agent)}
        </span>
        <h3 className="mt-2.5 font-serif text-[17px] text-ink">{localizedAgentName(agent)}</h3>
        <p className="mt-2 max-w-[340px] whitespace-pre-wrap text-[12px] leading-relaxed text-ink-3">
          {tr(agent.greeting)}
        </p>
      </div>

      {/* 示例问题 */}
      <div role="group" aria-label={tr("示例提问")} className="flex flex-wrap items-center justify-center gap-1.5">
        {(hasText ? EXAMPLES : chapters ? [
          { label: "起草本章", prompt: "根据本章章纲与已有前情起草当前章，保留已有文字。" },
          ...EXAMPLES.slice(-1), START[1],
        ] : START).map(({ label, prompt }) => (
          <button
            key={label}
            type="button"
            disabled={disabled}
            title={tr(prompt)}
            onClick={() => onPickSkill(tr(prompt), label)}
            className="rounded-full bg-surface-2 px-2.5 py-1 text-[11px] text-ink-2 transition-colors hover:bg-accent-soft hover:text-accent focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-60"
          >
            {tr(label)}
          </button>
        ))}
      </div>
    </div>
  );
}

export default WelcomePanel;
