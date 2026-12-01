"use client";

import * as React from "react";
import { CircleAlert, Columns2, Copy, Play, Square } from "lucide-react";
import { Badge, Button, IconButton, Markdown, Sheet, Spinner, useToast } from "@/components/ui/kit";
import { apiGet, streamAiCompare } from "@/lib/client/api";
import { copyText } from "@/lib/ui/clipboard";
import { useT } from "@/lib/i18n";
import type { AiUsage, CompareStreamEvent, CompareTargetInput, ContextConfig, ProviderConfig, RagWarning } from "@/lib/types";

interface Output {
  text: string;
  reasoning: string;
  status: "pending" | "streaming" | "complete" | "error" | "aborted" | "timeout";
  usage?: AiUsage;
  error?: string;
}

const STATUS_LABEL: Record<Output["status"], string> = {
  pending: "等待", streaming: "生成中", complete: "完成", error: "失败", aborted: "已停止", timeout: "超时",
};

export function CompareView({
  open, onClose, novelId, chapterId, selection, mentions, context, initialPrompt, onStreamingChange, abortRef,
}: {
  open: boolean;
  onClose: () => void;
  novelId: string;
  chapterId: string | null;
  selection?: string;
  mentions?: Array<{ type: "character" | "world" | "location" | "chapter" | "archive" | "foreshadow"; id: string; label: string }>;
  context: ContextConfig;
  initialPrompt?: string;
  onStreamingChange: (streaming: boolean) => void;
  abortRef: React.MutableRefObject<AbortController | null>;
}) {
  const tr = useT();
  const { toast } = useToast();
  const [providers, setProviders] = React.useState<ProviderConfig[]>([]);
  const [selected, setSelected] = React.useState<CompareTargetInput[]>([]);
  const [prompt, setPrompt] = React.useState("");
  const [outputs, setOutputs] = React.useState<Record<string, Output>>({});
  const [streaming, setStreaming] = React.useState(false);
  const [ragWarning, setRagWarning] = React.useState<RagWarning | null>(null);
  const [loading, setLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open) return;
    setLoading(true);
    void apiGet<{ items: ProviderConfig[] }>("/api/providers").then((data) => {
      const usable = data.items.filter((provider) => provider.enabled && provider.available !== false && provider.models.length > 0);
      setProviders(usable);
      setSelected((current) => current.length ? current : usable.slice(0, 3).map((provider, index) => ({ slotId: `slot-${index}`, providerId: provider.id, model: provider.models[0].id })))
    }).catch(() => undefined).finally(() => setLoading(false))
  }, [open])

  React.useEffect(() => {
    if (open && !prompt && initialPrompt) setPrompt(initialPrompt)
  }, [open, initialPrompt, prompt])

  const streamingCallback = React.useRef(onStreamingChange)
  streamingCallback.current = onStreamingChange
  React.useEffect(() => () => { abortRef.current?.abort(); streamingCallback.current(false) }, [abortRef])

  const toggle = (target: CompareTargetInput) => {
    setSelected((current) => {
      const exists = current.some((item) => item.providerId === target.providerId && item.model === target.model)
      if (exists) return current.filter((item) => !(item.providerId === target.providerId && item.model === target.model))
      if (current.length >= 4) { toast({ title: tr("最多选择 4 个模型"), tone: "error" }); return current }
      return [...current, target]
    })
  }

  const run = async () => {
    if (!prompt.trim() || selected.length < 2) return
    const controller = new AbortController()
    abortRef.current = controller
    setStreaming(true)
    onStreamingChange(true)
    setRagWarning(null)
    setOutputs(Object.fromEntries(selected.map((target) => [target.slotId, { text: "", reasoning: "", status: "pending" }])))
    try {
      await streamAiCompare({ novelId, chapterId, message: prompt.trim(), targets: selected, selection, mentions, context }, {
        signal: controller.signal,
        onEvent: (event: CompareStreamEvent) => {
          if (event.type === "compare-start") setRagWarning(event.ragWarning ?? null)
          if (event.type === "target-start") setOutputs((current) => ({ ...current, [event.slotId]: { ...(current[event.slotId] ?? { text: "", reasoning: "", status: "pending" }), status: "streaming" } }))
          if (event.type === "target-delta") setOutputs((current) => ({ ...current, [event.slotId]: { ...(current[event.slotId] ?? { text: "", reasoning: "", status: "streaming" }), text: (current[event.slotId]?.text ?? "") + event.text } }))
          if (event.type === "target-reasoning") setOutputs((current) => ({ ...current, [event.slotId]: { ...(current[event.slotId] ?? { text: "", reasoning: "", status: "streaming" }), reasoning: (current[event.slotId]?.reasoning ?? "") + event.text } }))
          if (event.type === "target-end") setOutputs((current) => ({ ...current, [event.slotId]: { ...(current[event.slotId] ?? { text: "", reasoning: "" }), status: event.status, usage: event.usage, error: event.error } }))
          if (event.type === "error") toast({ title: tr("对比失败"), description: event.message, tone: "error" })
          if (event.type === "compare-done") { setStreaming(false); onStreamingChange(false) }
        },
      })
    } catch (error) {
      toast({ title: tr("对比失败"), description: error instanceof Error ? error.message : tr("请稍后再试"), tone: "error" })
    } finally {
      setStreaming(false)
      onStreamingChange(false)
      abortRef.current = null
    }
  }

  const close = () => {
    if (streaming) { abortRef.current?.abort(); setStreaming(false); onStreamingChange(false) }
    onClose()
  }

  const modelCount = providers.reduce((sum, provider) => sum + provider.models.length, 0)

  return (
    <Sheet open={open} onClose={close} title={tr("多模型对比")} width={1080} footer={
      <div className="flex w-full flex-wrap items-center justify-between gap-2">
        <span className="min-w-0 text-[11px] text-ink-3">{tr("临时对比结果，不会自动改稿或写入会话。")}</span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <Button variant="ghost" size="sm" onClick={close}>{tr("关闭")}</Button>
          {streaming ? <Button variant="danger" size="sm" icon={<Square className="size-3.5" />} onClick={() => abortRef.current?.abort()}>{tr("停止")}</Button> : <Button variant="primary" size="sm" icon={<Play className="size-3.5" />} disabled={selected.length < 2 || !prompt.trim()} onClick={() => void run()}>{tr("开始对比")}</Button>}
        </div>
      </div>
    }>
      <div data-yf-layout="compare" className="@container/compare space-y-4 p-4">
        {ragWarning ? (
          <div role="status" className="flex items-start gap-1.5 rounded-md border border-danger/20 bg-danger/5 px-3 py-2 text-[11.5px] leading-relaxed text-ink-2">
            <CircleAlert className="mt-0.5 size-3.5 shrink-0 text-danger" aria-hidden />
            <span className="break-words">{tr(ragWarning.message)}</span>
          </div>
        ) : null}
        <div className="rounded-md border border-line bg-surface-2/40 p-3">
          <div className="flex items-center justify-between gap-2"><h3 className="flex items-center gap-1.5 text-[12px] font-medium text-ink"><Columns2 className="size-3.5 text-ink-3" aria-hidden />{tr("选择对比模型")}</h3><Badge tone={selected.length >= 2 ? "jade" : "gold"}>{tr("已选 {count} 个", { count: selected.length })}</Badge></div>
          {loading ? <Spinner size="sm" /> : (
            <div className="mt-2 grid gap-2 @min-[420px]/compare:grid-cols-2 @min-[720px]/compare:grid-cols-3">
              {providers.map((provider) => (
                <div key={provider.id} className="rounded-md border border-line bg-surface p-2">
                  <p className="truncate text-[11px] font-medium text-ink">{provider.name}</p>
                  <div className="mt-1 max-h-28 space-y-1 overflow-y-auto scroll-thin">
                    {provider.models.map((model) => {
                      const target = { slotId: `${provider.id}:${model.id}`, providerId: provider.id, model: model.id }
                      const checked = selected.some((item) => item.providerId === provider.id && item.model === model.id)
                      return <label key={model.id} className="flex cursor-pointer items-center gap-1.5 text-[10.5px] text-ink-2"><input type="checkbox" className="accent-accent" checked={checked} onChange={() => toggle(target)} /><span className="truncate">{model.label || model.id}</span></label>
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
          {modelCount < 2 ? <p className="mt-2 text-[10.5px] text-gold">{tr("至少需要两个可用模型；请先在设置中添加并启用另一个服务。")}</p> : null}
        </div>

        <label className="block text-[11.5px] text-ink-3">
          {tr("对比提示词")}
          <textarea className="mt-1 min-h-24 w-full resize-y rounded-md border border-line bg-surface p-2.5 text-[12px] leading-6 text-ink" value={prompt} onChange={(event) => setPrompt(event.target.value)} placeholder={tr("输入同一个要求，例如：把这一段改得更克制，并说明改动理由")} />
        </label>

        {selected.length ? (
          <div className="scroll-thin grid grid-flow-row gap-3 @min-[640px]/compare:auto-cols-[minmax(260px,1fr)] @min-[640px]/compare:grid-flow-col @min-[640px]/compare:overflow-x-auto @min-[640px]/compare:pb-2">
            {selected.map((target) => {
              const output = outputs[target.slotId] ?? { text: "", reasoning: "", status: "pending" }
              const provider = providers.find((item) => item.id === target.providerId)
              return (
                <article key={target.slotId} className="flex min-h-72 min-w-0 flex-col rounded-lg border border-line bg-surface-2/30 p-3">
                  <header className="flex items-start justify-between gap-2 border-b border-line pb-2">
                    <div className="min-w-0"><p className="truncate text-[11px] font-medium text-ink">{provider?.name}</p><p className="truncate font-mono text-[10px] text-ink-3">{target.model}</p></div>
                    <Badge tone={output.status === "error" || output.status === "timeout" ? "gold" : output.status === "complete" ? "jade" : "default"}>{tr(STATUS_LABEL[output.status])}</Badge>
                  </header>
                  {output.reasoning ? <details className="mt-2 text-[10.5px] text-ink-3"><summary className="cursor-pointer">{tr("思考过程")}</summary><p className="mt-1 whitespace-pre-wrap">{output.reasoning}</p></details> : null}
                  <div className="mt-2 min-h-0 flex-1 overflow-y-auto text-[12px] leading-6 text-ink-2">
                    {output.text ? <Markdown text={output.text} /> : output.status === "streaming" ? <Spinner size="sm" /> : <span className="text-[11px] text-ink-3">{output.error || tr("等待生成")}</span>}
                  </div>
                  <footer className="mt-2 flex items-center justify-between gap-2 border-t border-line pt-2">
                    <span className="text-[10px] text-ink-3">{output.usage ? `${output.usage.totalTokens} tok · ${output.usage.latencyMs}ms` : ""}</span>
                    <IconButton label={tr("复制结果")} size="sm" disabled={!output.text} onClick={() => { void copyText(output.text).then(() => toast({ title: tr("已复制"), tone: "success" })) }}><Copy className="size-3.5" /></IconButton>
                  </footer>
                </article>
              )
            })}
          </div>
        ) : null}
      </div>
    </Sheet>
  )
}
