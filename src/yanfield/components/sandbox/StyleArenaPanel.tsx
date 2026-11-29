"use client";

import * as React from "react";
import { Columns2, Copy, CornerDownRight, Play, Send, Square } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Select,
  Spinner,
  Textarea,
  useToast,
  type BadgeTone,
} from "@/components/ui/kit";
import { cancelStyleArenaLane, streamStyleArena } from "@/lib/client/api";
import { handToAssistant } from "@/lib/editor/hand-off";
import type { SelectionInfo } from "@/lib/editor/types";
import { getYanfieldLocale, useT, type Translate } from "@/lib/i18n";
import { copyText } from "@/lib/ui/clipboard";
import type { AiUsage, Chapter, StyleArenaResult, StyleArenaStreamEvent } from "@/lib/types";
import { isAbortError } from "./helpers";

interface StyleArenaPanelProps {
  novelId: string;
  currentChapterId: string | null;
  chapters: Chapter[];
  selection: SelectionInfo;
  flush: () => Promise<void>;
  onHandoff: () => void;
}

interface ArenaStyle {
  id: string;
  label: string;
  instructions: string;
}

type LaneStatus = "pending" | "streaming" | StyleArenaResult["status"];

interface LaneState {
  id: string;
  label: string;
  instructions: string;
  content: string;
  status: LaneStatus;
  error: string;
  provider: string;
  model: string;
  usage?: AiUsage;
}

const DEFAULT_STYLES: ArenaStyle[] = [
  { id: "style-a", label: "文风 A", instructions: "" },
  { id: "style-b", label: "文风 B", instructions: "" },
];

const LANE_STATUS_LABEL: Record<LaneStatus, string> = {
  pending: "等待生成",
  streaming: "生成中",
  complete: "完成",
  error: "失败",
  aborted: "已停止",
  timeout: "超时",
};

function messageOf(error: unknown, tr: Translate): string {
  return error instanceof Error ? tr(error.message) : tr("操作失败，请稍后重试。");
}

function laneTone(status: LaneStatus): BadgeTone {
  if (status === "complete") return "success";
  if (status === "streaming") return "accent";
  if (status === "error" || status === "timeout") return "danger";
  return "default";
}

function displayStyleLabel(label: string, tr: Translate): string {
  return label === "文风 A" || label === "文风 B" ? tr(label) : label;
}

function pendingLanes(styles: ArenaStyle[]): LaneState[] {
  return styles.map((style) => ({
    ...style,
    content: "",
    status: "pending",
    error: "",
    provider: "",
    model: "",
  }));
}

export function StyleArenaPanel({ novelId, currentChapterId, chapters, selection, flush, onHandoff }: StyleArenaPanelProps) {
  const tr = useT();
  const { toast } = useToast();
  const [prompt, setPrompt] = React.useState("");
  const [chapterId, setChapterId] = React.useState<string | null>(currentChapterId);
  const [styles, setStyles] = React.useState<ArenaStyle[]>(DEFAULT_STYLES.map((style) => ({ ...style })));
  const [lanes, setLanes] = React.useState<LaneState[]>(() => pendingLanes(DEFAULT_STYLES));
  const [streaming, setStreaming] = React.useState(false);
  const [runId, setRunId] = React.useState("");
  const [arenaError, setArenaError] = React.useState("");
  const [adoptingId, setAdoptingId] = React.useState<string | null>(null);
  const abortRef = React.useRef<AbortController | null>(null);
  const aliveRef = React.useRef(true);

  React.useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      abortRef.current?.abort();
    };
  }, []);

  React.useEffect(() => {
    if (currentChapterId && chapters.some((chapter) => chapter.id === currentChapterId)) setChapterId(currentChapterId);
  }, [currentChapterId, chapters]);

  const updateStyle = (id: string, patch: Partial<Pick<ArenaStyle, "label" | "instructions">>) => {
    setStyles((current) => current.map((style) => style.id === id ? { ...style, ...patch } : style));
  };

  const appendSelection = () => {
    if (selection.empty) return;
    const separator = prompt.trim() ? "\n\n" : "";
    const combined = `${prompt}${separator}${selection.text}`;
    if (combined.length > 12000) toast({ title: tr("写作要求最多 12000 字，超出部分未加入。"), tone: "error" });
    setPrompt(combined.slice(0, 12000));
  };

  const applyLaneResult = (result: StyleArenaResult) => {
    setLanes((current) => current.map((lane) => lane.id === result.id ? {
      ...lane,
      label: result.label,
      instructions: result.style,
      content: result.content,
      status: result.status,
      error: result.error ?? "",
      provider: result.provider,
      model: result.model,
      usage: result.usage,
    } : lane));
  };

  const markUnfinished = (status: "aborted" | "error", message: string) => {
    setLanes((current) => current.map((lane) => (
      lane.status === "pending" || lane.status === "streaming"
        ? { ...lane, status, error: message }
        : lane
    )));
  };

  async function runArena(): Promise<void> {
    if (streaming) return;
    if (!prompt.trim() || styles.some((style) => !style.instructions.trim())) {
      toast({ title: tr("请填写写作要求和两套文风指令。"), tone: "error" });
      return;
    }
    const requestedStyles = styles.map((style, index) => ({
      ...style,
      label: style.label.trim() || DEFAULT_STYLES[index].label,
      instructions: style.instructions.trim(),
    }));
    const controller = new AbortController();
    abortRef.current = controller;
    setStreaming(true);
    setRunId("");
    setArenaError("");
    setLanes(pendingLanes(requestedStyles));
    try {
      await flush();
      if (!aliveRef.current) return;
      if (controller.signal.aborted) {
        markUnfinished("aborted", tr("竞技已停止"));
        toast({ title: tr("竞技已停止"), tone: "default" });
        return;
      }
      await streamStyleArena({
        novelId,
        chapterId: chapterId || null,
        prompt: prompt.trim(),
        styles: requestedStyles,
        locale: getYanfieldLocale(),
      }, {
        signal: controller.signal,
        onEvent: (event: StyleArenaStreamEvent) => {
          if (!aliveRef.current || controller.signal.aborted) return;
          if (event.type === "arena-start") {
            setRunId(event.runId);
          } else if (event.type === "lane-start") {
            setLanes((current) => current.map((lane) => lane.id === event.id ? { ...lane, status: "streaming" } : lane));
          } else if (event.type === "lane-delta") {
            setLanes((current) => current.map((lane) => lane.id === event.id
              ? { ...lane, content: lane.content + event.text, status: "streaming" }
              : lane));
          } else if (event.type === "lane-end") {
            applyLaneResult(event.result);
          } else if (event.type === "arena-done") {
            setRunId("");
            const byId = new Map(event.results.map((result) => [result.id, result]));
            setLanes((current) => current.map((lane) => {
              const result = byId.get(lane.id);
              return result ? {
                ...lane,
                label: result.label,
                instructions: result.style,
                content: result.content,
                status: result.status,
                error: result.error ?? "",
                provider: result.provider,
                model: result.model,
                usage: result.usage,
              } : lane;
            }));
          } else if (event.type === "error") {
            const message = tr(event.message);
            setArenaError(message);
            markUnfinished("error", message);
          }
        },
      });
    } catch (cause) {
      if (!aliveRef.current) return;
      if (controller.signal.aborted || isAbortError(cause)) {
        markUnfinished("aborted", tr("竞技已停止"));
        toast({ title: tr("竞技已停止"), tone: "default" });
      } else {
        const message = messageOf(cause, tr);
        setArenaError(message);
        markUnfinished("error", message);
        toast({ title: tr("竞技失败"), description: message, tone: "error" });
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      if (aliveRef.current) {
        setStreaming(false);
        setRunId("");
      }
    }
  }

  const stopLane = async (lane: LaneState) => {
    if (!runId || lane.status !== "streaming") return;
    try {
      await cancelStyleArenaLane(runId, lane.id);
    } catch (cause) {
      toast({ title: tr("停止失败"), description: messageOf(cause, tr), tone: "error" });
    }
  };

  const copyLane = async (lane: LaneState) => {
    try {
      await copyText(lane.content);
      toast({ title: tr("结果已复制"), tone: "success" });
    } catch {
      toast({ title: tr("复制失败"), tone: "error" });
    }
  };

  const adoptLane = async (lane: LaneState) => {
    if (!lane.content || lane.status !== "complete" || adoptingId) return;
    setAdoptingId(lane.id);
    try {
      await flush();
      if (!aliveRef.current) return;
      const referenceChapter = chapters.find((chapter) => chapter.id === chapterId);
      handToAssistant({
        reference: chapterId ? { type: "chapter", id: chapterId, label: referenceChapter?.title ?? tr("当前章节") } : null,
        taskId: `style-arena:${lane.id}:${Date.now()}`,
        taskLabel: tr("文风候选"),
        prompt: tr("请审阅以下文风候选，说明其适用场景与可调整之处；先展示方案，不要自动改稿。"),
        scenePackText: [
          `${tr("文风名称")}：${displayStyleLabel(lane.label, tr)}`,
          `${tr("文风指令")}：\n${lane.instructions}`,
          `${tr("候选正文")}：\n${lane.content}`,
        ].join("\n\n"),
        autoSend: false,
      });
      toast({ title: tr("已采用为 Agent 候选；不会自动改稿。"), tone: "success" });
      onHandoff();
    } catch (cause) {
      toast({ title: tr("候选采用失败"), description: messageOf(cause, tr), tone: "error" });
    } finally {
      if (aliveRef.current) setAdoptingId(null);
    }
  };

  const valid = Boolean(prompt.trim() && styles.every((style) => style.instructions.trim()));
  const hasOutput = lanes.some((lane) => lane.content || lane.status !== "pending");

  return (
    <div className="@container/arena min-w-0 space-y-4 p-3 sm:p-4">
      <Card className="space-y-3 p-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="flex items-center gap-2 text-[14px] font-semibold text-ink"><Columns2 className="size-4 text-accent" aria-hidden />{tr("双文风竞技场")}</h3>
            <p className="mt-1 max-w-3xl break-words text-[11.5px] leading-5 text-ink-3">{tr("两路使用同一个对话模型，只改变文风指令；不会自动改稿。")}</p>
          </div>
          <Badge tone="jade">{tr("同一模型")}</Badge>
        </div>

        <div className="grid gap-2.5 @min-[520px]/arena:grid-cols-2">
          <Select
            label={tr("上下文章节")}
            value={chapterId ?? ""}
            disabled={streaming}
            onChange={(event) => setChapterId(event.target.value || null)}
            options={[
              { value: "", label: tr("不关联章节") },
              ...chapters.map((chapter) => ({ value: chapter.id, label: chapter.title })),
            ]}
          />
          <div className="flex items-end">
            <Button size="sm" variant="ghost" icon={<CornerDownRight className="size-3.5" aria-hidden />} disabled={selection.empty || streaming} onClick={appendSelection}>
              {selection.empty ? tr("当前没有编辑器选区") : tr("引用当前选区（{count} 字）", { count: selection.text.length })}
            </Button>
          </div>
        </div>

        <Textarea
          label={tr("写作要求")}
          value={prompt}
          maxLength={12000}
          disabled={streaming}
          className="min-h-28"
          placeholder={tr("描述要生成的片段、场景或改写目标")}
          hint={tr("最多 {count} 字", { count: 12000 })}
          onChange={(event) => setPrompt(event.target.value)}
        />

        <div className="grid min-w-0 gap-3 @min-[560px]/arena:grid-cols-2">
          {styles.map((style, index) => (
            <Card key={style.id} className="min-w-0 space-y-2.5 p-3" padded={false}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-ink-3">{tr("文风 {index}", { index: index + 1 })}</span>
                <Badge tone={index === 0 ? "accent" : "gold"}>{displayStyleLabel(style.label || DEFAULT_STYLES[index].label, tr)}</Badge>
              </div>
              <Textarea
                label={tr("文风名称")}
                value={style.label}
                maxLength={80}
                disabled={streaming}
                className="min-h-10"
                onChange={(event) => updateStyle(style.id, { label: event.target.value })}
              />
              <Textarea
                label={tr("文风指令")}
                value={style.instructions}
                maxLength={4000}
                disabled={streaming}
                className="min-h-28"
                placeholder={index === 0 ? tr("例如：克制、冷峻，多用动作与留白") : tr("例如：浓郁、抒情，重视意象与节奏")}
                onChange={(event) => updateStyle(style.id, { instructions: event.target.value })}
              />
            </Card>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-line pt-3">
          {streaming ? (
            <Button size="sm" variant="danger" icon={<Square className="size-3.5" aria-hidden />} onClick={() => abortRef.current?.abort()}>{tr("停止整场生成")}</Button>
          ) : (
            <Button size="sm" variant="primary" icon={<Play className="size-3.5" aria-hidden />} disabled={!valid} onClick={() => void runArena()}>{tr("开始竞技")}</Button>
          )}
          <span className="break-words text-[10.5px] leading-5 text-ink-3">{tr("这一路失败不影响另一路；可单独复制或采用已完成的一路。")}</span>
        </div>
        {arenaError ? <p role="alert" className="whitespace-pre-wrap break-words rounded-md border border-danger/25 bg-danger/5 px-3 py-2 text-[11.5px] text-danger">{arenaError}</p> : null}
      </Card>

      <section className="min-w-0 space-y-2.5" aria-labelledby="style-arena-results-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h4 id="style-arena-results-title" className="text-[13px] font-semibold text-ink">{tr("双文风结果")}</h4>
            <p className="mt-1 break-words text-[10.5px] leading-5 text-ink-3">{tr("停止会同时中止两路生成。")}</p>
          </div>
          {!hasOutput && !streaming ? <span className="text-[10.5px] text-ink-4">{tr("填写写作要求和两套文风指令后开始，两路会同时流式输出。")}</span> : null}
        </div>

        {!hasOutput && !streaming ? (
          <EmptyState
            icon={<Columns2 className="size-5" />}
            title={tr("还没有竞技结果")}
            description={tr("填写写作要求和两套文风指令后开始，两路会同时流式输出。")}
            className="rounded-lg border border-dashed border-line py-10"
          />
        ) : (
          <div className="grid min-w-0 gap-3 @min-[560px]/arena:grid-cols-2">
            {lanes.map((lane) => (
              <article key={lane.id} className="flex min-h-80 min-w-0 flex-col rounded-lg border border-line bg-surface p-3.5 shadow-xs">
                <header className="flex min-w-0 flex-wrap items-start justify-between gap-2 border-b border-line pb-2.5">
                  <div className="min-w-0">
                    <h5 className="break-words text-[13px] font-semibold text-ink">{displayStyleLabel(lane.label, tr)}</h5>
                    <p className="mt-1 line-clamp-2 break-words text-[10.5px] leading-5 text-ink-3">{lane.instructions || tr("尚未填写文风指令")}</p>
                  </div>
                  <Badge tone={laneTone(lane.status)}>{tr(LANE_STATUS_LABEL[lane.status])}</Badge>
                </header>

                {lane.provider || lane.model ? (
                  <p className="mt-2 break-words font-mono text-[9.5px] text-ink-4">
                    {[lane.provider, lane.model].filter(Boolean).join(" · ")}{lane.usage ? ` · ${lane.usage.totalTokens} tokens` : ""}
                  </p>
                ) : null}

                {lane.error ? <p role="alert" className="mt-2 whitespace-pre-wrap break-words rounded-md border border-danger/20 bg-danger/5 px-2.5 py-2 text-[11px] leading-5 text-danger">{tr(lane.error)}</p> : null}

                <div className="scroll-thin mt-3 min-h-48 flex-1 overflow-y-auto">
                  {lane.content ? (
                    <p className="whitespace-pre-wrap break-words text-[12.5px] leading-7 text-ink-2">{lane.content}</p>
                  ) : lane.status === "streaming" ? (
                    <div className="flex items-center gap-2 text-[11px] text-ink-3"><Spinner size="sm" />{tr("生成中")}</div>
                  ) : (
                    <p className="text-[11.5px] text-ink-4">{tr("等待生成")}</p>
                  )}
                </div>

                <footer className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line pt-2.5">
                  {lane.status === "streaming" ? <Button size="sm" variant="danger" icon={<Square className="size-3.5" aria-hidden />} onClick={() => void stopLane(lane)}>{tr("停止此路")}</Button> : null}
                  <Button size="sm" variant="ghost" icon={<Copy className="size-3.5" aria-hidden />} disabled={!lane.content} onClick={() => void copyLane(lane)}>{tr("复制结果")}</Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={<Send className="size-3.5" aria-hidden />}
                    loading={adoptingId === lane.id}
                    disabled={adoptingId !== null || !lane.content || lane.status !== "complete"}
                    onClick={() => void adoptLane(lane)}
                  >
                    {tr("采用此路")}
                  </Button>
                </footer>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
