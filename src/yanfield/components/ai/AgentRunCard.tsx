"use client";
import * as React from "react";
import { BookOpen, User, MapPin, MapPinned, Bookmark, FolderOpen, Check, ChevronDown, CircleAlert, Loader2, RotateCcw } from "lucide-react";
import { copyText } from "@/lib/ui/clipboard";
import { entityTone } from "@/lib/ui/entity-tone";
import { AgentProgress, LiveProgress } from "./AgentProgress";
import { AuditReport } from "./AuditReport"
import { SourceLinks } from "./SourceLinks"
import { PreferenceSuggestion } from "./PreferenceSuggestion"
import { AgentReply } from "./AgentReply";
import { ThinkingPreview } from "./ThinkingPreview";
import { MaterialPreview } from "@/components/cards/MaterialPreview";
import { Button, ConfirmDialog, Sheet, useToast } from "@/components/ui/kit";
import { apiGet } from "@/lib/client/api";
import { useEditorBridge } from "@/lib/editor/bridge";
import { chapterLabel, chapterPosition, reviewChapterOrder } from "@/lib/editor/chapter-label";
import { countWords, stripHtml } from "@/lib/ui/cn";
import { applyBlockDiff, diffBlocks, diffInline } from "@/lib/diff/blocks";
import { useReviewDrafts } from "@/components/editor/ReviewDrafts"
import { chapterReviewSections, reviewKey, selectedReviewBlocks } from "@/lib/editor/agent-review";
import { AGENT_COMMIT_CHANGED, AGENT_UPDATED, agentUpdateId, updateCandidate, commitAgent, isAgentCommitting, openAgentReview } from "@/lib/ai/agent/client";
import { agentReplySources, formatAgentReply } from "@/lib/ai/agent/reply";
import { agentLinkField, agentLinkKey } from "@/lib/ai/agent/links";
import { ENTITY_LABEL, FIELD_LABEL, isChapterOperation, type AgentChange, type AgentRun, type AgentReference, type AgentThought } from "@/lib/ai/agent/types";
import { t, useT } from "@/lib/i18n";
import { BLUEPRINT_TENSION_LABEL, CHARACTER_ROLE_LABEL, WORLD_CATEGORY_LABEL, LOCATION_KIND_LABEL, FORESHADOW_STATUS_LABEL, WORLD_IMPORTANCE_LABEL, CHAPTER_STATUS_LABEL } from "@/lib/types";

const entityIcons = { character: User, location: MapPinned, world: MapPin, foreshadow: Bookmark };

function display(value:unknown):string {
  if(value===null||value===undefined||value==="") return t("未填写");
  if(Array.isArray(value)) return value.map(v=>typeof v==="string"?v:JSON.stringify(v)).join("\n");
  return typeof value==="object"?JSON.stringify(value,null,2):String(value);
}
const labels: Partial<Record<AgentChange["kind"], Record<string, Record<string, string>>>> = {
  character: { role: CHARACTER_ROLE_LABEL },
  world: { category: WORLD_CATEGORY_LABEL, importance: WORLD_IMPORTANCE_LABEL },
  location: { kind: LOCATION_KIND_LABEL, importance: WORLD_IMPORTANCE_LABEL },
  foreshadow: { status: FORESHADOW_STATUS_LABEL },
  chapter: { status: CHAPTER_STATUS_LABEL },
}

function fieldDisplay(kind: AgentChange["kind"], key: string, value: unknown) {
  const options = labels[kind]?.[key]
  return options && typeof value === "string" && Object.hasOwn(options, value) ? t(options[value]) : display(value)
}

function ChapterExcerpt({ before, after, expanded }: { before: string; after: string; expanded: boolean }) {
  const tr = useT()
  const preview = React.useMemo(() => {
    if (expanded || !before) return stripHtml(after)
    const [first] = diffBlocks(before, after).items
    if (!first) return ""
    if (!first.afterText) return tr("删去「{text}」", { text: first.beforeText ?? "" })
    const lead = first.inline?.[0]
    return lead?.type === "same" && lead.text.length > 32
      ? "…" + first.afterText.slice(lead.text.length - 16) : first.afterText
  }, [before, after, expanded, tr])
  return preview ? <p className={`mt-2 whitespace-pre-wrap break-words font-serif text-[14px] leading-[1.85] text-ink-2 ${expanded ? "" : "line-clamp-3"}`}>{preview}</p> : null
}

function displayTension(value: unknown): string {
  return value === "low" || value === "medium" || value === "high" ? t(BLUEPRINT_TENSION_LABEL[value]) : display(value);
}
function displayScenes(value:unknown):string {
  if(!Array.isArray(value)||!value.length)return t("未填写");
  return value.map((item,index)=>{
    const scene=item as Partial<import("@/lib/types").ScenePlan>|null;
    const details=[
      scene?.summary,
      scene?.purpose && `${t("场景目的")} · ${scene.purpose}`,
      Array.isArray(scene?.characters) && scene.characters.length && `${t("角色")} · ${scene.characters.join(t("、"))}`,
      scene?.location && `${t("地点")} · ${scene.location}`,
      scene?.emotion && `${t("情绪")} · ${scene.emotion}`,
    ];
    return [scene?.title||t("场景 {index}",{index:index+1}),...details.filter(Boolean)].join("\n");
  }).join("\n\n");
}
function evidenceLabel(run:AgentRun,e:NonNullable<AgentChange["evidence"]>[number]):string {
  if(!e.candidate)return t("已有正文");
  const source=run.changes.find(c=>c.id===e.sourceId);
  if(source?.state==="applied")return stripHtml(String(source.saved?.content??source.after.content??"")).includes(e.quote)?t("本轮正文"):t("未采用的候选正文");
  if(stripHtml(String(source?.before?.content??"")).includes(e.quote))return t("已有正文");
  if(source?.state==="reverted")return t("已撤回正文");
  if(source?.state==="rejected")return t("已丢弃正文");
  return t("待确认正文");
}
export function FieldChange({before,after,format=display,wholeValue=false}:{before:unknown;after:unknown;format?:(value:unknown)=>string;wholeValue?:boolean}) {
  const tr=useT();
  const original = format(before);
  const updated = format(after);
  const segments = wholeValue
    ? [{ type: "del", text: original }, { type: "add", text: updated }]
    : diffInline(original, updated);
  return <div className="space-y-1.5 text-[12px] leading-[1.85]">
    <div className="whitespace-pre-wrap break-words rounded-md border-l-2 border-danger/25 bg-danger/[0.035] px-2.5 py-2 text-ink-3"><span className="mr-2 text-[10px] text-danger">{tr("原")}</span>{segments.filter(x=>x.type!=="add").map((s,i)=><span key={i} className={s.type==="del"?"bg-danger/10 text-danger line-through":""}>{s.text}</span>)}</div>
    <div className="whitespace-pre-wrap break-words rounded-md border-l-2 border-jade/35 bg-jade/[0.035] px-2.5 py-2 text-ink-2"><span className="mr-2 text-[10px] text-jade">{tr("改")}</span>{segments.filter(x=>x.type!=="del").map((s,i)=><span key={i} className={s.type==="add"?"bg-jade/15 text-jade":""}>{s.text}</span>)}</div>
  </div>;
}
function DraftComparison({ current, previous }: { current: string; previous: string }) {
  const changes = React.useMemo(() => diffBlocks(current, previous).items, [current, previous])
  return <div className="my-2 max-h-56 space-y-2 overflow-auto">
    {changes.map(block => <FieldChange key={block.id} before={block.beforeText ?? ""} after={block.afterText ?? ""} format={String} />)}
  </div>
}

function ExecutionMetrics({ run }: { run: AgentRun }) {
  const tr = useT()
  const metrics = run.metrics
  if (!metrics) return null
  return <details className="mb-3 text-xs text-ink-2">
    <summary className="cursor-pointer">{tr("本次执行用量")}</summary>
    <dl className="mt-2 space-y-1 tabular-nums">
      {[
        [tr("模型请求次数"), metrics.requests],
        [tr("工具调用次数"), metrics.toolCalls],
        [tr("重复读取次数"), metrics.repeatedReads],
        [tr("压缩或省略的历史消息"), metrics.compactedMessages],
        [tr("对话历史（估算）"), metrics.historyTokens + " tokens"],
        [tr("工具定义（估算）"), metrics.toolSchemaTokens + " tokens"],
        [tr("单次最大输入"), metrics.peakInput + " tokens"],
        [tr("耗时"), tr("{seconds} 秒", { seconds: (run.usage.latencyMs / 1000).toFixed(1) })],
      ].map(([label, value]) => <div className="flex flex-wrap justify-between gap-x-2" key={label}>
        <dt>{label}</dt><dd>{value}</dd>
      </div>)}
    </dl>
  </details>
}

export function AgentRunCard({runId,novelId,initial,shownError,thought,liveReply,streaming,disabled=false,onContinue,onResume}:{runId:string;novelId:string;initial?:AgentRun;shownError?:string;thought?:AgentThought;liveReply?:string;streaming?:boolean;disabled?:boolean;onResume?:(failedOnly?:boolean)=>void;onContinue?:(runId:string)=>void}) {
  const { choices } = useReviewDrafts()
  const [run,setRun]=React.useState<AgentRun|undefined>(initial);
  const reviewed = React.useMemo(() => {
    const result = new Map<string, { blocks: string[]; content: string }>()
    for (const change of run?.changes ?? []) {
      if (change.state !== "pending" || change.kind !== "chapter" || isChapterOperation(change)) continue
      const [section] = chapterReviewSections(change)
      if (!section) continue
      const blocks = selectedReviewBlocks(choices, reviewKey(runId, change.id), section.before, section.after)
      if (blocks) result.set(change.id, {
        blocks, content: blocks.length ? applyBlockDiff(section.before, diffBlocks(section.before, section.after), blocks) : section.before,
      })
    }
    return result
  }, [choices, run, runId])
  const [error,setError]=React.useState("");
  const [expanded,setExpanded]=React.useState<string|null>(null);
  const [expandedMaterial,setExpandedMaterial]=React.useState<string|null>(null);
  const [confirmation,setConfirmation]=React.useState<{ op: "delete" | "discard"; changes: AgentChange[]; updatedAt: string } | null>(null);
  const materialDetailsId=React.useId();
  const materialButtons=React.useRef<Record<string,HTMLButtonElement|null>>({});
  const chapterActionButtons=React.useRef<Record<string,HTMLButtonElement|null>>({});
  const [picked,setPicked]=React.useState<Record<string,boolean>>({});
  const [fields,setFields]=React.useState<Record<string,string[]>>({});
  const [localBusy,setBusy]=React.useState(false);
  const [saving,setSaving]=React.useState(()=>isAgentCommitting(runId));
  const [recordOpen,setRecordOpen]=React.useState(false);
  const [recordTab,setRecordTab]=React.useState<"steps"|"sources">("steps");
  const busy=localBusy||saving;
  const bridge=useEditorBridge(),{toast}=useToast();
  const tr=useT();
  const running=run?.status==="running";
  const validationStopped=run?.stoppedOnValidation || run?.summary.startsWith("同一条改动连续两次没有通过校验");
  const quick = run?.requestContext?.taskMode === "quick"
  const summary = quick && run?.metrics?.requests
    ? run.summary
    : formatAgentReply(validationStopped || (run?.status === "error" && run.summary === "正在理解任务") ? "" : run?.summary??"", run ?? undefined).split("\n").map(line=>tr(line)).join("\n")
  const streamedText = streaming ? liveReply?.trimStart() ?? "" : "";
  const reply = (quick ? streamedText : formatAgentReply(streamedText, run)) || (!running || run?.answering ? summary : "")
  const completedThoughts = React.useMemo(() => run?.thoughts?.map(entry => entry.text.trim()).filter(Boolean).join("\n\n") ?? "", [run?.thoughts]);
  const thinking = Boolean(streaming && running && (thought || (!run.steps.length && !completedThoughts && !reply)));
  const settled=!running;
  const receive=React.useCallback((value:AgentRun)=>setRun(current=>!current||current.id!==value.id||value.updatedAt>=current.updatedAt?{...value}:current),[]);
  const refresh=React.useCallback(()=>{void apiGet<AgentRun>(`/api/ai/agent/${runId}?novelId=${encodeURIComponent(novelId)}`).then(receive).catch(e=>setError(e.message));},[runId,novelId,receive]);
  React.useLayoutEffect(()=>{if(initial)receive(initial);},[initial,receive]);
  React.useEffect(()=>{if(!initial || initial.preferenceSuggestion)refresh();},[initial,refresh]);
  React.useEffect(()=>{
    const listen=(event:Event)=>{const value=(event as CustomEvent<AgentRun>).detail;if(value.id===runId)receive(value);};
    const remote = (event: StorageEvent) => { if (agentUpdateId(event) === runId) refresh(); };
    window.addEventListener(AGENT_UPDATED, listen);
    window.addEventListener("storage", remote);
    return () => {
      window.removeEventListener(AGENT_UPDATED, listen);
      window.removeEventListener("storage", remote);
    };
  },[runId,receive,refresh]);
  React.useEffect(()=>{
    const listen=()=>setSaving(isAgentCommitting(runId));
    listen();
    window.addEventListener(AGENT_COMMIT_CHANGED,listen);
    return()=>window.removeEventListener(AGENT_COMMIT_CHANGED,listen);
  },[runId]);
  React.useEffect(()=>{if(run?.status!=="running"||disabled)return;const timer=window.setInterval(refresh,1500);return()=>window.clearInterval(timer);},[run?.status,disabled,refresh]);
  const mutate=async(action:()=>Promise<AgentRun>)=>{
    if(busy)return;setBusy(true);setError("");
    try{await action();}
    catch(e){const text=e instanceof Error?e.message:tr("操作失败");setError(text);toast({title:tr("改动未应用"),description:text,tone:"error"});}
    finally{setBusy(false);}
  };
  if(!run)return <div className="mt-3 text-[12px] text-ink-3">{error||tr("正在读取任务…")}{error?<Button size="sm" onClick={refresh}>{tr("重试")}</Button>:null}</div>;
  const pending=run.changes.filter(c=>c.state==="pending");
  const ordinaryPending = pending.some(change => !isChapterOperation(change));
  const showBatchApply = ordinaryPending || pending.length > 1;
  const applied=run.changes.filter(c=>c.state==="applied");
  const live=run.changes.filter(c=>c.state!=="rejected"&&c.state!=="reverted");
  const replySources = run.replySources ?? agentReplySources(run.summary, run);
  const materials=live.filter(c=>c.kind!=="chapter");
  const pendingMaterials = materials.filter(c => c.state === "pending").length
  const historicalReply = settled && (run.draftSwitched || run.changes.some(c => c.state !== "pending"))
  const chapters=live.filter(c=>c.kind==="chapter");
  const discussion = run.status==="complete" && !run.changes.length && !run.error;
  const isBlocked = (change: AgentChange) => Boolean(
    (change.chapterDirectory?.kind === "delete" && change.chapterDirectory.blockers?.length) ||
    (change.chapterPair?.kind === "merge" && change.chapterPair.blockers.length),
  );
  const isPicked=(change:AgentChange)=>reviewed.get(change.id)?.blocks.length !== 0 && !isBlocked(change) && (picked[change.id]??!change.evidence?.length);
  const apply=(changes:AgentChange[])=>mutate(async()=>{
    const result=await commitAgent(run,{selections:changes.map(c=>({id:c.id,fields:fields[c.id],blocks:reviewed.get(c.id)?.blocks}))},bridge);
    const chapter=result.changes.find(c=>changes.some(selected=>selected.id===c.id)&&c.kind==="chapter"&&c.op!=="delete"&&c.state==="applied");
    const id=chapter?.appliedId||chapter?.targetId;
    if(id)window.dispatchEvent(new CustomEvent("yanfield:agent-navigate",{detail:{kind:"chapter",id}}));
    return result;
  });
  const selected = pending.filter(isPicked)
  const deletions = selected.filter(change => change.op === "delete").length
  const reviewMaterial=materials.find(c=>c.id===expandedMaterial);
  const applySelection=(changes:AgentChange[])=>{
    if(changes.some(c=>c.op==="delete" || c.chapterPair?.kind === "merge"))setConfirmation({op:"delete",changes,updatedAt:run.updatedAt});
    else void apply(changes);
  };
  const navigateTo=(kind:AgentReference["kind"],id:string)=>{
    window.dispatchEvent(new CustomEvent("yanfield:agent-navigate",{detail:{kind,id,novelId:run.novelId}}));
  };
  const openTarget=(target:AgentReference & {changeId?:string})=>{
    const candidate=run.changes.find(c=>c.id===(target.changeId||target.id));
    if (candidate && isChapterOperation(candidate)) {
      setRecordOpen(false);
      window.requestAnimationFrame(() => chapterActionButtons.current[candidate.id]?.focus());
      return;
    }
    if (candidate?.state === "pending" && running && candidate.kind === "chapter") {
      if (candidate.targetId) navigateTo("chapter", candidate.targetId);
      return;
    }
    if(candidate && (!candidate.appliedId||candidate.op==="delete")){
      if(candidate.kind==="chapter"){openAgentReview(run,candidate.id);return;}
      if(!materials.includes(candidate))return;
      setRecordOpen(false);
      setExpandedMaterial(candidate.id);
      window.requestAnimationFrame(()=>materialButtons.current[candidate.id]?.focus());
      return;
    }
    navigateTo(target.kind,candidate?.appliedId||target.id);
  };
  const chapterIds = bridge?.chapterIds ?? [];
  const previewOrder = reviewChapterOrder(chapterIds, run?.changes ?? []);
  const chapterCard=(c:AgentChange)=>{
    const isPending=c.state==="pending";
    const position = chapterPosition(isPending ? previewOrder : chapterIds, c.appliedId ?? c.targetId ?? c.id);
    const title = c.title || tr("未命名章节");
    const selectionTitle = position === undefined ? title : tr("全书第 {n} 章，{title}", { n: position, title });
    const after = String(reviewed.get(c.id)?.content ?? c.saved?.content ?? c.after.content ?? "")
    const afterWords = countWords(after)
    const kept = reviewed.get(c.id)?.blocks.length
    const beforeWords=c.before?countWords(String(c.before.content||"")):0;
    const delta=beforeWords?afterWords-beforeWords:afterWords;
    return <div key={c.id} className="border-t border-line/70 py-3">
      <div className="flex items-center gap-2">
        {isPending?<input aria-label={tr("选择{title}",{title:selectionTitle})} type="checkbox" checked={isPicked(c)} disabled={busy||running||disabled||kept===0} onChange={e=>setPicked(p=>({...p,[c.id]:e.target.checked}))}/>:<Check className="size-3 text-jade"/>}
        {position === undefined ? null : <span className="shrink-0 text-[11px] tabular-nums text-ink-3" title={tr("全书第 {n} 章", { n: position })}>{position}</span>}
        <button type="button" className="min-w-0 flex-1 truncate text-left font-serif text-[16px] tracking-[0.035em] text-ink" onClick={()=>setExpanded(expanded===c.id?null:c.id)}>{title}</button>
        <span className="shrink-0 text-[10px] text-ink-3">{c.state==="applied"?tr("已应用"):c.state==="reverted"?tr("已撤回"):c.state==="rejected"?tr("已丢弃"):beforeWords?tr("修改"):tr("新建")}</span>
      </div>
      {c.chapterInsertion ? <p className="mt-1 text-[11px] text-ink-3">{tr(
        c.chapterInsertion.placement === "before" ? "插入到「{title}」之前" : "插入到「{title}」之后",
        { title: chapterLabel(c.chapterInsertion.anchorTitle, chapterPosition(chapterIds, c.chapterInsertion.anchorId), tr) },
      )}</p> : !c.before ? <p className="mt-1 text-[11px] text-ink-3">{
        typeof c.after.volumeId === "string"
          ? tr("追加到「{volume}」末尾", { volume: run.linkTitles?.[agentLinkKey("volume", c.after.volumeId)] ?? tr("目标卷") })
          : tr("追加到未分卷末尾")
      }</p> : null}
      <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[11px] text-ink-3">
        <span className="tabular-nums">{beforeWords?tr("{before} → {after} 字",{before:beforeWords,after:afterWords}):tr("字数 {count}",{count:afterWords})}{beforeWords?tr("（{delta}）",{delta:`${delta>0?"+":""}${delta}`}):""}</span>
        {run.writerModel && run.writerModel !== run.model && <span>{tr("写手模型")} · {run.writerModel}</span>}
      </div>
      <ChapterExcerpt before={String(c.before?.content ?? "")} after={after} expanded={expanded === c.id} />
      {kept !== undefined && <p role="status" className="mt-1 text-xs text-accent">{kept ? tr("仅接受已保留的段落") : tr("未保留段落，已跳过本章")}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]">
        <button type="button" aria-expanded={expanded===c.id} className="py-1 text-ink-3 hover:text-ink" onClick={()=>setExpanded(expanded===c.id?null:c.id)}>{expanded===c.id?tr("收起"):tr("展开全文")}</button>
        <button type="button" className="py-1 text-accent" disabled={running||busy||disabled} onClick={()=>openAgentReview(run,c.id)}>{isPending?tr("在正文中审阅改动"):tr("查看历史改动")}</button>
        {c.state==="applied" && <button type="button" className="py-1 text-accent" disabled={running||busy||disabled} onClick={()=>openTarget({kind:"chapter",id:c.appliedId||c.targetId||c.id,title:c.title,changeId:c.id})}>{tr("打开正文 · 继续编辑")}</button>}
      </div>
    </div>;
  };
  const chapterActionCard = (c: AgentChange) => {
    const split = c.chapterSplit;
    const action = c.chapterDirectory;
    const pair = c.chapterPair;
    const batch = c.chapterBatch;
    const pending = c.state === "pending";
    const blocked = isBlocked(c);
    const label = split ? tr("拆章 · {title}", { title: c.title })
      : batch ? tr("批量整理章节")
      : pair?.kind === "merge" ? tr("合并章节")
      : pair?.kind === "transfer" ? tr("跨章移动段落")
      : action?.kind === "delete" ? tr("准备删除章节「{title}」", { title: c.title })
      : action?.kind === "move" ? tr("移动章节「{title}」", { title: c.title })
      : tr("重命名章节「{title}」", { title: c.title });
    const nextTitle = typeof c.after.title === "string" ? c.after.title : null;
    const impact = action?.kind === "delete" ? action.impact : undefined;
    const removed = impact ? [tr("正文"), impact.blueprint && tr("章纲"),
      impact.versions.length > 0 && tr("{count} 个章节版本", { count: impact.versions.length })].filter(Boolean) : [];
    const foreshadows = impact ? new Set([...impact.planted, ...impact.payoff]).size : 0;
    const detached = impact ? [
      impact.archives.length > 0 && tr("{count} 条故事档案", { count: impact.archives.length }),
      impact.sessions.length > 0 && tr("{count} 个会话", { count: impact.sessions.length }),
      foreshadows > 0 && tr("{count} 条伏笔", { count: foreshadows }),
    ].filter(Boolean) : [];
    return <div key={c.id} className="space-y-2 border-t border-line/70 py-3 text-[12px]">
      <div className="flex items-center gap-2">
        {pending && showBatchApply ? <input type="checkbox" aria-label={tr("选择{title}", { title: c.title })} checked={isPicked(c)} disabled={busy || running || disabled || blocked} onChange={event => setPicked(value => ({ ...value, [c.id]: event.target.checked }))} /> : null}
        <span className="min-w-0 flex-1 break-words font-medium">{label}</span>
        {!pending ? <span className="shrink-0 text-ink-3">{tr(c.state === "applied" ? "已应用" : c.state === "reverted" ? "已撤回" : "已丢弃")}</span> : null}
      </div>
      {split ? <>
        <p className="break-words text-ink-3">{tr(split.existing ? "截短原章，保留已有章节「{title}」并放在原章之后。" : "截短原章，并在其后插入新章「{title}」。", { title: split.title })}</p>
        <details className="space-y-2">
          <summary className="cursor-pointer text-accent">{tr("查看拆章正文")}</summary>
          <p className="text-ink-3">{tr("原章保留的正文")}</p>
          <div className="scroll-thin max-h-56 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-surface-2 p-2 font-serif">{stripHtml(String(c.after.content))}</div>
          <p className="text-ink-3">{split.existing ? tr("已有后半章的正文") : tr("移到下一章的正文")}</p>
          <div className="scroll-thin max-h-56 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-surface-2 p-2 font-serif">{stripHtml(split.existing?.content ?? split.content)}</div>
        </details>
      </> : null}
      {batch ? <>
        {batch.orderBefore.some((entry, index) => entry.id !== batch.orderAfter[index].id) ? (
          <details className="space-y-2">
            <summary className="cursor-pointer text-accent">{tr("查看目录顺序")}</summary>
            <p className="text-ink-3">{tr("原顺序")}</p>
            <ol className="list-decimal space-y-1 pl-5">{batch.orderBefore.map(entry => <li key={entry.id} className="break-words">{batch.titles[entry.id]}</li>)}</ol>
            <p className="text-ink-3">{tr("新顺序")}</p>
            <ol className="list-decimal space-y-1 pl-5">{batch.orderAfter.map(entry => <li key={entry.id} className="break-words">{batch.entries.find(edit => edit.before.id === entry.id)?.after.title ?? batch.titles[entry.id]}</li>)}</ol>
          </details>
        ) : null}
        {batch.entries.map(entry => <details key={entry.before.id} className="space-y-1">
          <summary className="cursor-pointer break-words text-accent">{entry.before.title}</summary>
          {entry.after.title !== undefined ? <p className="break-words">{tr("新标题为「{title}」。", { title: entry.after.title })}</p> : null}
          {entry.after.summary !== undefined ? <FieldChange before={entry.before.summary} after={entry.after.summary} wholeValue /> : null}
          {entry.proseBase !== undefined ? <div className="scroll-thin max-h-44 space-y-2 overflow-y-auto">
            {diffBlocks(entry.before.content, entry.proseBase).items.map(block => <FieldChange key={block.id} before={block.beforeText} after={block.afterText} />)}
          </div> : null}
          {entry.duplicateIn ? <>
            <p className="text-ink-3">{tr("截去 {count} 段重复章尾，原文已保留在「{title}」。", { count: entry.removedBlocks, title: entry.duplicateIn?.title })}</p>
            <div className="scroll-thin max-h-44 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-surface-2 p-2 font-serif">{stripHtml(entry.removedText ?? entry.before.content.slice(entry.after.content?.length))}</div>
          </> : null}
          {entry.transitions?.start ? <p className="break-words">{tr("章首过渡：{text}", { text: entry.transitions.start })}</p> : null}
          {entry.transitions?.end ? <p className="break-words">{tr("章尾过渡：{text}", { text: entry.transitions.end })}</p> : null}
        </details>)}
      </> : null}
      {pair ? <>
        <p className="break-words text-ink-3">{tr(pair.kind === "merge"
          ? "把「{second}」接到「{first}」末尾，合并后移除「{second}」。"
          : "从「{first}」移出段落，并插入「{second}」。", { first: c.title, second: pair.second.title })}</p>
        {pair.kind === "merge" && pair.firstLinks.length > 0 ? <p className="text-ink-3">{tr("前章保留这些关联，档案会标记为待更新。{items}", { items: pair.firstLinks.map(item => tr(item)).join(tr("、")) })}</p> : null}
        {pair.kind === "merge" && blocked ? <p className="text-danger">{tr("后章的这些关联需要先处理。{items}", { items: pair.blockers.map(item => tr(item)).join(tr("、")) })}</p> : null}
        <details className="space-y-2">
          <summary className="cursor-pointer text-accent">{tr(pair.kind === "merge" ? "查看拼接位置" : "查看两章改动")}</summary>
          <p className="break-words text-ink-3">{pair.kind === "merge" ? tr("拼接前的正文 · {title}", { title: c.title }) : tr("移动后的正文 · {title}", { title: c.title })}</p>
          <div className="scroll-thin max-h-44 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-surface-2 p-2 font-serif">{stripHtml(String(pair.kind === "merge" ? c.before?.content ?? "" : c.after.content)) || tr("正文为空")}</div>
          <p className="break-words text-ink-3">{pair.kind === "merge" ? tr("接在后面的正文 · {title}", { title: pair.second.title }) : tr("移动后的正文 · {title}", { title: pair.second.title })}</p>
          <div className="scroll-thin max-h-44 overflow-y-auto whitespace-pre-wrap break-words rounded-md bg-surface-2 p-2 font-serif">{stripHtml(pair.kind === "merge" ? pair.moved : pair.nextContent) || tr("正文为空")}</div>
        </details>
      </> : null}
      {action?.kind === "move" ? <p className="break-words text-ink-3">{tr(action.placement === "before" ? "移到「{title}」之前。" : "移到「{title}」之后。", { title: action.anchorTitle })}</p> : null}
      {nextTitle ? <p className="break-words text-ink-3">{tr("新标题为「{title}」。", { title: nextTitle })}</p> : null}
      {action?.kind === "delete" && blocked ? <p className="text-danger">{tr("此候选来自旧版，请重新发起删除以查看影响。")}</p> : null}
      {impact ? <div className="space-y-1 break-words text-ink-3">
        <p>{tr("随章节删除：{items}", { items: removed.join(tr("、")) })}</p>
        {detached.length ? <p>{tr("保留内容并解除章节关联：{items}", { items: detached.join(tr("、")) })}</p> : null}
      </div> : null}
      {batch && chapterReviewSections(c).length ? <Button size="sm" variant="ghost" className="w-full justify-center" disabled={busy || disabled}
        onClick={() => openAgentReview(run, c.id)}>{pending ? tr("在正文中审阅改动") : tr("查看历史改动")}</Button> : null}
      {pending ? <div className="flex flex-wrap items-center gap-2">
        <button type="button" ref={element => { chapterActionButtons.current[c.id] = element; }} className="text-ink-3 hover:text-danger" disabled={busy || disabled} onClick={() => setConfirmation({ op: "discard", changes: [c], updatedAt: run.updatedAt })}>{tr("丢弃此项")}</button>
        <Button size="sm" variant="primary" className="ml-auto" disabled={busy || disabled || blocked} onClick={() => applySelection([c])}>{split ? tr("应用拆章") : pair?.kind === "merge" ? tr("应用合并") : pair?.kind === "transfer" ? tr("应用段落移动") : tr("应用此项")}</Button>
      </div> : null}
    </div>;
  };
  const materialChip=(c:AgentChange)=>{
    const title=c.title||tr(ENTITY_LABEL[c.kind]);
    const isOpen=reviewMaterial?.id===c.id;
    const Icon=entityIcons[c.kind as keyof typeof entityIcons]??BookOpen;
    const status=c.op==="delete"?(c.state==="applied"?tr("已删除"):tr("删除整条"))
      :c.state==="applied"?tr("已应用"):c.before?tr("修改"):tr("新建");
    return <div key={c.id} className={`inline-flex max-w-full items-center rounded-md border text-ink-2 ${isOpen ? "border-line-strong bg-paper" : "border-line bg-surface-2"}`}>
      {c.state==="pending"?<input className="ml-2 size-3 shrink-0 accent-current" aria-label={tr("选择{title}",{title})} type="checkbox" checked={isPicked(c)} disabled={busy||running||disabled} onChange={e=>setPicked(p=>({...p,[c.id]:e.target.checked}))}/>:null}
      <button ref={node=>{materialButtons.current[c.id]=node;}} type="button" aria-label={tr("查看改动 · {title}", { title })} aria-expanded={isOpen} aria-controls={materialDetailsId}
        className="inline-flex min-h-7 min-w-0 items-center gap-1.5 rounded-md px-2 py-1 text-left text-[11px] font-medium hover:bg-current/5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current"
        title={tr("{kind} · {title}",{kind:`${status} · ${tr(ENTITY_LABEL[c.kind])}`,title})}
        onClick={()=>setExpandedMaterial(isOpen?null:c.id)}>
        <Icon aria-hidden className="size-3 shrink-0"/>
        <span className="truncate">{title}</span>
        {c.state==="applied"&&c.op!=="delete"?<Check aria-hidden className="size-3 shrink-0 text-jade"/>:null}
        {c.op==="delete"?<span className="shrink-0 text-[10px] text-danger">{status}</span>:null}
        <ChevronDown aria-hidden className={`size-3 shrink-0 opacity-65 ${isOpen?"rotate-180":""}`}/>
      </button>
    </div>;
  };
  const materialDetails=(c:AgentChange)=>{
    const isPending=c.state==="pending";
    const keys=Object.keys(c.after);
    const chosen=fields[c.id]??keys;
    const deleting=c.op==="delete";
    const title=c.title||tr(ENTITY_LABEL[c.kind]);
    const targetId=c.appliedId||c.targetId;
    return <div key={c.id} className="fade-in mt-2 border-t border-line/60 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 break-words text-[13px] font-medium text-ink">{title}</span>
        <span className={`shrink-0 rounded-md border px-1.5 py-0.5 text-[10px] ${entityTone(c.kind)}`}>{tr(ENTITY_LABEL[c.kind])}</span>
        <span className="ml-auto shrink-0 text-[10px] text-ink-4">{c.state==="applied"?(deleting?tr("已删除"):tr("已应用")):c.state==="reverted"?tr("已撤回"):c.state==="rejected"?tr("已丢弃"):deleting?<span className="text-danger">{tr("删除整条")}</span>:c.before?tr("修改"):tr("新建")}</span>
      </div>
      {c.reason && !run.request.includes(c.reason)?<p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">{c.reason}</p>:null}
      {deleting
        ? <div className="mt-2 rounded-lg border border-danger/20 bg-danger/[0.03] p-2.5 opacity-80"><MaterialPreview kind={c.kind as "character"|"world"|"location"|"foreshadow"} fields={c.before??{}} showTitle={false}/></div>
        : <div className="scroll-thin mt-2.5 max-h-80 space-y-2.5 overflow-y-auto pr-1">
            {keys.map(key=>{
              const relation = agentLinkField(c.kind, key);
              const label = relation?.label ?? FIELD_LABEL[key];
              const format = relation ? (value: unknown) => {
                if (typeof value !== "string" || !value) return tr("未填写");
                return run.linkTitles?.[agentLinkKey(relation.kind, value)] ?? tr("未找到此资料");
              }
                : key === "scenes" ? displayScenes
                : key === "suspense" || key === "twist" ? displayTension : (value: unknown) => fieldDisplay(c.kind, key, value);
              return <div key={key}>
              <label className="mb-1 flex items-center gap-1.5 text-[10.5px] text-ink-3">{isPending?<input type="checkbox" checked={chosen.includes(key)} disabled={busy||running||disabled} onChange={e=>setFields(p=>({...p,[c.id]:e.target.checked?[...chosen,key]:chosen.filter(k=>k!==key)}))}/>:null}{label?tr(label):key}</label>
              {c.before?<FieldChange before={c.before[key]} after={c.after[key]} format={format} wholeValue={Boolean(relation)}/>:<p className="whitespace-pre-wrap break-words text-[12px] leading-[1.85] text-ink-2">{format(c.after[key])}</p>}
            </div>;
            })}
          </div>}
      {c.evidence?.length?<details className="mt-2 text-[11px] text-ink-3"><summary className="cursor-pointer">{tr("原文依据 · {count}",{count:c.evidence.length})}</summary><div className="mt-2 space-y-2">{c.evidence.map((e,i)=><blockquote key={i} className="border-l-2 border-jade/25 pl-2.5 leading-relaxed"><span className="mb-1 block text-[10px] text-jade">{e.field&&FIELD_LABEL[e.field]?`${tr(FIELD_LABEL[e.field])} · `:""}{e.title}{` · ${evidenceLabel(run,e)}`}</span>{e.quote}</blockquote>)}</div></details>:null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        {isPending?<button type="button" className="text-[10px] text-ink-4 hover:text-danger" disabled={running||busy||disabled} onClick={()=>setConfirmation({op:"discard",changes:[c],updatedAt:run.updatedAt})}>{tr("丢弃此项")}</button>:null}
        {targetId&&!deleting?<button type="button" className="inline-flex items-center gap-1 text-[11px] text-accent" onClick={()=>navigateTo(c.kind,targetId)}><FolderOpen className="size-3"/>{isPending?tr("打开原资料"):tr("打开资料")}</button>:null}
        {isPending?<Button variant="ghost" className={`ml-auto ${deleting?"text-danger":""}`} size="sm" disabled={running||busy||disabled||(!deleting&&!chosen.length)} onClick={()=>applySelection([c])}>{deleting?tr("确认删除"):tr("应用此项")}</Button>:null}
      </div>
    </div>;
  };
  const chip=(target:AgentReference & {changeId?:string}, tone = entityTone(target.kind))=>{
    const Icon=entityIcons[target.kind as keyof typeof entityIcons]??BookOpen;
    return <button key={target.kind+target.id} type="button" title={tr("{kind} · {title}",{kind:tr(ENTITY_LABEL[target.kind]),title:target.title})} onClick={()=>openTarget(target)} className={`inline-flex max-w-full items-center gap-1.5 rounded-md border px-2 py-1 text-[11px] transition-colors hover:brightness-95 focus-visible:outline-accent ${tone}`}>
    <Icon aria-hidden className="size-3 shrink-0"/>
    <span className="truncate">{target.title}</span><span className="shrink-0 text-[9px] opacity-70">{tr(ENTITY_LABEL[target.kind])}</span>
  </button>;
  };
  const execution = <>
    {(thinking || completedThoughts) ? <div className="px-1 py-1">
      <ThinkingPreview text={thinking ? formatAgentReply(thought?.text ?? "", run) : ""} completed={formatAgentReply(completedThoughts, run)} active={thinking} live={Boolean(streaming && running)} />
    </div> : null}
    {run.plan?.length ? <div className="my-2 space-y-1 rounded-lg border border-line p-2 text-xs">
      <strong>{tr("任务清单")}</strong>
      {run.plan.map((goal, index) => <div key={index} className="flex justify-between gap-2">
        <span className="min-w-0 break-words">{goal.label}</span>
        <span className="shrink-0 tabular-nums">{goal.done} / {goal.expected}</span>
      </div>)}
    </div> : null}
    <AgentProgress run={run} compact={!running} renderTargets={step=>step.targets?.length?<div className="mt-1.5 flex flex-wrap gap-1.5">{step.targets.map(target => chip(target))}</div>:null}/>
    {running && run.references.length?<details className="px-1 py-1 text-[11px] text-ink-3"><summary className="cursor-pointer">{tr("已读取资料 · {count}",{count:run.references.length})}</summary><div className="my-2 flex flex-wrap gap-1.5">{run.references.map(target => chip(target))}</div></details>:null}
  </>
  return <div className="min-w-0" data-testid="agent-run-card">
    {running && !run.audit && !run.review
      ? <LiveProgress run={run}>{execution}</LiveProgress>
      : execution}
    {run.shortenedContext && <p className="text-xs text-ink-3">{tr("上下文空间不足，部分较早的参考正文已缩短。")}</p>}
    {settled && run.failedItems?.length && onResume ?
      <Button size="sm" disabled={disabled || busy} onClick={() => onResume(true)}>
        {tr("只重试失败项（{count}）", { count: run.failedItems.length })}
      </Button> : null}
    {settled && pending.map(change => {
      const { check, drafts } = change
      if (!check && !drafts?.length) return null
      return <div key={change.id} className="my-2 space-y-1 break-words text-xs text-ink-2">
        <div>{change.title} · {tr("本次生成 {count} 字", { count: check?.generated ?? countWords(String(change.after.content)) })}</div>
        {check?.maximum && check.generated > check.maximum ? <p>{tr("超过建议字数上限 {count}", { count: check.maximum })}</p> : null}
        {check?.minimum && check.generated < check.minimum ? <p>{tr("低于最低字数 {count}", { count: check.minimum })}</p> : null}
        {check?.repeatedOpening && <p>{tr("开头可能重复上一章结尾，请核对「{text}」", { text: check.repeatedOpening })}</p>}
        {check?.duplicate && <p>{tr("疑似重复段落「{text}」", { text: check.duplicate })}</p>}
        {check?.forbidden.length ? <p>{tr("新增禁用词「{text}」", { text: check.forbidden.join(tr("、")) })}</p> : null}
        {change.syncOnApply && <p>{tr("应用正文后将按写作偏好提取档案，可能产生额外费用。")}</p>}
        {check?.missing.length ? <p>{tr("未找到要求保留的文字「{text}」", { text: check.missing.join(tr("、")) })}</p> : null}
        {check?.changedNumbers?.length ? <p>{tr("数字或出现次数有变化，请核对「{text}」", { text: check.changedNumbers.join(tr("、")) })}</p> : null}
        {check?.dialogueChanged && <p>{tr("引语有变化，请核对原话和顺序。")}</p>}
        {drafts?.map((draft, index) => <details key={run.updatedAt + ":" + index} className="rounded-md border border-line p-2">
          <summary className="cursor-pointer">{draft.review ? tr("查看复核建议") : tr("对比历史候选 {n}", { n: index + 1 })}</summary>
          {draft.review?.map(({ conflict, evidence }, i) => <div key={i} className="my-2">
            <p>{conflict}</p>
            <blockquote className="mt-1 border-l-2 border-line pl-2 text-ink-3">{evidence}</blockquote>
          </div>)}
          <DraftComparison current={String(change.after.content)} previous={draft.content} />
          <Button size="sm" disabled={disabled || busy} onClick={() => void mutate(() =>
            updateCandidate(run, change.id, { op: "restore-version", index }))}>{tr("切换到此候选")}</Button>
        </details>)}
      </div>
    })}
    {run.review && !run.audit && <div className="my-2 space-y-2 rounded-lg border border-line bg-surface-2 p-3 text-xs">
      <div role="status" className="font-medium text-ink">{tr("跨章审稿 · {done}/{total} 章", {
        done: run.review.chapters.filter(item => item.note).length, total: run.review.chapters.length,
      })}</div>
      <details className="text-ink-2">
        <summary className="cursor-pointer">{tr("查看逐章笔记")}</summary>
        {run.review.chapters.map((item, index) => <div key={item.chapterId} className="mt-2 break-words">
          <strong>{run.review!.from + index} · {item.title}</strong>
          <p className="whitespace-pre-wrap leading-relaxed">{item.note === "本章暂无正文" ? tr("本章暂无正文") : item.note || tr("待审稿")}</p>
        </div>)}
      </details>
      {settled && !run.review.finished && onResume && <Button size="sm" disabled={disabled} onClick={()=>onResume()}>{tr("继续审稿")}</Button>}
    </div>}
    {run.audit && <AuditReport run={run} disabled={!!disabled || busy} onResume={onResume} />}
    {reply.trim() && (historicalReply || (settled && live.length > 0 && !run.error && !run.incomplete)) ? <details className="px-1 py-1 text-xs text-ink-3">
      <summary className="cursor-pointer">{tr(historicalReply ? "查看生成时的回复（候选已变化）" : "查看完整回复")}</summary>
      <AgentReply text={reply} streaming={false} />
    </details> : reply.trim() ? <AgentReply text={reply} streaming={Boolean(streamedText)}/> : null}
    {settled && !live.length && run.changes.some(c => c.state === "reverted") && <p role="status" className="text-xs text-ink-2">{tr("已撤回")}</p>}
    {settled && <SourceLinks run={run} />}
    {settled && run.preferenceSuggestion && <PreferenceSuggestion run={run} disabled={disabled || busy} />}
    {settled && run.searchScope && run.searchScope.throughChapter < run.searchScope.totalChapters &&
      <p className="px-1 py-1 text-xs text-ink-2">{tr("正文检索仅覆盖前 {throughChapter} 章（全书 {totalChapters} 章），后续章节未检索。", run.searchScope)}</p>}
    {settled && !run.reading?.length && run.steps.some(step => step.manuscriptChars) ? <p className="px-1 py-1 text-[11px] text-ink-3">{tr("执行记录：本轮读取工具返回了章节正文。")}</p> : null}
    {settled && run.steps.some(step => step.usedManuscriptTail) ? <p className="px-1 py-1 text-[11px] text-ink-3">{tr("续写参考了目标章节的章末。")}</p> : null}
    {settled && replySources.length > 0 ? <div className="my-2 flex flex-wrap gap-1.5">
      {replySources.map(source => chip(source, "border-line bg-surface-2 text-ink-2"))}
    </div> : null}
    {settled && run.changes.some(change => change.supersededBy) ? <p className="px-1 py-1 text-[12px] text-ink-3">{tr("此轮有候选已被新版替换")}</p> : null}
    {settled && !run.review && Boolean(run.incomplete)?<p className="px-1 py-1 text-[12px] text-danger" role="status">{tr("有 {count} 项操作未完成，详情见执行记录。",{count:run.incomplete!})}</p>:null}
    {settled && (live.length > 0 || validationStopped) && <p role="status" className="mt-3 flex flex-wrap gap-x-3 text-[13px] font-medium text-ink">
      {pending.length > 0 && <span>{tr("{count} 项待确认", { count: pending.length })}</span>}
      {applied.length > 0 && <span>{tr("已接受 {count} 项", { count: applied.length })}</span>}
      {!live.length && tr("本轮未生成可审阅的改动。可在执行记录里查看原因。")}
    </p>}
    {settled && chapters.length ? <div className="mt-2 fade-in">{chapters.map(c => isChapterOperation(c) ? chapterActionCard(c) : chapterCard(c))}</div> : null}
    {settled && materials.length ? <section aria-label={tr("资料改动")} className="border-t border-line/70 fade-in">
      <div className="py-2.5">
        <div className="mb-1.5 text-[11px] text-ink-3">{pendingMaterials ? tr("资料待确认"):tr("资料改动")} <span className="text-ink-4">· {tr("{count} 项",{count:pendingMaterials || materials.length})}</span></div>
        <div className="flex flex-wrap gap-1.5">{materials.map(materialChip)}</div>
      </div>
      <div id={materialDetailsId} hidden={!reviewMaterial}>{reviewMaterial && materialDetails(reviewMaterial)}</div>
    </section> : null}
    {settled && (run.steps.length || run.references.length || applied.length) ? <div className="mt-2 flex flex-wrap items-center gap-x-1 gap-y-1">
      {run.steps.length || run.references.length ? <Button size="sm" variant="ghost" className="h-7 gap-1 px-2 text-[11px]" onClick={()=>{setRecordTab(run.steps.length?"steps":"sources");setRecordOpen(true);}}>
        {tr("执行记录")}<span className="tabular-nums text-ink-4">{run.steps.length || run.references.length}</span>
        {!run.error && run.steps.some(step=>step.tool==="read" && step.status==="error")?<span className="text-danger">{tr("有资料读取失败")}</span>:null}
      </Button>:null}
      {applied.length?<Button size="sm" variant="ghost" className="h-7 px-2 text-[11px]" disabled={disabled||busy} icon={<RotateCcw className="size-3"/>} onClick={()=>void mutate(()=>commitAgent(run,{op:"undo"},bridge))}>{tr("撤回本轮")}</Button>:null}
    </div>:null}
    {recordOpen?<Sheet open onClose={()=>setRecordOpen(false)} title={tr("执行记录")} width={440}>
      <div className="px-4 py-3">
        <ExecutionMetrics run={run} />
        <div role="group" aria-label={tr("执行记录")} className="mb-4 flex gap-2 border-b border-line">
          <Button variant="ghost" size="sm" aria-pressed={recordTab==="steps"} onClick={()=>setRecordTab("steps")}>{tr("工具状态")} · {run.steps.length}</Button>
          <Button variant="ghost" size="sm" aria-pressed={recordTab==="sources"} onClick={()=>setRecordTab("sources")}>{tr("已读取资料 · {count}",{count:run.references.length})}</Button>
        </div>
        {recordTab==="steps" ?
        <ol className="my-2 space-y-3 border-l border-line pl-3">{run.steps.map((step,index)=><li key={step.id}>
          <div className={`flex items-center gap-1.5 text-[12px] ${(step.status==="error"||step.status==="partial")?"text-danger":"text-ink-3"}`}>
            {step.status==="running"?<Loader2 className="size-3 animate-spin"/>:(step.status==="error"||step.status==="partial")?<CircleAlert className="size-3"/>:<Check className="size-3"/>}
            <span>{tr(step.label)}</span>
          </div>
          {step.issues?.length?<ul className="mt-1 space-y-1 text-danger">{step.issues.map((issue,index)=><li key={index} className="break-words">
            {issue.title ? `${issue.title} · ` : ""}{formatAgentReply(tr(issue.message), run)}
            {issue.fields?.map((field,fieldIndex)=><span key={fieldIndex} className="block text-ink-3">{formatAgentReply(field.path, run)} · {formatAgentReply(field.message, run)}</span>)}
          </li>)}</ul>:null}
          {step.targets?.length?<div className="mt-1.5 flex flex-wrap gap-1.5">{step.targets.map(target => chip(target))}</div>:null}
          {step.detail && (step.detailValues || step.status==="error" || step.detail!==run.steps[index-1]?.detail)?<p className="mt-1 whitespace-pre-line leading-relaxed text-ink-4">{formatAgentReply(tr(step.detail, step.detailValues && {
            ...step.detailValues,
            ...(typeof step.detailValues.kind === "string" ? { kind: tr(step.detailValues.kind) } : {}),
          }), run)}</p>:null}
        </li>)}</ol> : <div className="flex flex-wrap gap-1.5">{run.references.map(target => chip(target))}</div>}
      </div>
    </Sheet>:null}
    {error || (run.error && tr(run.error) !== (shownError && tr(shownError))) ? <p role="alert" className="mx-3 mb-3 rounded bg-danger/5 p-2 text-[11px] leading-relaxed text-danger"><CircleAlert className="mr-1 inline size-3"/>{formatAgentReply(tr(error||run.error), run)}</p>:null}
    {run.errorCode?<details className="mx-3 mb-3 rounded-md border border-line p-2 text-[11px] text-ink-3">
      <summary className="cursor-pointer">{tr("调试详情 · {detail}",{detail:run.errorCode||(run.diagnostics?.length?tr("已自动修复的协议错误"):tr("旧任务未记录错误码"))})}</summary>
      <p className="mt-2 break-all">{tr("任务 ID：{id}",{id:run.id})}</p>
      <p className="mt-1">{tr("模型：{provider} / {model}",{provider:run.provider,model:run.model})}</p>
      {run.error && !run.errorCode && !run.diagnostics?.length?<p className="mt-2">{tr("此任务由旧版执行器生成，没有保存原始返回或具体校验错误，无法补回历史调试详情。更新后的新任务会记录这些信息。")}</p>:null}
      {run.diagnostics?.length ? <p className="mt-1">{tr("以下仅包含模型返回的脱敏片段和校验结果，不包含请求密钥。预览可能含作品内容。")}</p> : null}
      {run.diagnostics?.map((diagnostic,index)=><details key={index} className="mt-2 border-t border-line pt-2">
        <summary className="cursor-pointer">{tr("第 {round} 轮 · 第 {attempt} 次 · {code} · {chars} 字符",{round:diagnostic.round,attempt:diagnostic.attempt,code:diagnostic.code,chars:diagnostic.responseChars})}</summary>
        <ul className="my-2 space-y-1">{diagnostic.issues.map((issue,i)=><li key={i} className="break-words">{issue.path} · {issue.code}：{issue.message}</li>)}</ul>
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-surface-2 p-2">{diagnostic.responsePreview}{diagnostic.responseTail?"\n"+tr("…[中间省略]…")+"\n"+diagnostic.responseTail:""}</pre>
      </details>)}
      <button type="button" className="mt-2 text-accent underline" onClick={async()=>{try{await copyText(JSON.stringify({runId:run.id,errorCode:run.errorCode,model:run.model,provider:run.provider,diagnostics:run.diagnostics},null,2));toast({title:tr("已复制调试信息"),tone:"success"});}catch{toast({title:tr("复制失败，请手动选中调试详情"),tone:"error"});}}}>{tr("复制调试信息")}</button>
    </details>:null}
    {settled && !discussion && showBatchApply && (
      <div className="mt-2 flex flex-wrap items-center justify-end gap-3 border-t border-line/70 pt-2">
        {onContinue && ordinaryPending && (
          <button type="button" className="text-xs text-ink-3 hover:text-accent" disabled={busy || disabled}
            onClick={() => onContinue(runId)}>{tr("继续修改")}</button>
        )}
        <Button variant="secondary" size="sm"
          className="h-8 border-accent/15 bg-accent/10 px-3 text-accent shadow-none hover:bg-accent/20"
          icon={selected.length ? <Check className="size-3.5" /> : undefined}
          loading={busy} disabled={disabled || !selected.length || selected.some(c => fields[c.id]?.length === 0)}
          onClick={() => applySelection(selected)}>
          {selected.length ? tr("接受 {count} 项", { count: selected.length }) : tr("选择要接受的改动")}
          {deletions > 0 && tr("（含删除 {count}）", { count: deletions })}
        </Button>
      </div>
    )}
    {confirmation?<ConfirmDialog open danger
      title={tr(confirmation.op==="delete"?(confirmation.changes.some(c => c.chapterPair?.kind === "merge") ? "确认合并章节" : "确认删除"):"丢弃此项")}
      description={confirmation.op==="delete"
        ?confirmation.changes.some(c => c.chapterPair?.kind === "merge")
          ?tr("合并将保留前章并移除后章。确认后会一起保存所选改动，可以撤回本轮。")
          :confirmation.changes.some(c => c.chapterDirectory?.kind === "delete")
          ?tr("选中的章节及其章纲和版本历史将一起删除。故事档案、会话和伏笔会保留并解除关联。其他选中的删除项也会应用。可以撤回本轮。")
          :tr("应用这些改动将删除 {count} 条资料。应用后可以撤回本轮。",{count:confirmation.changes.filter(c=>c.op==="delete").length})
        :tr("丢弃「{title}」的候选改动？",{title:confirmation.changes[0].title||tr(ENTITY_LABEL[confirmation.changes[0].kind])})}
      confirmText={confirmation.op==="delete"?(confirmation.changes.some(c => c.chapterPair?.kind === "merge") ? "确认合并章节" : "确认删除"):"丢弃此项"}
      onClose={()=>setConfirmation(null)}
      onConfirm={()=>{
        setConfirmation(null);
        if (confirmation.updatedAt !== run.updatedAt) {
          toast({ title: tr("候选版本已变化，请刷新后重试"), tone: "error" })
          return
        }
        if (confirmation.op === "delete") void apply(confirmation.changes)
        else {
          setExpandedMaterial(null)
          void mutate(() => updateCandidate(run, confirmation.changes[0].id, { op: "reject" }))
        }
      }}/>:null}
  </div>;
}
