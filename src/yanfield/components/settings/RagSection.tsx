"use client";

import * as React from "react";
import { Database, RefreshCw, Search, Sparkles } from "lucide-react";
import { Badge, Button, Card, Input, Spinner, Switch, useToast } from "@/components/ui/kit";
import { apiGet, apiPost } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { AppSettings, Novel, ProviderConfig } from "@/lib/types";

interface RagStatus {
  chunks: number;
  vectors: number;
  models: Array<{ providerId: string; model: string; dimension: number; count: number }>;
  lastIndexedAt: string | null;
}

interface RagMatch {
  chunkId: string;
  chapterId: string;
  chapterTitle: string;
  content: string;
  score: number;
}

export function RagSection({ settings, update }: { settings: AppSettings; update: (patch: Partial<AppSettings>) => void }) {
  const tr = useT();
  const { toast } = useToast();
  const [providers, setProviders] = React.useState<ProviderConfig[]>([]);
  const [novels, setNovels] = React.useState<Novel[]>([]);
  const [novelId, setNovelId] = React.useState("");
  const [status, setStatus] = React.useState<RagStatus | null>(null);
  const [query, setQuery] = React.useState("");
  const [results, setResults] = React.useState<RagMatch[]>([]);
  const [indexing, setIndexing] = React.useState(false);
  const [searching, setSearching] = React.useState(false);
  const rag = settings.rag;

  React.useEffect(() => {
    void apiGet<{ items: ProviderConfig[] }>("/api/providers").then((data) => setProviders(data.items.filter((item) => item.kind === "deepseek" && item.enabled))).catch(() => undefined);
    void apiGet<{ items: Novel[] }>("/api/novels").then((data) => {
      setNovels(data.items);
      setNovelId((current) => current || data.items[0]?.id || "");
    }).catch(() => undefined);
  }, []);

  const loadStatus = React.useCallback(async () => {
    if (!novelId) return;
    try { setStatus(await apiGet<RagStatus>(`/api/ai/rag/status?novelId=${encodeURIComponent(novelId)}`)) } catch { setStatus(null) }
  }, [novelId]);

  React.useEffect(() => { void loadStatus() }, [loadStatus]);

  const rebuild = async () => {
    if (!novelId) return;
    setIndexing(true);
    try {
      const result = await apiPost<{ status: RagStatus; indexedChapters: number; skippedChapters: number }>("/api/ai/rag/index", { novelId });
      setStatus(result.status);
      toast({ title: tr("语义索引已更新"), description: tr("已索引 {chapters} 章，跳过 {skipped} 章", { chapters: result.indexedChapters, skipped: result.skippedChapters }), tone: "success" });
    } catch (cause) {
      toast({ title: tr("语义索引失败"), description: cause instanceof Error ? cause.message : tr("请稍后再试"), tone: "error" });
    } finally {
      setIndexing(false);
    }
  };

  const search = async () => {
    if (!novelId || !query.trim()) return;
    setSearching(true);
    try {
      const result = await apiPost<{ items: RagMatch[] }>("/api/ai/rag/search", { novelId, query: query.trim() });
      setResults(result.items);
    } catch (cause) {
      toast({ title: tr("语义检索失败"), description: cause instanceof Error ? cause.message : tr("请稍后再试"), tone: "error" });
    } finally {
      setSearching(false);
    }
  };

  return (
    <Card className="p-4">
      <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
        <Sparkles className="size-3.5 text-ink-3" aria-hidden />
        {tr("本地 RAG")}
      </h3>
      <p className="mt-1.5 text-[12px] leading-6 text-ink-2">
        {tr("用语义相似度召回前文片段，帮助长篇小说写作。索引时正文分块会发送到你配置的 embedding 服务；不会上传到其他服务。")}
      </p>
      <div className="mt-3 space-y-3">
        <Switch checked={rag.enabled} onChange={(enabled) => update({ rag: { ...rag, enabled } })} label={tr("启用语义检索")} hint={tr("Agent 会自动召回当前章节之前的相关片段")} />
        <div className="grid gap-3 @min-[640px]/settings:grid-cols-2">
          <label className="block text-[11.5px] text-ink-3">
            {tr("Embedding 服务")}
            <select className="mt-1 h-9 w-full rounded-md border border-line bg-surface px-2 text-[12px] text-ink" value={rag.providerId ?? ""} onChange={(event) => update({ rag: { ...rag, providerId: event.target.value || null } })}>
              <option value="">{tr("跟随默认模型服务")}</option>
              {providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.name}</option>)}
            </select>
          </label>
          <Input label={tr("Embedding 模型 ID")} value={rag.model} onChange={(event) => update({ rag: { ...rag, model: event.target.value } })} placeholder="nomic-embed-text" spellCheck={false} />
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="text-[11.5px] text-ink-3">
            {tr("召回条数")}
            <select className="ml-2 h-8 rounded-md border border-line bg-surface px-2 text-[12px] text-ink" value={rag.topK} onChange={(event) => update({ rag: { ...rag, topK: Number(event.target.value) } })}>
              {[3, 6, 10, 20].map((count) => <option key={count} value={count}>{count}</option>)}
            </select>
          </label>
          <Badge tone={rag.enabled ? "jade" : "default"}>{rag.enabled ? tr("已启用") : tr("未启用")}</Badge>
        </div>

        <div className="rounded-md border border-line bg-surface-2/50 p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h4 className="flex items-center gap-1.5 text-[12px] font-medium text-ink"><Database className="size-3.5 text-ink-3" aria-hidden />{tr("作品语义索引")}</h4>
            <select className="h-8 max-w-full rounded-md border border-line bg-surface px-2 text-[11px] text-ink" value={novelId} onChange={(event) => { setNovelId(event.target.value); setResults([]) }}>
              {novels.map((novel) => <option key={novel.id} value={novel.id}>{novel.title}</option>)}
            </select>
          </div>
          <p className="mt-2 text-[10.5px] leading-5 text-ink-3">
            {status ? tr("分块 {chunks} · 向量 {vectors} · 最近索引 {time}", { chunks: status.chunks, vectors: status.vectors, time: status.lastIndexedAt ? new Date(status.lastIndexedAt).toLocaleString() : tr("从未") }) : tr("尚未读取索引状态。")}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" icon={indexing ? <Spinner size="sm" /> : <RefreshCw className="size-3.5" />} loading={indexing} disabled={!novelId || !rag.model.trim()} onClick={() => void rebuild()}>{tr("重建语义索引")}</Button>
          </div>
        </div>

        <div className="flex items-end gap-2">
          <div className="min-w-0 flex-1"><Input label={tr("测试语义检索")} value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") void search() }} placeholder={tr("输入一句自然语言查询")} /></div>
          <Button variant="secondary" size="md" icon={searching ? <Spinner size="sm" /> : <Search className="size-3.5" />} loading={searching} disabled={!query.trim() || !novelId} onClick={() => void search()}>{tr("检索")}</Button>
        </div>
        {results.length ? (
          <ul className="space-y-2">
            {results.map((match) => (
              <li key={match.chunkId} className="rounded-md border border-line bg-surface-2/40 p-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px]"><span className="font-medium text-ink">{match.chapterTitle}</span><span className="font-mono text-ink-3">{match.score.toFixed(3)}</span></div>
                <p className="mt-1 line-clamp-3 text-[11px] leading-5 text-ink-3">{match.content}</p>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Card>
  );
}
