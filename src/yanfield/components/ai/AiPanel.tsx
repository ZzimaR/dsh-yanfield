"use client";
import { copyText } from "@/lib/ui/clipboard";

/**
 * AI 助手面板（编辑器右栏 / 独立 AI 页面共用）
 *
 * 能力：
 * - 会话 Tab（最多 3 个）+ 历史会话 Sheet（新建/删除/打开）
 * - 3 个内置智能体（主编/写作/设定）+ 设置里的自定义智能体选择；旧内置 id 自动回落到主编
 * - 流式对话（/api/ai/chat）、reasoning 折叠、Markdown、消息复制/重试/删除
 * - @ 引用（章节/角色/世界观/伏笔/档案）、模式切换（对话/起草/技能）
 * - 上下文用量条 + 分节开关抽屉（/api/ai/context）
 * - 正文类 action 走逐块 diff 审阅或显式确认，经 EditorBridge 写入正文
 *
 * 独立渲染约定：只依赖 lib 层与 components/ui/kit，不 import components/editor。
 */
import * as React from "react";
import { localizedAgentName } from "@/lib/ai/agent-display";
import Link from "next/link";
import { Check, CircleAlert, MessagesSquare, Plus, Settings2, X } from "lucide-react";
import { DiffReview } from "@/components/diff/DiffReview";
import { TaskModeMenu } from "./TaskModeMenu"
import { DeaiDialog } from "./DeaiDialog"
import { editorShortcut, shortcutError } from "./editor-shortcuts"
import type { TaskMode } from "@/lib/ai/agent/mode"
import { quickRequest } from "@/lib/ai/agent/quick-request"
import { Button, ConfirmDialog, IconButton, Sheet, Tooltip, useToast } from "@/components/ui/kit";
import { openSettingsDialog } from "@/components/settings/open";
import { apiGet, apiPatch, notifyDataChanged, streamAiAgent, useApi, useDataChanged } from "@/lib/client/api";
import { ApiError } from "@/lib/client/api";
import { textToInsertHtml, useEditorBridge } from "@/lib/editor/bridge";
import { chapterPosition } from "@/lib/editor/chapter-label";
import { HAND_OFF_EVENT, takeHandOff, type HandOffDetail } from "@/lib/editor/hand-off";
import type {
  AgentId,
  AiAction,
  AppSettings,
  ChatSession,
  ContextConfig,
  DashboardStats,
  ProviderConfig,
} from "@/lib/types";
import { useMediaQuery } from "@/lib/ui/hooks";
import { readSession, writeSession } from "@/lib/ui/session-cache";
import { cn } from "@/lib/ui/cn";
import { useT } from "@/lib/i18n";
import { ActionReview } from "./ActionReview";
import { ChatComposer } from "./ChatComposer";
import { CodexProposal } from "./CodexProposal";
import { UsageIndicator, ContextStatus } from "./UsageIndicator";
import { BalanceIndicator } from "./BalanceIndicator";
import { ChatHistorySheet } from "./ChatHistorySheet";
import { ChatMessageView } from "./ChatMessageView";
import { ContextDrawer } from "./ContextDrawer";
import { useContextPreview } from "./ContextMeter";
import { isChapterOperation, type AgentRequest, type AgentRun } from "@/lib/ai/agent/types";
import { formatAgentReply } from "@/lib/ai/agent/reply";
import { broadcastRun, requestAutoReview } from "@/lib/ai/agent/client";
import { ModelPicker } from "./ModelPicker";
import { WritingPreferences } from "./WritingPreferences"
import { NotebookPen } from "lucide-react"
import { WelcomePanel } from "./WelcomePanel";
import { MAX_SESSION_TABS, useAiChat } from "./use-ai-chat";
import type { AgentRequestContext, MentionRef, PanelMode, PendingAction, UIMessage } from "./types";
import {
  ACTION_LABEL,
  AGENT_TINT_CLASS,
  actionToHtml,
  agentInitial,
  createContextConfig,
  extractActionText,
  isBodyAction,
  listAgents,
  resolveAgent,
} from "./utils";
import { describeModelTarget, withContextBudget } from "./model-info";
import { humanizeAiError } from "./errors";
import { SKILL_OPTIONS } from "./skills";
import { applyStyleToInstruction, readStyleFromInstruction } from "./styles";

const EMPTY_MENTIONS: MentionRef[] = [];
const KNOWN_AGENT_IDS: AgentId[] = [
  "supervisor", "blueprint", "writer", "archivist", "critic", "setting", "consistency", "structure", "custom",
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function isContextConfig(value: unknown): value is ContextConfig {
  if (!isRecord(value)) return false;
  return typeof value.includeNovelOutline === "boolean"
    && typeof value.includeVolumeOutline === "boolean"
    && typeof value.includeChapterBlueprint === "boolean"
    && typeof value.includeChapterSummaries === "number"
    && (value.chapterSummaryMode === "summary" || value.chapterSummaryMode === "tail")
    && typeof value.includeArchives === "boolean"
    && typeof value.archiveDepth === "number"
    && typeof value.includeCharacters === "boolean"
    && (value.characterDetail === "brief" || value.characterDetail === "standard" || value.characterDetail === "full")
    && typeof value.includeWorld === "boolean"
    && typeof value.includeForeshadows === "boolean"
    && typeof value.includeStyleGuide === "boolean"
    && typeof value.includeSelection === "boolean"
    && typeof value.customInstruction === "string"
    && typeof value.contextBudget === "number"
    && typeof value.maxTokens === "number";
}

function readAgentRequestContext(message: UIMessage): AgentRequestContext | undefined {
  const action = message.actions.find((item) => item.type === "agent-run");
  if (!action || !isRecord(action.payload) || !isRecord(action.payload.requestContext)) return undefined;
  const value = action.payload.requestContext;
  if (
    typeof value.agentId !== "string"
    || !KNOWN_AGENT_IDS.includes(value.agentId as AgentId)
    || !(typeof value.chapterId === "string" || value.chapterId === null)
    || !isContextConfig(value.context)
    || !Array.isArray(value.mentions)
  ) return undefined;
  const mentions = value.mentions.filter((item): item is MentionRef => isRecord(item)
    && ["character", "world", "location", "chapter", "archive", "foreshadow"].includes(String(item.type))
    && typeof item.id === "string"
    && typeof item.label === "string");
  const snapshotValue = value.snapshot;
  let snapshot: AgentRequestContext["snapshot"];
  if (
    isRecord(snapshotValue)
    && ["world", "character", "location", "foreshadow"].includes(String(snapshotValue.kind))
    && (typeof snapshotValue.id === "string" || snapshotValue.id === null)
    && isRecord(snapshotValue.fields)
  ) {
    snapshot = {
      kind: snapshotValue.kind as NonNullable<AgentRequestContext["snapshot"]>["kind"],
      id: snapshotValue.id,
      fields: snapshotValue.fields,
    };
  }
  return {
    agentId: value.agentId as AgentId,
    quick: value.taskMode === "quick",
    chapterId: value.chapterId,
    context: value.context,
    mentions,
    selection: typeof value.selection === "string" ? value.selection : undefined,
    snapshot,
  };
}

export interface AiPanelProps {
  novelId: string;
  /** 当前章节；独立 AI 页面等无章节场景可省略 */
  chapterId?: string | null;
  chapterTitle?: string | null;
  defaultAgentId?: AgentId;
  /** 提供时显示关闭按钮；移动端自动全屏 */
  onClose?: () => void;
  className?: string;
}

type ComposerTarget =
  | { kind: "revision"; chapterId: string; updatedAt: string; title: string }
  | { kind: "candidate"; runId: string }
  | { kind: "operation"; operation: NonNullable<AgentRequest["chapterOperation"]> };

interface ComposerTask {
  id: string
  label: string
  snapshot?: HandOffDetail["snapshot"]
  selection?: string
  targetChapterId?: string
}

interface ComposerDraft {
  text: string;
  target?: ComposerTarget | null;
}

function readComposerDraft(key: string): ComposerDraft | undefined {
  try {
    const raw = window.sessionStorage.getItem(key);
    const value = raw ? JSON.parse(raw) as ComposerDraft & { continuation?: { runId: string } } : undefined;
    if (typeof value?.text !== "string") return;
    const target = value.target ?? (value.continuation ? { kind: "candidate" as const, runId: value.continuation.runId } : null);
    return { text: value.text, target };
  } catch {
    return;
  }
}

interface DiffState {
  beforeHtml: string;
  afterHtml: string;
  action: AiAction;
}

export function AiPanel({
  novelId,
  chapterId,
  chapterTitle,
  defaultAgentId = "supervisor",
  onClose,
  className,
}: AiPanelProps) {
  const bridge = useEditorBridge();
  const { toast } = useToast();
  const tr = useT();
  const [preferencesOpen, setPreferencesOpen] = React.useState(false)
  const displayedChapterNumber = chapterPosition(bridge?.chapterIds ?? [], chapterId);
  const isMobile = useMediaQuery("(max-width: 767px)");

  const chat = useAiChat({ novelId, chapterId: chapterId ?? null, defaultAgentId });
  const chatRef = React.useRef(chat);
  chatRef.current = chat;
  const { data: settings, refresh: refreshSettings, setData: setSettingsData } = useApi<AppSettings>("/api/settings");
  const statsApi = useApi<DashboardStats>("/api/stats");
  const wasStreaming = React.useRef(false);
  const { data: providers, refresh: refreshProviders } = useApi<{ items: ProviderConfig[] }>("/api/providers");
  useDataChanged(refreshSettings, ["settings"]);
  useDataChanged(refreshProviders, ["providers"]);
  const agents = React.useMemo(() => listAgents(settings), [settings]);
  /** 只有一个智能体时隐藏选择器（内置已精简到 3 个，通常仍会显示） */
  const hasAgentChoice = agents.length > 1;
  // @ 引用与草稿一样属于「手头没发出去的东西」，切走再切回不该丢
  const mentionsKey = `ai-panel:${novelId}:mentions`;
  const [mentionMap, setMentionMap] = React.useState<Record<string, MentionRef[]>>(
    () => readSession<Record<string, MentionRef[]>>(mentionsKey) ?? {},
  );
  React.useEffect(() => {
    writeSession(mentionsKey, mentionMap);
  }, [mentionsKey, mentionMap]);
  const activeKey = chat.activeKey;
  const modesKey = `ai-panel:${novelId}:modes`
  const [taskModes, setTaskModes] = React.useState<Record<string, TaskMode>>(() => readSession(modesKey) ?? {})
  React.useEffect(() => { writeSession(modesKey, taskModes) }, [modesKey, taskModes])
  const taskMode = taskModes[activeKey] ?? "auto"
  const quick = taskMode === "quick"
  const mentions = mentionMap[activeKey] ?? EMPTY_MENTIONS;
  const activeAgent = React.useMemo(
    () => resolveAgent(chat.activeTab.agentId, settings),
    [chat.activeTab.agentId, settings],
  );

  // 历史会话可能带着已精简掉的旧智能体 id：等设置加载完统一回落到主编，
  // 避免恢复会话后新建服务端会话时被白名单拒绝。
  const activeAgentId = chat.activeTab.agentId;
  React.useEffect(() => {
    if (settings === undefined) return;
    if (agents.some((agent) => agent.id === activeAgentId)) return;
    chat.setAgent("supervisor");
  }, [activeAgentId, agents, chat.setAgent, settings]);

  React.useEffect(() => {
    if (wasStreaming.current && !chat.streaming) void statsApi.refresh();
    wasStreaming.current = chat.streaming;
  }, [chat.streaming, statsApi.refresh]);

  // Follow new defaults in the open editor, keeping explicit per-task overrides.
  const [contextConfig, setContextConfig] = React.useState<ContextConfig>(() => createContextConfig(null));
  const previousDefaults = React.useRef(createContextConfig(null))
  React.useEffect(() => {
    if (!settings) return
    const before = previousDefaults.current
    const next = createContextConfig(settings)
    previousDefaults.current = next
    setContextConfig(current => {
      const overrides = Object.entries(current).filter(([key, value]) => value !== before[key as keyof ContextConfig])
      return { ...next, ...Object.fromEntries(overrides) }
    })
  }, [settings]);
  const getContextSelection = React.useCallback(
    () => bridge?.getSelectionText().trim() ?? "",
    [bridge],
  );
  const preview = useContextPreview({
    enabled: !quick,
    novelId,
    chapterId: chapterId ?? null,
    config: contextConfig,
    getSelection: getContextSelection,
    mentions,
  });
  const openContextPreview = React.useCallback(() => {
    preview.refresh();
    setContextOpen(true);
  }, [preview.refresh]);

  /** 预算：以 ContextConfig.contextBudget 为唯一来源（0=不限制），随请求传给服务端 */
  const budget = contextConfig.contextBudget;

  /** 保存预算到 settings.defaultContext（接口暂未支持时降级为仅本次会话生效） */
  const handleBudgetChange = React.useCallback(
    async (next: number) => {
      setContextConfig((prev) => withContextBudget(prev, next));
      try {
        const updated = await apiPatch<AppSettings>("/api/settings", {
          defaultContext: { contextBudget: next },
        });
        setSettingsData(updated);
        // 后端若尚未合并 contextBudget 会静默忽略：明确提示「仅本次会话生效」，避免误以为已保存
        if (Number(updated?.defaultContext?.contextBudget) !== next) {
          toast({
            title: tr("预算已在本会话生效"),
            description: tr("默认预算暂未写入设置，刷新后会恢复原值。"),
            tone: "default",
          });
        }
      } catch (error) {
        // 400 = 设置接口尚未识别 contextBudget：静默降级，预算仍然随本次请求生效
        if (error instanceof ApiError && error.status === 400) return;
        const info = humanizeAiError(error, {
          status: error instanceof ApiError ? error.status : undefined,
        });
        toast({ title: tr("默认预算保存失败"), description: info.title, tone: "error" });
      }
    },
    [setSettingsData, toast, tr],
  );

  /* ---------------- 文风偏好（写入 ContextConfig.customInstruction） ---------------- */

  const style = React.useMemo(
    () => readStyleFromInstruction(contextConfig.customInstruction),
    [contextConfig.customInstruction],
  );

  const handleStyleChange = React.useCallback(
    (next: string | null) => {
      setContextConfig((prev) => ({
        ...prev,
        customInstruction: applyStyleToInstruction(prev.customInstruction, next),
      }));
      toast({
        title: next ? tr("文风：{style}", { style: tr(next) }) : tr("已清除文风"),
        description: next ? tr("会随之后每次对话请求一起发送给模型。") : tr("之后的对话不再携带文风偏好。"),
        tone: "default",
      });
    },
    [toast, tr],
  );

  // 每个会话 Tab 独立的草稿与引用（草稿随面板快照一起恢复，没发出去的字不会因为切走而丢）
  const draftsKey = `ai-panel:${novelId}:drafts`;
  const [drafts, setDrafts] = React.useState<Record<string, string>>(
    () => readSession<Record<string, string>>(draftsKey) ?? {},
  );
  React.useEffect(() => {
    writeSession(draftsKey, drafts);
  }, [draftsKey, drafts]);
  const [referenceSnapshots,setReferenceSnapshots]=React.useState<Record<string,HandOffDetail["snapshot"]>>({});
  const setTaskMode = (value: TaskMode) => setTaskModes(prev => ({ ...prev, [activeKey]: value }))
  const [mode, setMode] = React.useState<PanelMode>("chat");
  const [focusSignal, setFocusSignal] = React.useState(0);
  const [tasks, setTasks] = React.useState<Record<string, ComposerTask | null>>({})
  const task = tasks[activeKey]
  const setTask = React.useCallback((next: ComposerTask | null) => {
    setTasks(previous => ({ ...previous, [activeKey]: next }))
  }, [activeKey])
  const sendingRef=React.useRef(false);
  const [preparing,setPreparing]=React.useState(false);
  const activeTabKeyRef=React.useRef(chat.activeKey);activeTabKeyRef.current=chat.activeKey;
  const codexAbortRef = React.useRef<AbortController | null>(null);
  const editAbortRef = React.useRef<AbortController | null>(null);
  const agentRunIdRef = React.useRef(0);
  const [targets, setTargets] = React.useState<Record<string, ComposerTarget | null>>({});
  const agentRunTabKeyRef = React.useRef<string | null>(null);
  React.useEffect(
    () => {
      setPreparing(false);
      return () => {
        agentRunIdRef.current += 1;
        codexAbortRef.current?.abort();
        editAbortRef.current?.abort();
        chat.stop();
        sendingRef.current = false;
      };
    },
    [novelId, chat.stop],
  );
  const [historyOpen, setHistoryOpen] = React.useState(false);
  const [contextOpen, setContextOpen] = React.useState(false);
  const [agentSheetOpen, setAgentSheetOpen] = React.useState(false);
  const [pendingAction, setPendingAction] = React.useState<PendingAction | null>(null);
  const [diffState, setDiffState] = React.useState<DiffState | null>(null);

  const draftStorageKey = chat.activeTab.sessionId ? `${draftsKey}:${chat.activeTab.sessionId}` : undefined;
  const persistedDraft = draftStorageKey ? readComposerDraft(draftStorageKey) : undefined;
  const draft = drafts[activeKey] ?? persistedDraft?.text ?? "";
  const composerTarget = activeKey in targets ? targets[activeKey] : persistedDraft?.target;
  React.useEffect(() => {
    if (!draftStorageKey || (drafts[activeKey] === undefined && !(activeKey in targets))) return;
    try {
      if (draft || composerTarget) window.sessionStorage.setItem(draftStorageKey, JSON.stringify({ text: draft, target: composerTarget }));
      else window.sessionStorage.removeItem(draftStorageKey);
    } catch {
      // Keep the current conversation draft in memory when storage is unavailable.
    }
  }, [activeKey, draft, drafts, draftStorageKey, targets, composerTarget]);

  const setDraft = React.useCallback(
    (value: string) => setDrafts((prev) => ({ ...prev, [activeKey]: value })),
    [activeKey],
  );
  const setMentions = React.useCallback(
    (next: MentionRef[]) => setMentionMap((prev) => ({ ...prev, [activeKey]: next })),
    [activeKey],
  );

  /** 点击技能卡片：把示例指令填入当前草稿并聚焦输入框（由作者确认后发送） */
  const handlePickSkill = React.useCallback(
    (prompt: string, attachChapter: boolean, preset?: "continue") => {
      // Suggestions appended to an existing request must not change its scope.
      if (preset && chapterId && !draft.trim() && !composerTarget && !task && (taskMode === "auto" || taskMode === "draft")) {
        setTask({ id: "shortcut-" + preset, label: "接着写", targetChapterId: chapterId })
      }
      if (attachChapter && chapterId) {
        setMentionMap(previous => {
          const items = previous[activeKey] ?? []
          if (items.some(item => item.type === "chapter" && item.id === chapterId)) return previous
          return { ...previous, [activeKey]: [...items, { type: "chapter", id: chapterId, label: chapterTitle || tr("未命名章节") }] }
        })
      }
      setDrafts((prev) => {
        const current = prev[activeKey] ?? draft
        if (current.split("\n").includes(prompt)) return prev
        return { ...prev, [activeKey]: current.trim() ? current + "\n" + prompt : prompt }
      })
      // 从「技能」mode 里选完技能后回到「对话」，避免输入框一直停在技能列表
      setMode("chat");
      setFocusSignal((value) => value + 1);
    },
    [activeKey, draft, chapterId, chapterTitle, tr, composerTarget, task, taskMode, setTask],
  );

  /** 「编辑人设」：打开设置里的「智能体」分组。 */
  const handleOpenAgentSettings = React.useCallback(() => {
    setAgentSheetOpen(false);
    openSettingsDialog("agents");
  }, []);

  const [pendingDeai, setPendingDeai] = React.useState<{
    text: string
    shortcut?: HandOffDetail
    selection: string
    from?: number
  }>()
  React.useEffect(() => setPendingDeai(undefined), [activeKey, chapterId])
  const [pendingRevision, setPendingRevision] = React.useState<HandOffDetail>()
  const prepareRevision = React.useCallback((detail: HandOffDetail) => {
    if (!detail.revision) return
    const { chapterId, updatedAt, title } = detail.revision
    setTargets(prev => ({ ...prev, [activeKey]: { kind: "revision", chapterId, updatedAt, title } }))
    setDraft(detail.prompt)
    setMentions(detail.reference ? [detail.reference] : [])
    setReferenceSnapshots(prev => ({ ...prev, [activeKey]: undefined }))
    setTask(null)
    setPendingRevision(undefined)
    setMode("chat")
    setFocusSignal(value => value + 1)
  }, [activeKey, setDraft, setMentions, setTask])

  React.useEffect(() => setPendingRevision(undefined), [activeKey])

  React.useEffect(() => {
    const apply = () => {
      const detail: HandOffDetail | null = takeHandOff();
      if (!detail) return;
      if (quick) {
        toast({ title: tr("请先切回智能协作再操作作品。"), tone: "error" })
        return
      }
      if (detail.autoSend) {
        // Send the editor action in its originating chat, leaving the composer's draft intact.
        void sendAgentRef.current(detail.prompt, undefined, null, false, undefined, detail)
        return
      }
      if (detail.audit) {
        if (chatRef.current.streaming || sendingRef.current) {
          toast({ title: tr("任务仍在运行"), tone: "error" })
          return
        }
        void sendAgentRef.current(detail.prompt, undefined, null, false, detail.audit)
        return
      }
      if (detail.revision) {
        if (draft.trim()) setPendingRevision(detail)
        else prepareRevision(detail)
        return
      }
      if(detail.referenceOnly) {
        if (detail.prompt) {
          setDrafts(prev => ({ ...prev, [activeKey]: [prev[activeKey] ?? draft, detail.prompt].filter(Boolean).join("\n") }))
        }
        setReferenceSnapshots(prev=>({...prev,[activeKey]:detail.snapshot}));
        setMentionMap(prev=>({...prev,[activeKey]:detail.reference?[...(prev[activeKey]??[]).filter(m=>m.type!==detail.reference!.type||m.id!==detail.reference!.id),detail.reference]:prev[activeKey]??[]}));
        setTask(detail.reference?null:{id:detail.taskId,label:detail.taskLabel,snapshot:detail.snapshot});
      } else {
        setDrafts(prev=>({...prev,[activeKey]:detail.prompt}));
        setMentionMap(prev=>({...prev,[activeKey]:detail.reference?[detail.reference]:[]}));
        setReferenceSnapshots(prev=>({...prev,[activeKey]:undefined}));
        setTask({id:detail.taskId,label:detail.taskLabel,snapshot:detail.snapshot,selection:detail.selection,targetChapterId:detail.reference?.type==="chapter"?detail.reference.id:undefined});
      }
      setFocusSignal((value) => value + 1);
    };
    apply();
    window.addEventListener(HAND_OFF_EVENT, apply);
    return () => window.removeEventListener(HAND_OFF_EVENT, apply);
  }, [activeKey, draft, prepareRevision, quick, toast, tr]);
  React.useEffect(() => {
    const focusComposer = () => setFocusSignal((value) => value + 1);
    window.addEventListener("yanfield:editor-focus-ai", focusComposer);
    return () => window.removeEventListener("yanfield:editor-focus-ai", focusComposer);
  }, []);

  const scrollRef = React.useRef<HTMLDivElement | null>(null);
  const followingRef = React.useRef(true);
  const lastScrollTop = React.useRef(0);
  const [hasNewProgress,setHasNewProgress] = React.useState(false);
  // Closing a disclosure can bring the bottom back into view without
  // moving scrollTop. Use the same geometry for resize and scroll events.
  const syncScrollPosition = React.useCallback((element: HTMLDivElement) => {
    const bottom = Math.max(0, element.scrollHeight - element.clientHeight);
    const top = Math.max(0, Math.min(bottom, element.scrollTop));
    const previous = Math.min(bottom, lastScrollTop.current);
    lastScrollTop.current = top;
    // Compare with the latest valid position so collapsing a block does not look like scrolling up.
    if (top < previous - 1 && bottom - top > 2) followingRef.current = false;
    else if (bottom - top <= 2) {
      followingRef.current = true;
      setHasNewProgress(false);
    }
  }, []);
  const scrollToLatest = React.useCallback(() => {
    const element = scrollRef.current;
    if (!element) return;
    element.scrollTop = element.scrollHeight;
    lastScrollTop.current = element.scrollTop;
  },[]);
  const followLatest = React.useCallback(() => {
    followingRef.current = true;
    setHasNewProgress(false);
    scrollToLatest();
  }, [scrollToLatest]);
  React.useLayoutEffect(()=>{
    // 空对话从第一条建议开始显示。
    const element=scrollRef.current;
    if(chat.activeTab.messages.length===0){
      followingRef.current=true;setHasNewProgress(false);
      if(element)element.scrollTop=0;
      lastScrollTop.current = 0;
      return;
    }
    followLatest();
  },[activeKey,followLatest]);
  React.useLayoutEffect(()=>{
    if(chat.activeTab.messages.length===0){
      followingRef.current=true;setHasNewProgress(false);
      const element=scrollRef.current;if(element)element.scrollTop=0;
      lastScrollTop.current = 0;
      return;
    }
    if (followingRef.current) scrollToLatest()
    else setHasNewProgress(true)
  },[chat.activeTab.messages,scrollToLatest]);
  React.useEffect(()=>{
    const viewport = scrollRef.current
    const content = viewport?.firstElementChild
    if(!viewport || !content || chat.activeTab.messages.length===0 || typeof ResizeObserver==="undefined")return;
    const observer=new ResizeObserver(()=>{
      if(followingRef.current)scrollToLatest();
      else syncScrollPosition(viewport);
    });
    observer.observe(viewport)
    observer.observe(content)
    return () => observer.disconnect()
  },[activeKey,chat.activeTab.messages.length,scrollToLatest,syncScrollPosition]);

  /** 当前实际会用的 Provider / 模型（后端 resolveTarget 规则推导，用于顶栏展示与无模型引导） */
  const target = React.useMemo(
    () => describeModelTarget(settings, providers?.items, "chat"),
    [settings, providers],
  );
  const noProvider = Boolean(settings) && providers !== undefined && (!target || !target.ready);
  /** 当前对话实际生效的 Provider：余额按钮只对 DeepSeek 官方服务显示。 */
  const activeProvider = React.useMemo(
    () => providers?.items.find((provider) => provider.id === target?.providerId) ?? null,
    [providers, target],
  );

  /* ---------------- 发送 / 快捷提问 / 重试 ---------------- */

  const sendAgent = React.useCallback(async (text: string, retryMessage?: UIMessage, target?: ComposerTarget | null, failedOnly = false,
    audit?: AgentRequest["audit"], shortcut?: HandOffDetail, deaiLevel?: AgentRequest["deaiLevel"]) => {
    const savedRequest = retryMessage ? readAgentRequestContext(retryMessage) : undefined
    const quickTurn = taskMode === "quick" || savedRequest?.quick
    if (quickTurn && (retryMessage ? !savedRequest?.quick : target || shortcut || audit || task || mentions.length)) {
      toast({ title: tr("请先切回智能协作再操作作品。"), tone: "error" })
      return
    }
    const selectionTask = !shortcut && !retryMessage && !target && !audit && task?.id === "shortcut-deai" ? task : undefined
    if (selectionTask && (selectionTask.targetChapterId !== bridge?.getChapterId?.() ||
      selectionTask.selection !== bridge?.getSelectionText().trim())) {
      toast({ title: tr("选区已变化或无法定位，请重新选择正文"), tone: "error" })
      return
    }
    const actionToCheck = shortcut ?? (selectionTask && { taskId: selectionTask.id, selection: selectionTask.selection })
    if (actionToCheck) {
      const error = shortcutError(actionToCheck, taskMode, contextConfig, chat.streaming || sendingRef.current)
      if (error) {
        toast({ title: error, tone: "error" })
        return
      }
    }
    if (!text.trim() || chat.streaming || sendingRef.current) return;
    if (actionToCheck?.taskId === "shortcut-deai" && actionToCheck.selection && !deaiLevel) {
      setPendingDeai({ text, shortcut, selection: actionToCheck.selection, from: bridge?.getSelectionRange?.()?.from })
      return
    }
    const runId = ++agentRunIdRef.current;
    sendingRef.current=true;setPreparing(true);
    const originalKey=chat.activeKey;
    const requestTask = shortcut ? {
      id: shortcut.taskId, selection: shortcut.selection, snapshot: shortcut.snapshot,
      targetChapterId: shortcut.reference?.type === "chapter" ? shortcut.reference.id : undefined,
    } : target || audit ? null : task
    const revision = target?.kind === "revision" ? { chapterId: target.chapterId, updatedAt: target.updatedAt } : undefined
    const requestContext: AgentRequestContext = {
      agentId: savedRequest?.agentId ?? chat.activeTab.agentId,
      chapterId: retryMessage ? (savedRequest ? savedRequest.chapterId : chapterId ?? null) : (requestTask?.targetChapterId || chapterId || null),
      context: savedRequest?.context ?? contextConfig,
      mentions: retryMessage ? (savedRequest?.mentions ?? []) : shortcut ? (shortcut.reference ? [shortcut.reference] : []) : [...mentions],
      selection: quickTurn ? undefined : retryMessage
        ? savedRequest?.selection
        : contextConfig.includeSelection
          ? (requestTask ? requestTask.selection : bridge?.getSelectionText().trim() || undefined)
          : undefined,
      snapshot: retryMessage ? savedRequest?.snapshot : undefined,
    };
    if (revision || audit) {
      requestContext.chapterId = revision?.chapterId ?? audit!.lastId
      if (audit) requestContext.mentions = []
      requestContext.selection = undefined
    }
    const selection = requestContext.selection
    const writingPreset = retryMessage || revision || audit ? undefined : /^shortcut-(continue|expand|polish|deai)$/.exec(requestTask?.id ?? "")?.[1] as AgentRequest["writingPreset"];
    const range = !retryMessage && selection && selection === bridge?.getSelectionText().trim()
      && bridge?.getChapterId?.() === requestContext.chapterId ? bridge.getSelectionRange?.() : undefined;
    const selectionReference = range ? { ...range, chapterTitle: chapterTitle ?? "" } : undefined;
    // Persist unsaved writing before the agent reads the chapter; a failed save leaves the input intact.
    try { if (!quickTurn) await bridge?.flush?.(); } catch (error) {
      if (runId === agentRunIdRef.current) {
        sendingRef.current=false;
        setPreparing(false);
        toast({ title: tr("保存失败"), description: error instanceof Error ? error.message : undefined, tone: "error" });
      }
      return;
    }
    if (runId !== agentRunIdRef.current) return;
    const historyMessages = retryMessage ? chat.activeTab.messages.slice(0, Math.max(0, chat.activeTab.messages.findIndex(m=>m.id===retryMessage.id)-1)) : chat.activeTab.messages;
    const history = quickTurn ? [] : historyMessages.filter(m=>m.status!=="streaming").slice(-30).map(m=>({role:m.role,content:m.content.slice(0,100000)}));
    const previous = [...(retryMessage ? [retryMessage] : chat.activeTab.messages)].reverse().flatMap(m=>m.actions).find(a=>a.type==="agent-run");
    const lastRunId = previous && typeof previous.payload==="object" && previous.payload ? (previous.payload as {runId?:string}).runId : undefined;
    const candidate = !retryMessage && target?.kind === "candidate" ? target : undefined;
    const continuesCandidate = Boolean(candidate);
    const previousRunId = candidate?.runId ?? lastRunId;
    const chapterOperation = !retryMessage && target?.kind === "operation" ? target.operation : undefined;
    const references=requestContext.mentions;
    const attached=shortcut ? undefined : referenceSnapshots[originalKey];
    const snapshot=requestContext.snapshot ?? (retryMessage ? undefined : requestTask?.snapshot ?? (attached&&(!attached.id||references.some(m=>m.type===attached.kind&&m.id===attached.id))?attached:undefined));
    requestContext.snapshot=revision || audit ? undefined : snapshot;
    const sessionId=await chat.prepareSession();
    if (runId !== agentRunIdRef.current) return;
    if(activeTabKeyRef.current!==originalKey){sendingRef.current=false;setPreparing(false);return;}
    const assistantId=chat.beginExchange(text, retryMessage?.id, selection ? {
      id: String(runId), type: "selection-reference", label: "引用正文", payload: { text: selection, reference: selectionReference }, applied: false,
    } : undefined);
    setPreparing(false);
    const controller=new AbortController();
    editAbortRef.current=controller;
    agentRunTabKeyRef.current=originalKey;
    if (!retryMessage && !audit && !shortcut) {
      setTargets(prev => ({ ...prev, [originalKey]: null }));
      setDraft("");setMentions([]);setTask(null);setReferenceSnapshots(prev=>({...prev,[originalKey]:undefined}));
    }
    let currentRun:AgentRun|undefined;
    let restoredRetry = false;
    const restorePreviousReply = (saved?: AgentRun) => {
      if (!retryMessage || restoredRetry) return;
      restoredRetry = true;
      if (saved) broadcastRun(saved);
      chat.patchExchange(assistantId, { ...retryMessage, agentRun: saved ?? retryMessage.agentRun });
      toast({ title: tr("重新生成未替换原回复"), description: currentRun?.error ? tr(currentRun.error) : undefined, tone: "default" });
    };
    let agentThought: UIMessage["agentThought"];
    let agentReply = "";
    let action:AiAction|undefined;
    const receiveRun = (run: AgentRun) => {
      const newlyReady = run.status === "ready" && currentRun?.status !== "ready";
      currentRun = run;
      if (newlyReady && activeTabKeyRef.current === originalKey &&
        run.changes.some(change => change.kind === "chapter" && !isChapterOperation(change) && change.state === "pending")) {
        // React can batch the running and ready snapshots into the same render.
        requestAutoReview(run);
      }
    };
    try {
      await streamAiAgent(quickTurn ? quickRequest({
        novelId, sessionId: sessionId || undefined, message: text, context: requestContext.context,
        retryRunId: retryMessage ? previousRunId : undefined,
      }) : {revision,audit,taskMode:audit ? "review" : revision ? "revise" : taskMode,novelId,chapterId:requestContext.chapterId,sessionId:sessionId||undefined,agentId:requestContext.agentId,message:text,snapshot:requestContext.snapshot,history:audit || revision ? [] : history,previousRunId:revision ? undefined : previousRunId,retryFailed:failedOnly || undefined,retryRunId:retryMessage ? previousRunId : undefined,continuesCandidate,selection,selectionReference,mentions:references,context:requestContext.context,writingPreset,deaiLevel,chapterOperation}, {
        signal:controller.signal,
        onEvent:event=>{
          if (runId !== agentRunIdRef.current) return;
          if(event.type==="meta") chat.patchExchange(assistantId,{provider:event.provider,model:event.model});
          if(event.type==="action") {
            const payload=isRecord(event.action.payload)?event.action.payload:{};
            action={...event.action,payload:{...payload,requestContext:payload.requestContext??requestContext}};
            chat.patchExchange(assistantId,{actions:[action]});
          }
          if(event.type==="agent") {
            receiveRun(event.run);
            agentThought=undefined;
            agentReply = "";
            chat.patchExchange(assistantId,{agentRun:event.run,agentThought,agentReply,content:event.run.summary||(event.run.status==="running"?tr("正在处理任务"):""),status:event.run.status==="running"?"streaming":event.run.status==="error"?"error":event.run.status==="aborted"?"aborted":"complete",error:event.run.error,usage:event.run.usage});
          }
          if (event.type === "agent-retired") event.runs.forEach(broadcastRun);
          if (event.type === "agent-retry-restored") restorePreviousReply(event.run);
          if (event.type === "agent-thinking" && currentRun) {
            const { phase, thought } = event;
            if (phase === "end") {
              agentThought = undefined;
              if (thought.text.trim()) currentRun = { ...currentRun, thoughts: [...(currentRun.thoughts ?? []), thought] };
              chat.patchExchange(assistantId, { agentRun: currentRun, agentThought });
            } else {
              const text = agentThought?.id === thought.id ? agentThought.text + thought.text : thought.text;
              agentThought = { ...thought, text };
              if (phase === "start") agentReply = "";
              chat.patchExchange(assistantId, { agentThought, agentReply });
            }
          }
          if (event.type === "delta") {
            agentReply += event.text;
            chat.patchExchange(assistantId, { agentReply });
          }
          if(event.type==="agent-preview" && currentRun) {
            currentRun={...currentRun,preview:currentRun.preview+event.text};
            chat.patchExchange(assistantId,{agentRun:currentRun});
          }
          if(event.type==="error") chat.patchExchange(assistantId,{agentThought:undefined,agentReply:"",status:"error",error:event.message,content:currentRun?.summary||tr("任务未完成")});
          if(event.type==="done" && !restoredRetry) chat.patchExchange(assistantId,{usage:event.usage});
        },
      });
    } catch(e) {
      if (runId === agentRunIdRef.current) {
        const aborted=controller.signal.aborted;
        const content=aborted && !currentRun?.answering?"":currentRun?.summary||tr("任务未完成");
        const error=aborted
          ? currentRun?.changes.some(change=>change.state==="pending")?tr("已停止，完成的候选已保留"):tr("已停止")
          : e instanceof Error?e.message:tr("任务失败");
        const agentRun=aborted && currentRun?{...currentRun,status:"aborted" as const,summary:content,error}:currentRun;
        chat.patchExchange(assistantId,{agentRun,agentThought:undefined,agentReply:"",status:aborted?"aborted":"error",content,error});
      }
      if(action && runId === agentRunIdRef.current) {
        const savedRunId=(action.payload as {runId:string}).runId;
        try {
          const saved=await apiGet<AgentRun>(`/api/ai/agent/${savedRunId}?novelId=${encodeURIComponent(novelId)}`);
          if (runId === agentRunIdRef.current && (!controller.signal.aborted || saved.status!=="running")) {
            receiveRun(saved);
            chat.patchExchange(assistantId,{agentRun:saved});
          }
        } catch {}
      }
    } finally {
      if (retryMessage && !((failedOnly || currentRun?.review) && currentRun?.id === previousRunId) && (controller.signal.aborted || currentRun?.status === "error" || currentRun?.status === "aborted" || !currentRun)) {
        restorePreviousReply();
      }
      if (currentRun?.changes.some(change => change.kind === "blueprint")) notifyDataChanged("blueprint-review");
      if (runId === agentRunIdRef.current) {
        sendingRef.current=false;
        editAbortRef.current=null;
        if(agentRunTabKeyRef.current===originalKey)agentRunTabKeyRef.current=null;
        await chat.endExchange({persist:!sessionId});
      }
    }
  },[taskMode,bridge,chat,novelId,chapterId,chapterTitle,mentions,contextConfig,task,referenceSnapshots,setDraft,setMentions,setTask,toast,tr]);
  const handleSend=React.useCallback(()=>sendAgent(draft.trim(), undefined, composerTarget),[sendAgent,draft,composerTarget]);
  const sendAgentRef=React.useRef(sendAgent);
  sendAgentRef.current=sendAgent;
  const handleRetry=React.useCallback((message:UIMessage,failedOnly=false)=>{
    const messages=chatRef.current.activeTab.messages;
    const index=messages.findIndex(m=>m.id===message.id);
    const original=messages.slice(0,index).reverse().find(m=>m.role==="user");
    if(original)void sendAgentRef.current(original.content, message, undefined, failedOnly);
  },[]);

  const handleDeleteMessage = React.useCallback(async (message: UIMessage) => {
    try {
      await chatRef.current.removeMessage(message.id);
    } catch (error) {
      toast({
        title: tr("消息删除失败"),
        description: error instanceof Error ? error.message : tr("请稍后重试。"),
        tone: "error",
      });
    }
  }, [toast, tr]);

  const handleCloseTab = React.useCallback((key: string) => {
    if (agentRunTabKeyRef.current === key) editAbortRef.current?.abort();
    chat.closeTab(key);
  }, [chat.closeTab]);

  const handleSessionDeleted = React.useCallback((sessionId: string) => {
    if (chat.tabs.some((tab) => tab.sessionId === sessionId && tab.key === agentRunTabKeyRef.current)) {
      editAbortRef.current?.abort();
    }
    chat.closeSession(sessionId);
  }, [chat.closeSession, chat.tabs]);
  const handleContinue = React.useCallback((runId: string) => {
    if (quick) {
      toast({ title: tr("请先切回智能协作再操作作品。"), tone: "error" })
      return
    }
    setTargets(prev => ({ ...prev, [activeTabKeyRef.current]: { kind: "candidate", runId } }));
    setFocusSignal((value) => value + 1);
  }, [quick, toast, tr]);

  const handleCopy = React.useCallback(
    async (message: UIMessage) => {
      try {
        const content = message.role === "assistant" && !readAgentRequestContext(message)?.quick
          ? formatAgentReply(message.content, message.agentRun) : message.content
        await copyText([content, message.error].filter(Boolean).join("\n\n"));
        toast({ title: tr("已复制"), tone: "success" });
      } catch {
        toast({ title: tr("复制失败"), description: tr("请手动选中内容复制。"), tone: "error" });
      }
    },
    [toast, tr],
  );

  /* ---------------- 会话 ---------------- */

  const handleNewTab = React.useCallback(() => {
    if (!chat.newTab()) {
      toast({
        title: tr("最多同时打开 3 个会话"),
        description: tr("请先关闭一个会话，再新建。"),
        tone: "error",
      });
    }
  }, [chat, toast, tr]);

  const handleOpenSession = React.useCallback(
    (session: ChatSession) => {
      void chat.openSession(session).then((result) => {
        if (!result.ok) {
          if (result.reason === "context-changed") return;
          toast({
            title: result.reason === "max-tabs" ? tr("最多同时打开 3 个会话") : tr("历史消息加载失败"),
            description: result.reason === "max-tabs"
              ? tr("请先关闭一个会话，再打开历史会话。")
              : tr("未打开该会话，请检查连接后重试。"),
            tone: "error",
          });
          return;
        }
        setHistoryOpen(false);
      });
    },
    [chat, toast, tr],
  );

  const handleCreateSession = React.useCallback(
    (session: ChatSession | null) => {
      setHistoryOpen(false);
      if (session) handleOpenSession(session);
      else handleNewTab();
    },
    [handleNewTab, handleOpenSession],
  );

  /* ---------------- 正文 action 应用 ---------------- */

  const handleAction = React.useCallback(
    (action: AiAction) => {
      if (!isBodyAction(action)) {
        toast({
          title: tr(ACTION_LABEL[action.type] ?? action.label),
          description: tr("这是保存类操作，请到对应页面确认。"),
          tone: "default",
        });
        return;
      }
      const payload = extractActionText(action);
      if (!payload.trim()) {
        toast({ title: tr("该操作没有可应用的正文内容"), tone: "error" });
        return;
      }
      if (action.type === "replace-chapter") {
        setDiffState({
          beforeHtml: bridge?.getHtml() ?? "",
          afterHtml: actionToHtml(payload),
          action,
        });
      } else {
        setPendingAction({ action, text: payload });
      }
    },
    [bridge, toast, tr],
  );

  const applyPendingAction = React.useCallback(() => {
    if (!pendingAction) return;
    if (!bridge) {
      toast({ title: tr("当前页面没有编辑器桥，无法应用"), tone: "error" });
      return;
    }
    const { action, text } = pendingAction;
    if (action.type === "insert") {
      if (bridge.insertHtml) bridge.insertHtml(textToInsertHtml(text));
      else bridge.insertText(text);
    } else if (action.type === "append") {
      bridge.appendText(text);
    } else if (action.type === "replace-selection") {
      bridge.replaceSelection(text);
    }
    bridge.focus();
    notifyDataChanged();
    toast({ title: tr("已应用：{label}", { label: tr(ACTION_LABEL[action.type] ?? action.label) }), tone: "success" });
    setPendingAction(null);
  }, [bridge, pendingAction, toast, tr]);

  const applyDiff = React.useCallback(
    (html: string, acceptedIds: string[]) => {
      if (!bridge?.setHtml) {
        toast({ title: tr("当前编辑器不支持整章写回"), description: tr("可先复制内容手动粘贴。"), tone: "error" });
        return;
      }
      bridge.setHtml(html);
      bridge.focus();
      notifyDataChanged();
      toast({ title: tr("已应用 {count} 处改动", { count: acceptedIds.length }), tone: "success" });
      setDiffState(null);
    },
    [bridge, toast, tr],
  );

  /* ---------------- 渲染 ---------------- */

  const rootClass = cn(
    "flex h-full min-h-0 w-full flex-col border-line bg-surface text-ink",
    !isMobile && "min-w-0",
    isMobile && onClose && "fixed inset-0 z-40 border-l-0",
    className,
  );

  return (
    <section className={cn(rootClass,"ai-surface")} aria-label={tr("AI 助手面板")}>
      <header className="@container/assistant shrink-0 border-b border-line">
        <div className="flex items-center gap-2 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            {/* 标题保持完整，仅章节名按剩余空间截断，避免 384px 窄面板下被徽标挤断 */}
            <span className="shrink-0 whitespace-nowrap font-serif text-[14px] text-ink">{tr("写作助手")}</span>
            {displayedChapterNumber === undefined ? null : (
              <span className="shrink-0 text-[10px] tabular-nums text-ink-3" title={tr("全书第 {n} 章", { n: displayedChapterNumber })}>
                {displayedChapterNumber}
              </span>
            )}
            {chapterTitle != null ? (
              <span className="hidden min-w-0 flex-1 truncate text-[11px] text-ink-4 @[364px]/assistant:block dark:text-ink-3">
                {chapterTitle || tr("未命名章节")}
              </span>
            ) : null}
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-1">
            {settings && <Tooltip label={tr("写作偏好")} side="bottom" align="end">
              <IconButton label={tr("写作偏好")} onClick={() => setPreferencesOpen(true)}>
                <NotebookPen className="size-4" />
              </IconButton>
            </Tooltip>}
            <Tooltip label={tr("历史会话")} side="bottom" align="end">
              <IconButton label={tr("历史会话")} onClick={() => setHistoryOpen(true)}>
                <MessagesSquare className="size-4" />
              </IconButton>
            </Tooltip>
            <Tooltip label={tr("模型与 API Key 设置")} side="bottom" align="end">
              <IconButton
                label={tr("模型与 API Key 设置")}
                onClick={() => openSettingsDialog("providers")}
              >
                <Settings2 className="size-4" />
              </IconButton>
            </Tooltip>
            {onClose ? (
              <IconButton label={tr("关闭 AI 面板")} onClick={onClose}>
                <X className="size-4" />
              </IconButton>
            ) : null}
          </div>
        </div>

        {noProvider ? (
          <div data-yf-model-notice className="mx-3 mb-2 flex items-start gap-2 rounded-md border border-gold/20 bg-gold-soft/60 px-2.5 py-2 text-[11px] leading-relaxed text-gold dark:bg-gold-soft/40">
            <CircleAlert aria-hidden className="mt-0.5 size-3 shrink-0" />
            <span className="min-w-0 flex-1 break-words">
              {tr("请在设置中添加模型，或启用离线演示模式。")}
            </span>
            <Link
              href="/settings"
              onClick={(event) => {
                event.preventDefault();
                openSettingsDialog("providers");
              }}
              className="shrink-0 whitespace-nowrap rounded-sm underline underline-offset-2 transition-opacity duration-150 hover:opacity-80 focus-visible:outline-accent"
            >
              {tr("去设置")}
            </Link>
          </div>
        ) : null}
        <div data-yf-session-row className="flex min-w-0 items-center gap-1 px-3 pb-2">
          <div className="scroll-hide flex min-w-0 items-center gap-1 overflow-x-auto py-0.5">
            {chat.tabs.map((tab) => {
              const active = tab.key === chat.activeKey;
              const tabAgent = resolveAgent(tab.agentId, settings);
              const rawLabel = tab.title.trim();
              const label = rawLabel && rawLabel !== tabAgent.name ? rawLabel : tr("新会话");
              return (
                <div
                  key={tab.key}
                  role="button"
                  tabIndex={0}
                  aria-pressed={active}
                  title={label}
                  onClick={() => chat.selectTab(tab.key)}
                  onKeyDown={(event) => {
                    if (event.target === event.currentTarget && (event.key === "Enter" || event.key === " ")) {
                      event.preventDefault();
                      chat.selectTab(tab.key);
                    }
                  }}
                  className={cn(
                    "group/tab flex max-w-[148px] shrink-0 cursor-pointer items-center gap-1 rounded-sm border px-2 py-1 text-[12px] transition-colors duration-150",
                    active
                      ? "border-line bg-surface-2 text-ink"
                      : "border-transparent text-ink-3 hover:bg-surface-2 hover:text-ink-2",
                  )}
                >
                  <span className="min-w-0 truncate">{label}</span>
                  {chat.tabs.length > 1 ? (
                    <button
                      type="button"
                      aria-label={tr("关闭会话")}
                      onClick={(event) => {
                        event.stopPropagation();
                        handleCloseTab(tab.key);
                      }}
                      className="rounded-sm text-ink-4 opacity-0 transition-opacity duration-150 hover:text-danger group-hover/tab:opacity-100 dark:text-ink-3"
                    >
                      <X className="size-3" />
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
          <Tooltip label={chat.tabs.length >= MAX_SESSION_TABS ? tr("最多同时打开 3 个会话") : tr("新建会话")}>
            <IconButton
              label={tr("新建会话")}
              size="sm"
              onClick={handleNewTab}
              disabled={chat.tabs.length >= MAX_SESSION_TABS}
              className="shrink-0"
            >
              <Plus className="size-3.5" />
            </IconButton>
          </Tooltip>
        </div>
      </header>

      {/* Keep the jump control out of the scroll viewport’s layout. */}
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        tabIndex={0}
        role="region"
        aria-label={tr("对话消息")}
        onClickCapture={(event) => {
          // Opening a disclosure is a reading action. Keep its heading in place
          // instead of following the new bottom when the content grows.
          if (event.target instanceof Element && event.target.closest("details:not([open]) > summary")) {
            followingRef.current = false;
          }
        }}
        onWheelCapture={(event) => {
          // The wheel event arrives before the browser moves the viewport or a pending frame follows the stream.
          if (event.deltaY < 0 && event.currentTarget.scrollTop > 0) followingRef.current = false;
        }}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === "End") {
            event.preventDefault();
            followLatest();
          } else if (event.key === "PageUp" || event.key === "ArrowUp" || event.key === "Home") {
            followingRef.current = false;
          }
        }}
        onScroll={(event) => syncScrollPosition(event.currentTarget)}
        className="scroll-thin min-h-0 flex-1 overflow-y-auto overscroll-contain [overflow-anchor:none] px-5 py-5 focus-visible:outline-accent"
      >
        {chat.activeTab.messages.length === 0 ? (
          quick ? <p className="text-sm text-ink-3">{tr("轻量聊天")}</p> : <WelcomePanel
            hasText={!!chapterId && !!bridge?.hasProse?.()}
            chapters={bridge?.chapterIds?.length ?? 0}
            agent={activeAgent}
            model={target}
            onPickSkill={handlePickSkill}
            disabled={chat.streaming}
          />
        ) : (
          <div className="mx-auto flex w-full max-w-[520px] flex-col gap-7">
            {chat.activeTab.hasOlderMessages ? (
              <Button
                className="self-center"
                size="sm"
                variant="ghost"
                loading={chat.activeTab.loadingOlderMessages}
                disabled={chat.activeTab.loadingOlderMessages}
                onClick={() => {
                  const element = scrollRef.current;
                  const previousHeight = element?.scrollHeight ?? 0;
                  void chat.loadOlderMessages(chat.activeKey).then((loaded) => {
                    if (!loaded || !element) return;
                    requestAnimationFrame(() => {
                      element.scrollTop += element.scrollHeight - previousHeight;
                    });
                  }).catch((error: unknown) => {
                    toast({
                      title: tr("更早消息加载失败"),
                      description: error instanceof Error ? error.message : tr("请稍后重试。"),
                      tone: "error",
                    });
                  });
                }}
              >
                {tr("加载更早消息")}
              </Button>
            ) : null}
            {chat.activeTab.messages.map((message, index) => (
              <div key={message.id} className="flex flex-col">
                <ChatMessageView
                  novelId={novelId}
                  message={message}
                  agent={resolveAgent(readAgentRequestContext(message)?.agentId ?? chat.activeTab.agentId, settings)}
                  streaming={chat.streaming && chat.streamingTabKey === chat.activeKey && index === chat.activeTab.messages.length - 1}
                  canRetry={!chat.streaming}
                  onCopy={handleCopy}
                  onRetry={handleRetry}
                  onDelete={handleDeleteMessage}
                  onApplyAction={handleAction}
                  disableActions={chat.streaming}
                  onContinue={handleContinue}
                  pricing={settings?.aiPricing ?? statsApi.data?.aiPricing}
                />
                {message.codexItems && message.codexItems.length > 0 ? (
                  <CodexProposal
                    novelId={novelId}
                    items={message.codexItems}
                    applied={message.codexApplied === true}
                    superseded={message.codexSuperseded === true}
                    onChange={(items) => chat.patchExchange(message.id, { codexItems: items })}
                    onApplied={() => chat.patchExchange(message.id, { codexApplied: true })}
                  />
                ) : null}
              </div>
            ))}
          </div>
        )}
      </div>

      {hasNewProgress && <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center" aria-live="polite">
        <button type="button" className="pointer-events-auto rounded-full border border-accent/20 bg-surface px-3 py-1 text-[11px] text-accent shadow-sm" onClick={followLatest}>
          {tr("有新进展 · 回到底部 ↓")}
        </button>
      </div>}
      </div>
      {/* 上下文用量 + 输入区 */}
      <div data-yf-assistant-input className="shrink-0">
        {pendingDeai && <DeaiDialog onClose={() => setPendingDeai(undefined)} onConfirm={(level, label) => {
          setPendingDeai(undefined)
          if (bridge?.getChapterId?.() !== chapterId || bridge?.getSelectionText().trim() !== pendingDeai.selection ||
            bridge?.getSelectionRange?.()?.from !== pendingDeai.from || (!pendingDeai.shortcut && task?.id !== "shortcut-deai")) {
            toast({ title: tr("选区已变化或无法定位，请重新选择正文"), tone: "error" })
            return
          }
          const prompt = tr("【{level}】{prompt}", { level: label, prompt: pendingDeai.text })
          void sendAgentRef.current(prompt, undefined, null, false, undefined, pendingDeai.shortcut, level)
        }} />}
        {pendingRevision && <ConfirmDialog open title={tr("替换尚未发送的请求？")}
          description={tr("当前输入和引用将替换为审稿修订请求。")}
          onClose={() => setPendingRevision(undefined)} onConfirm={() => prepareRevision(pendingRevision)} />}
        <ChatComposer
          quick={quick}
          taskMenu={<TaskModeMenu value={composerTarget?.kind === "revision" ? "revise" : taskMode} onChange={value => {
            if (value === "quick" && (task || composerTarget || mentions.length)) {
              toast({ title: tr("请先移除任务和引用，再切换到轻量聊天。"), tone: "error" })
              return
            }
            if (value === "quick") setMode("chat")
            if (value !== "auto" && value !== "draft" && task?.id === "shortcut-continue") setTask(null)
            setTaskMode(value)
          }} disabled={chat.streaming || composerTarget?.kind === "revision"} />}
          value={draft}
          onChange={value => {
            if (!value.trim() && task) setTask(null)
            setDraft(value)
          }}
          mode={mode}
          onModeChange={setMode}
          mentions={mentions}
          onMentionsChange={next => {
            if (task?.targetChapterId && task.id !== "shortcut-deai" && !next.some(item => item.type === "chapter" && item.id === task.targetChapterId)) setTask(null)
            setMentions(next)
          }}
          onSend={() => void handleSend()}
          onStop={() => {
            codexAbortRef.current?.abort();
            editAbortRef.current?.abort();
            chat.stop();
          }}
          streaming={chat.streaming}
          sending={preparing}
          novelId={novelId}
          chapterId={chapterId}
          placeholder={
            quick ? tr("输入消息…") : activeAgentId === "setting"
              ? tr("新建设定、修改角色或整理资料，生成后审阅改动…")
              : tr("输入要求，/ 选技能，@ 引用资料…")
          }
          onOpenContext={quick ? undefined : openContextPreview}
          includeSelection={!quick && contextConfig.includeSelection && composerTarget?.kind !== "revision"}
          agentName={localizedAgentName(activeAgent)}
          onOpenAgent={!quick && hasAgentChoice ? () => setAgentSheetOpen(true) : undefined}
          style={style}
          onStyleChange={quick ? undefined : handleStyleChange}
          skillOptions={quick ? undefined : SKILL_OPTIONS}
          onPrepareDeai={() => {
            const selected = bridge?.getSelectionText().trim()
            if (!selected || !chapterId || bridge?.getChapterId?.() !== chapterId) return
            const detail = editorShortcut("deai", chapterId, selected)
            setTask({ id: detail.taskId, label: detail.taskLabel, targetChapterId: chapterId, selection: selected })
            return detail.prompt
          }}
          target={composerTarget ? { label: composerTarget.kind === "revision" ? tr("仅修订《{title}》", { title: composerTarget.title }) : composerTarget.kind === "candidate" ? "继续修改候选"
            : SKILL_OPTIONS.find(option => option.chapterOperation === composerTarget.operation)?.label ?? "技能" } : undefined}
          onClearTarget={() => setTargets(prev => ({ ...prev, [activeKey]: null }))}
          onChapterOperation={operation => setTargets(prev => ({ ...prev, [activeKey]: { kind: "operation", operation } }))}
          task={task}
          onClearTask={() => setTask(null)}
          modelSlot={
            <ModelPicker
              settings={settings ?? null}
              providers={providers?.items}
              target={target}
              onChanged={setSettingsData}
              disabled={chat.streaming}
            />
          }
          focusSignal={focusSignal}
        />
        <div className="flex h-7 items-center gap-2 border-t border-line/60 px-3">
          {statsApi.data?<UsageIndicator label="今日" cachedInputTokens={statsApi.data.todayCachedInputTokens} cacheReportedInputTokens={statsApi.data.todayCacheReportedInputTokens} promptTokens={statsApi.data.todayPromptTokens} completionTokens={statsApi.data.todayCompletionTokens} calls={statsApi.data.todayAiCalls} price={statsApi.data.aiPricing??settings?.aiPricing??{inputPerMillion:0,outputPerMillion:0}}/>:<span className="text-[10px] text-ink-4">{tr("用量加载中")}</span>}
          <BalanceIndicator provider={activeProvider} />
          {!quick && <ContextStatus tokens={preview.data?.totalTokens??0} budget={budget} loading={preview.loading} error={preview.error} onClick={openContextPreview}/>}
        </div>
      </div>

      {/* 智能体选择 Sheet（输入区「+ 智能体」chip 打开） */}
      <Sheet
        open={agentSheetOpen}
        onClose={() => setAgentSheetOpen(false)}
        title={tr("选择智能体")}
        width={380}
      >
        <div className="flex flex-col gap-1 px-3 py-3">
          {agents.map((agent) => {
            const active = agent.id === chat.activeTab.agentId;
            const tint = AGENT_TINT_CLASS[agent.tint];
            return (
              <button
                key={agent.id}
                type="button"
                onClick={() => {
                  chat.setAgent(agent.id);
                  setAgentSheetOpen(false);
                }}
                className={cn(
                  "flex items-start gap-2 rounded-md border px-2.5 py-2 text-left transition-colors duration-150",
                  active
                    ? "border-accent/30 bg-accent-soft"
                    : "border-line bg-surface hover:bg-surface-2",
                )}
              >
                <span
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-md font-serif text-[15px]",
                    tint.avatar,
                  )}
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
              onClick={handleOpenAgentSettings}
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
        onClose={() => setHistoryOpen(false)}
        novelId={novelId}
        activeSessionId={chat.activeTab.sessionId}
        busySessionId={chat.tabs.find((tab) => tab.key === chat.streamingTabKey)?.sessionId}
        defaultAgentId={chat.activeTab.agentId}
        maxTabsReached={chat.tabs.length >= MAX_SESSION_TABS}
        onOpenSession={handleOpenSession}
        onCreateSession={handleCreateSession}
        onDeleted={handleSessionDeleted}
      />

      {preferencesOpen && settings && <WritingPreferences key={novelId} novelId={novelId}
        settings={settings} onClose={() => setPreferencesOpen(false)} />}
      <ContextDrawer
        open={contextOpen}
        onClose={() => setContextOpen(false)}
        data={preview.data}
        loading={preview.loading}
        error={preview.error}
        onRefresh={preview.refresh}
        config={contextConfig}
        onConfigChange={setContextConfig}
        budget={budget}
        modelContextWindow={target?.contextWindow}
        modelMaxOutputTokens={target?.maxOutputTokens}
        onBudgetChange={(next) => void handleBudgetChange(next)}
      />

      <ActionReview
        pending={pendingAction}
        onClose={() => setPendingAction(null)}
        onApply={applyPendingAction}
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
        onClose={() => setDiffState(null)}
        onApply={applyDiff}
      />
    </section>
  );
}

export default AiPanel;
