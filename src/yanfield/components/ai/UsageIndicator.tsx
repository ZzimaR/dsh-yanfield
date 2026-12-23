"use client";
import * as React from "react";
import { createPortal } from "react-dom"
import { followMenu } from "@/lib/ui/anchor-position"
import { yanfieldPanelBounds, yanfieldPortal } from "@/lib/ui/portal"
import { Coins, Database, Gauge } from "lucide-react";
import { estimateAiCost, formatCny, type TokenPrice } from "@/lib/ai/cost";
import { inputBreakdown } from "@/lib/ai/cache-usage";
import type { AiUsage } from "@/lib/types";
import { useT } from "@/lib/i18n";
import { formatTokens } from "./utils";
import { isInsideComposedPath } from "@/lib/ui/composed";

export function UsageIndicator({promptTokens,completionTokens,price,calls,latencyMs,iconOnly=false,label="本次",reportedCost,estimatedCostCny,estimatedTokens,cachedInputTokens,cacheReportedInputTokens}:{promptTokens:number;completionTokens:number;price:TokenPrice;calls?:number;latencyMs?:number;iconOnly?:boolean;label?:string;reportedCost?:AiUsage["reportedCost"];estimatedCostCny?:number|null;estimatedTokens?:boolean;cachedInputTokens?:number;cacheReportedInputTokens?:number}) {
  const tr = useT();
  const [open,setOpen]=React.useState(false);
  const ref=React.useRef<HTMLDivElement>(null);
  const button = React.useRef<HTMLButtonElement>(null)
  const popup = React.useRef<HTMLDivElement>(null)
  React.useLayoutEffect(() => {
    const anchor = button.current
    const menu = popup.current
    if (!open || !anchor || !menu) return
    return followMenu(anchor, menu, () => {
      const rect = anchor.getBoundingClientRect()
      const bounds = yanfieldPanelBounds()
      const top = (bounds?.top ?? 0) + 8
      const bottom = bounds ? bounds.top + bounds.height - 8 : window.innerHeight - 8
      const left = (bounds?.left ?? 0) + 8
      const width = Math.min(288, (bounds?.width ?? window.innerWidth) - 16)
      const above = Math.max(0, rect.top - 8 - top)
      const below = Math.max(0, bottom - rect.bottom - 8)
      const opensAbove = above >= menu.scrollHeight + 2 || above >= below
      Object.assign(menu.style, {
        width: width + "px",
        maxHeight: (opensAbove ? above : below) + "px",
        left: Math.max(left, Math.min(rect.left, left + (bounds?.width ?? window.innerWidth) - 16 - width)) + "px",
        top: opensAbove ? "auto" : rect.bottom + 8 + "px",
        bottom: opensAbove ? window.innerHeight - rect.top + 8 + "px" : "auto",
      })
    }, () => setOpen(false))
  }, [open])
  React.useEffect(()=>{
    if(!open)return;
    const outside=(e:PointerEvent)=>{if(!isInsideComposedPath(e,[ref.current,popup.current]))setOpen(false);};
    const escape=(e:KeyboardEvent)=>{if(e.key==="Escape")setOpen(false);};
    document.addEventListener("pointerdown",outside);document.addEventListener("keydown",escape);
    return()=>{document.removeEventListener("pointerdown",outside);document.removeEventListener("keydown",escape);};
  },[open]);
  const total=promptTokens+completionTokens,cost=estimatedCostCny===undefined?estimateAiCost(promptTokens,completionTokens,price,{cachedInputTokens,cacheReportedInputTokens}):estimatedCostCny;
  const cache=inputBreakdown(promptTokens,{cachedInputTokens,cacheReportedInputTokens});
  const actual=reportedCost?.complete?reportedCost:undefined;
  const reportedLabel=(value:NonNullable<AiUsage["reportedCost"]>)=>`${value.currency==="USD"?"US$":"¥"}${value.amount.toLocaleString("en-US",{maximumFractionDigits:8})}`;
  const costText=actual?.source==="deepseek-pricing"?tr("公示价 {cost}",{cost:reportedLabel(actual)}):actual?tr("接口 {cost}",{cost:reportedLabel(actual)}):cost===null?tr("费用未知"):tr("预估 {cost}",{cost:formatCny(cost)});
  return <div ref={ref} className="relative min-w-0">
    <button ref={button} type="button" aria-label={tr("查看{label}用量与费用",{label:tr(label)})} aria-expanded={open} onClick={()=>setOpen(!open)} className="flex h-6 items-center gap-1.5 whitespace-nowrap rounded px-1 text-[10px] tabular-nums text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink">
      <Database className="size-3" strokeWidth={1.5}/>{iconOnly?null:<>{label==="今日"?<span className="text-ink-4">{tr("今日")}</span>:null}<span>{formatTokens(total)} tok</span><span className="mx-1 text-line-strong">·</span><Coins className="size-3" strokeWidth={1.5}/><span>{costText}</span></>}
    </button>
    {open ? createPortal(<div ref={popup} className="fixed z-50 w-72 overflow-y-auto rounded-lg border border-line bg-surface p-4 text-[12px] text-ink-2 shadow-float" role="dialog" aria-label={tr("{label}用量明细",{label:tr(label)})}>
      <p className="mb-3 font-medium text-ink">{tr("{label}用量",{label:tr(label)})}</p>
      <dl className="space-y-2 tabular-nums">{[[tr("输入总量"),`${promptTokens.toLocaleString()} tokens`],...(cacheReportedInputTokens!==undefined?[[cache.unknown>0?tr("已报告部分命中率"):tr("缓存命中率"),cache.reported>0?`${(100*cache.cached/cache.reported).toFixed(1)}%`:"—"],[tr("缓存命中"),`${cache.cached.toLocaleString()} tokens`],[tr("缓存未命中"),`${cache.uncached.toLocaleString()} tokens`]]:[]),...(cache.unknown>0?[[tr("缓存未报告"),`${cache.unknown.toLocaleString()} tokens`]]:[]),[tr("输出"),`${completionTokens.toLocaleString()} tokens`],...(calls!==undefined?[[tr("调用"),tr("{calls} 次",{count:calls,calls})]]:[]),...(latencyMs?[[tr("耗时"),tr("{seconds} 秒",{seconds:(latencyMs/1000).toFixed(1)})]]:[]),[actual?.source==="deepseek-pricing"?tr("按 DeepSeek 公示价计算"):actual?tr("接口费用"):tr("预估费用"),actual?reportedLabel(actual):cost===null?(cache.cached>0&&price.cachedInputPerMillion==null?tr("未设置缓存单价"):tr("未设置单价")):formatCny(cost)],...(reportedCost&&!actual?[[tr("部分可核算费用"),reportedLabel(reportedCost)]]:[])].map(([key,value])=><div key={key} className="flex justify-between gap-3"><dt className="text-ink-3">{key}</dt><dd>{value}</dd></div>)}</dl>
      <p className="mt-3 border-t border-line pt-2 text-[10px] leading-relaxed text-ink-4">{label==="今日"?tr("今日合计按 token 与配置单价预估，每次调用的接口费用见消息用量。"):actual?.source==="deepseek-pricing"?tr("按接口返回的用量和每次请求的模型、时段单价计算，实际扣款以账单为准。"):actual?tr("费用由服务商接口返回，保留原币种。"):reportedCost?tr("部分调用未返回费用，不能视为本轮完整账单。预估按设置中的单价计算。"):tr("接口未提供可识别费用，预估按设置中的单价计算。")}{cache.unknown>0?tr(" 未报告缓存的输入按普通单价估算，不能作为实付金额。"):""}{cache.cached>0&&price.cachedInputPerMillion==null?tr(" 缓存命中单价尚未配置。"):""}{estimatedTokens?tr(" Token 也是本地估算。"):label==="今日"?tr(" 日累计可能包含本地估算的 token。"):""}</p>
    </div>, yanfieldPortal()) : null}
  </div>;
}

export function ContextStatus({tokens,budget,onClick,loading,error}:{tokens:number;budget:number;onClick:()=>void;loading?:boolean;error?:string|null}) {
  const tr = useT();
  return <button type="button" aria-label={tr("查看上下文用量")} title={error||tr("预计上下文 {tokens} / {budget} tokens",{tokens:formatTokens(tokens),budget:budget>0?formatTokens(budget):tr("不限")})} onClick={onClick} className="ml-auto flex h-6 shrink-0 items-center gap-1.5 px-1 text-[10px] tabular-nums text-ink-3 hover:text-ink"><Gauge className="size-3" strokeWidth={1.5}/>{loading?"…":error?"—":budget>0?`${Math.round(tokens/budget*100)}%`:tr("不限")}</button>;
}
