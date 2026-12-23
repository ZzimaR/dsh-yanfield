"use client";
import * as React from "react";
import { ChevronDown, Check, CircleAlert, Loader2 } from "lucide-react";
import type { AgentRun, AgentStep } from "@/lib/ai/agent/types";
import { formatAgentReply } from "@/lib/ai/agent/reply";
import { Markdown } from "@/components/ui/kit";
import { useT } from "@/lib/i18n";
import { countWords } from "@/lib/ui/cn";

/** Narrative stays in order; only the active tool's status changes in place. */
/**
 * 同一次任务里 propose 可能为同一个候选重试多次（模型返回被自动修复时尤其常见），
 * 这些步骤文案与目标完全一样，堆在面板里会让人以为生成了好几份候选，这里按文案+目标去重。
 */
function stepKey(step: AgentStep): string {
  const targets = (step.targets ?? []).map((target) => `${target.kind}:${target.changeId ?? target.id}`).join(",");
  return `${step.tool ?? ""}|${step.label}|${targets}|${step.status}`;
}

export function AgentProgress({run,compact=false,renderTargets}:{run:AgentRun;compact?:boolean;renderTargets:(step:AgentStep)=>React.ReactNode}) {
  const tr=useT();
  const progress=run.status==="aborted"?[]:run.progress??[];
  const visibleSteps: {step: AgentStep; index: number; repeated: boolean}[] = [];
  let previousKey = "";
  run.steps.forEach((step, index) => {
    const key = stepKey(step);
    visibleSteps.push({ step, index, repeated:key===previousKey });
    previousKey = key;
  });
  if (!progress.length && (compact || !run.steps.length)) return null;
  return <div className="space-y-2 px-1 py-2" aria-label={tr("任务进展")}>
    {visibleSteps.map(({ step, index, repeated })=><React.Fragment key={step.id}>
      {progress.filter(p=>p.stepIndex===index && (!compact || p.text.trim()!==run.summary.trim())).map(p=><Markdown key={p.id} text={formatAgentReply(p.text, run)} className="break-words text-[12px] leading-[1.75] text-ink-3"/>)}
      {!compact && !repeated ? <div className="border-l-2 border-accent/20 pl-3 text-[11px] text-ink-3">
        <div className="flex items-center gap-1.5">
          {step.status==="running"?<Loader2 className="size-3 shrink-0 animate-spin text-accent"/>:(step.status==="error"||step.status==="partial")?<CircleAlert className="size-3 shrink-0 text-danger"/>:<Check className="size-3 shrink-0 text-jade"/>}
          <span>{tr(step.label)}</span>
          {step.status==="running"&&(step.tool==="edit_prose"||step.tool==="write_chapter")&&run.preview?<span className="ml-auto tabular-nums">{tr("已生成 {count} 字",{count:countWords(run.preview)})}</span>:null}
        </div>
        {step.status === "error" && step.detail && !step.detailValues &&
          <p className="mt-1 break-words text-danger">{formatAgentReply(tr(step.detail), run)}</p>}
        {renderTargets(step)}
        {step.status!=="complete"&&(step.tool==="edit_prose"||step.tool==="write_chapter")&&run.preview?<div className="mt-2 max-h-56 overflow-y-auto whitespace-pre-wrap break-words font-serif text-[13px] leading-loose text-ink-2" aria-label={run.status==="running"?tr("正文实时预览"):tr("未完成草稿")}>{run.preview}</div>:null}
      </div>:null}
    </React.Fragment>)}
  </div>;
}

export function LiveProgress({ run, children }: { run: AgentRun; children: React.ReactNode }) {
  const tr = useT()
  const [open, setOpen] = React.useState(false)
  const active = run.steps.findLast(step => step.status === "running")
  const done = run.steps.filter(step => step.status === "complete").length
  const errors = run.steps.filter(step => step.status === "error" || step.status === "partial").length
  const writing = active && (active.tool === "edit_prose" || active.tool === "write_chapter")
  const label = active ? tr(active.label) : run.answering ? tr("正在整理回复") : tr("正在处理任务")
  const toggle = open ? tr("收起执行详情") : tr("查看执行详情")
  return <div className="my-1 rounded-lg border border-line bg-surface-2/60 text-xs">
    <button type="button" aria-expanded={open} aria-label={toggle} title={toggle}
      className="flex w-full items-center gap-2 rounded-lg px-3 py-2.5 text-left text-ink-2 hover:bg-surface-2 focus-visible:outline-accent"
      onClick={() => setOpen(value => !value)}>
      <Loader2 aria-hidden className="size-3.5 shrink-0 text-accent motion-safe:animate-spin" />
      <span role="status" className="min-w-0 flex-1 break-words">{label}</span>
      {errors > 0 && <span title={tr("有 {count} 步需要核对", { count: errors })}>
        <CircleAlert className="size-3.5 text-gold" aria-label={tr("有 {count} 步需要核对", { count: errors })} />
      </span>}
      <span className="text-right text-[11px] tabular-nums text-ink-3">
        {writing && run.preview ? tr("已生成 {count} 字", { count: countWords(run.preview) })
          : done ? tr("已完成 {count} 步", { count: done }) : tr("执行记录")}
      </span>
      <ChevronDown aria-hidden className={open ? "size-3.5 shrink-0 rotate-180" : "size-3.5 shrink-0"} />
    </button>
    {open && <div className="border-t border-line px-2 py-1">{children}</div>}
  </div>
}
