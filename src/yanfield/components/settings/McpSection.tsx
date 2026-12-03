"use client";

import * as React from "react";
import {
  AlertTriangle,
  Check,
  Play,
  PlugZap,
  Plus,
  RefreshCw,
  Save,
  Server,
  ShieldAlert,
  Square,
  Trash2,
  X,
} from "lucide-react";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  IconButton,
  Input,
  Skeleton,
  Switch,
  Textarea,
  useToast,
} from "@/components/ui/kit";
import { apiDelete, apiGet, apiPost, apiPut, notifyDataChanged, useApi } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { Translate } from "@/lib/i18n/core";
import type { McpCallResult, McpServerConfig, McpServerStatus, McpToolInfo } from "@/lib/types";
import { cn } from "@/lib/ui/cn";

const MAX_SERVERS = 20;
const MAX_ARGS = 20;
const MAX_ALLOWED_TOOLS = 100;
const TOOL_NAME_RE = /^[A-Za-z0-9_.:-]{1,120}$/;
const SERVER_ID_RE = /^[A-Za-z0-9_-]{1,80}$/;
const WINDOWS_WRAPPER_RE = /\.(cmd|bat|ps1|vbs|vbe|js|jse|wsf|wsh|com)$/i;
const WINDOWS_SHELL_BIN_RE = /(?:^|[\\/])(?:cmd|powershell|pwsh|wscript|cscript)(?:\.exe)?$/i;
const WRITE_TOOL_RE = /(?:write|create|delete|update|remove|append|move|rename|save|edit|patch|insert|drop|execute|run|shell|put|post|modify|upload|send|eval|exec|spawn|unlink|chmod|chown|install|deploy|publish)/i;

const STATUS_LABELS: Record<McpServerStatus["state"], string> = {
  disabled: "已停用",
  untrusted: "未信任",
  stopped: "已停止",
  starting: "启动中",
  ready: "已连接",
  error: "连接错误",
};

const STATUS_TONES: Record<McpServerStatus["state"], "default" | "accent" | "gold" | "danger" | "success"> = {
  disabled: "default",
  untrusted: "gold",
  stopped: "default",
  starting: "accent",
  ready: "success",
  error: "danger",
};

interface McpListResponse {
  items: McpServerConfig[];
  statuses: McpServerStatus[];
}

interface McpSaveResponse {
  items: McpServerConfig[];
}

interface McpConnectResponse {
  tools: McpToolInfo[];
  status: McpServerStatus;
}

type BusyAction = "save" | "refresh" | "connect" | "disconnect" | "call" | null;
type DiscardAction = "discard" | "refresh" | null;

interface ValidationIssue {
  serverId: string;
  message: string;
}

function createServer(): McpServerConfig {
  const randomId = globalThis.crypto?.randomUUID?.()
    ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  return {
    id: `mcp-${randomId}`,
    name: "",
    transport: "stdio",
    command: "",
    args: [],
    enabled: false,
    trusted: false,
    allowManuscript: false,
    allowedTools: [],
    timeoutMs: 30_000,
    maxOutputBytes: 65_536,
  };
}

function statusAfterSave(server: McpServerConfig): McpServerStatus {
  return {
    id: server.id,
    state: !server.enabled ? "disabled" : !server.trusted ? "untrusted" : "stopped",
    tools: [],
  };
}

function isAbsoluteCommand(command: string): boolean {
  const value = command.trim();
  return /^[A-Za-z]:[\\/]/.test(value) || /^\\\\[^\\]+\\[^\\]+/.test(value) || value.startsWith("/");
}

function isWriteTool(name: string): boolean {
  return WRITE_TOOL_RE.test(name);
}

function isWriteToolInfo(tool: McpToolInfo): boolean {
  return isWriteTool(tool.name) || tool.annotations?.readOnlyHint === false || tool.annotations?.destructiveHint === true;
}

function validateServer(server: McpServerConfig, tr: Translate): string | null {
  if (!SERVER_ID_RE.test(server.id)) return tr("MCP 服务器 ID 无效");
  if (!server.name.trim()) return tr("请填写服务器名称");
  if (server.name.length > 120) return tr("服务器名称不能超过 120 个字符");
  if (server.transport !== "stdio") return tr("第一版仅支持 stdio 传输");
  if (!server.command.trim()) return tr("请填写可执行文件路径");
  if (!isAbsoluteCommand(server.command)) return tr("MCP 命令必须是绝对可执行文件路径");
  if (WINDOWS_WRAPPER_RE.test(server.command.trim()) || WINDOWS_SHELL_BIN_RE.test(server.command.trim())) {
    return tr("不允许使用 Windows 命令包装器");
  }
  if (server.args.length > MAX_ARGS) return tr("命令参数不能超过 {count} 个", { count: MAX_ARGS });
  if (server.args.some((arg) => typeof arg !== "string" || arg.length > 2000 || arg.includes("\0"))) {
    return tr("命令参数必须是字符串，且每项不超过 2000 个字符");
  }
  if (server.allowedTools.length > MAX_ALLOWED_TOOLS) {
    return tr("工具白名单不能超过 {count} 项", { count: MAX_ALLOWED_TOOLS });
  }
  if (server.allowedTools.some((name) => !TOOL_NAME_RE.test(name))) return tr("工具名称格式无效");
  if (!Number.isInteger(server.timeoutMs) || server.timeoutMs < 1000 || server.timeoutMs > 120_000) {
    return tr("超时必须是 1000 到 120000 之间的整数");
  }
  if (!Number.isInteger(server.maxOutputBytes) || server.maxOutputBytes < 1024 || server.maxOutputBytes > 262_144) {
    return tr("输出上限必须是 1024 到 262144 之间的整数");
  }
  return null;
}

function translatedError(cause: unknown, tr: Translate): string {
  const message = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "";
  if (message === "MCP server stopped") return tr("MCP 服务已停止");
  if (/failed to fetch|networkerror|load failed/i.test(message)) return tr("网络请求失败");
  if (message) return tr(message);
  return tr("操作失败，请稍后再试。");
}

function McpStatusBadge({ status }: { status: McpServerStatus }) {
  const tr = useT();
  return (
    <Badge tone={STATUS_TONES[status.state]}>
      {status.state === "ready" ? <span className="size-1.5 rounded-full bg-success" aria-hidden /> : null}
      {tr(STATUS_LABELS[status.state])}
    </Badge>
  );
}

function CommandPreview({ server }: { server: McpServerConfig }) {
  const tr = useT();
  return (
    <div className="space-y-3 rounded-md border border-line bg-surface-2 p-3">
      <div>
        <p className="text-[11px] font-medium text-ink-3">{tr("完整命令")}</p>
        <pre className="mt-1 whitespace-pre-wrap break-all font-mono text-[12px] leading-5 text-ink">{server.command}</pre>
      </div>
      <div>
        <p className="text-[11px] font-medium text-ink-3">{tr("完整参数")}</p>
        {server.args.length > 0 ? (
          <ol className="mt-1 space-y-1.5">
            {server.args.map((arg, index) => (
              <li key={index} className="flex min-w-0 items-start gap-2">
                <span className="mt-0.5 w-5 shrink-0 text-right font-mono text-[10.5px] tabular-nums text-ink-4">{index + 1}</span>
                <pre className="min-w-0 flex-1 whitespace-pre-wrap break-all font-mono text-[12px] leading-5 text-ink">{arg === "" ? '""' : arg}</pre>
              </li>
            ))}
          </ol>
        ) : (
          <p className="mt-1 text-[12px] text-ink-3">{tr("无参数")}</p>
        )}
      </div>
    </div>
  );
}

interface McpServerEditorProps {
  server: McpServerConfig;
  status: McpServerStatus;
  dirty: boolean;
  busy: BusyAction;
  issue: ValidationIssue | null;
  callResult?: McpCallResult;
  callError?: string;
  onPatch: (patch: Partial<McpServerConfig>) => void;
  onDelete: () => void;
  onTest: () => void;
  onDisconnect: () => void;
  onCall: (tool: McpToolInfo, args: Record<string, unknown>) => Promise<void>;
}

function McpServerEditor({
  server,
  status,
  dirty,
  busy,
  issue,
  callResult,
  callError,
  onPatch,
  onDelete,
  onTest,
  onDisconnect,
  onCall,
}: McpServerEditorProps) {
  const tr = useT();
  const disabled = busy !== null;
  const testBlockedReason = dirty
    ? tr("配置有未保存更改，保存后才能测试连接。")
    : !server.enabled
      ? tr("请先启用服务器，再测试连接。")
      : !server.trusted
        ? tr("请先确认信任，再测试连接。")
        : !isAbsoluteCommand(server.command.trim())
          ? tr("请先填写绝对命令路径。")
          : WINDOWS_WRAPPER_RE.test(server.command.trim())
            ? tr("不允许使用 Windows 命令包装器")
            : "";

  return (
    <div className="@container/mcp-editor min-w-0 space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="break-words text-[14px] font-semibold text-ink">{server.name || tr("未命名服务器")}</h3>
              <McpStatusBadge status={status} />
              {dirty ? <Badge tone="gold">{tr("未保存")}</Badge> : null}
            </div>
            <p className="mt-1 break-all font-mono text-[10.5px] text-ink-4">{server.id}</p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <Button
              size="sm"
              variant="primary"
              icon={<Play className="size-3.5" aria-hidden />}
              loading={busy === "connect"}
              disabled={disabled || testBlockedReason !== ""}
              title={testBlockedReason || undefined}
              onClick={onTest}
            >
              {tr("测试连接")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              icon={<Square className="size-3" aria-hidden />}
              loading={busy === "disconnect"}
              disabled={disabled || status.state !== "ready"}
              onClick={onDisconnect}
            >
              {tr("断开")}
            </Button>
            <IconButton label={tr("移除服务器")} size="sm" disabled={disabled} onClick={onDelete}>
              <Trash2 className="size-3.5" />
            </IconButton>
          </div>
        </div>
        {testBlockedReason ? <p className="mt-2 text-[11px] leading-5 text-ink-3">{testBlockedReason}</p> : null}
        {dirty ? <p className="mt-1 text-[11px] leading-5 text-ink-3">{tr("状态与工具列表对应上次保存的配置。")}</p> : null}
        {status.state === "error" && status.error ? (
          <p role="alert" className="mt-3 whitespace-pre-wrap break-words rounded-md border border-danger/25 bg-danger/5 p-2.5 text-[12px] leading-5 text-danger">
            {tr(status.error)}
          </p>
        ) : null}
        {issue ? (
          <p role="alert" className="mt-3 rounded-md border border-danger/25 bg-danger/5 p-2.5 text-[12px] leading-5 text-danger">
            {issue.message}
          </p>
        ) : null}
      </Card>

      <Card className="space-y-4 p-4">
        <Input
          label={tr("名称")}
          value={server.name}
          maxLength={120}
          autoFocus={!server.name}
          disabled={disabled}
          placeholder={tr("例如：本地资料检索")}
          onChange={(event) => onPatch({ name: event.target.value })}
        />

        <div className="flex items-center justify-between gap-3 rounded-md border border-line bg-surface-2 px-3 py-2">
          <span className="text-[12px] font-medium text-ink-2">{tr("传输方式")}</span>
          <Badge tone="default">stdio</Badge>
        </div>

        <Input
          label={tr("可执行文件路径")}
          hint={tr("必须是绝对路径；不支持 .cmd / .bat 包装器。")}
          className="font-mono text-[12px]"
          value={server.command}
          disabled={disabled}
          spellCheck={false}
          autoCapitalize="none"
          placeholder={tr("例如：C:\\Tools\\mcp-server.exe")}
          onChange={(event) => onPatch({ command: event.target.value })}
        />

        <fieldset className="min-w-0">
          <legend className="text-[13px] font-medium text-ink-2">{tr("命令参数")}</legend>
          <p className="mt-1 text-[11.5px] leading-5 text-ink-3">{tr("每个参数单独编辑，按原顺序传递；支持空字符串和换行。")}</p>
          {server.args.length > 0 ? (
            <div className="mt-3 space-y-2">
              {server.args.map((arg, index) => (
                <div key={index} className="flex min-w-0 items-start gap-2">
                  <span className="mt-2.5 w-5 shrink-0 text-right font-mono text-[10.5px] tabular-nums text-ink-4">{index + 1}</span>
                  <Textarea
                    rows={1}
                    value={arg}
                    disabled={disabled}
                    aria-label={tr("第 {index} 个参数", { index: index + 1 })}
                    className="min-h-9 resize-y font-mono text-[12px]"
                    onChange={(event) => {
                      const args = [...server.args];
                      args[index] = event.target.value;
                      onPatch({ args });
                    }}
                  />
                  <IconButton
                    label={tr("删除第 {index} 个参数", { index: index + 1 })}
                    size="sm"
                    className="mt-0.5"
                    disabled={disabled}
                    onClick={() => onPatch({ args: server.args.filter((_, argIndex) => argIndex !== index) })}
                  >
                    <X className="size-3.5" />
                  </IconButton>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-3 rounded-md border border-dashed border-line px-3 py-2.5 text-[12px] text-ink-3">{tr("暂无参数。")}</p>
          )}
          <Button
            variant="ghost"
            size="sm"
            className="mt-2"
            icon={<Plus className="size-3.5" aria-hidden />}
            disabled={disabled || server.args.length >= MAX_ARGS}
            onClick={() => onPatch({ args: [...server.args, ""] })}
          >
            {tr("添加参数")}
          </Button>
        </fieldset>

        <div className="grid gap-3 @min-[420px]/mcp-editor:grid-cols-2">
          <Input
            type="number"
            min={1000}
            max={120_000}
            step={1000}
            label={tr("超时（毫秒）")}
            hint="1000–120000"
            value={server.timeoutMs}
            disabled={disabled}
            onChange={(event) => onPatch({ timeoutMs: Number(event.target.value) })}
          />
          <Input
            type="number"
            min={1024}
            max={262_144}
            step={1024}
            label={tr("输出上限（字节）")}
            hint="1024–262144"
            value={server.maxOutputBytes}
            disabled={disabled}
            onChange={(event) => onPatch({ maxOutputBytes: Number(event.target.value) })}
          />
        </div>
      </Card>

      <Card className="p-4">
        <fieldset className="space-y-4">
          <legend className="text-[13px] font-medium text-ink">{tr("权限与默认拒绝")}</legend>
          <Switch
            checked={server.enabled}
            disabled={disabled}
            label={tr("启用服务器")}
            hint={tr("保存后允许 AI 使用白名单工具；不会自动启动进程。")}
            aria-label={tr("启用服务器")}
            onChange={(enabled) => onPatch({ enabled })}
          />
          <Switch
            checked={server.trusted}
            disabled={disabled}
            label={tr("信任此命令")}
            hint={tr("仅信任你检查过程序与来源的程序。测试连接会请求二次确认。")}
            aria-label={tr("信任此命令")}
            onChange={(trusted) => onPatch({ trusted })}
          />
          <Switch
            checked={server.allowManuscript}
            disabled={disabled}
            label={tr("允许书稿上下文")}
            hint={tr("允许 manuscript、selection、chapterContent、chapterText 字段；关闭时后端会拒绝这些字段。")}
            aria-label={tr("允许书稿上下文")}
            onChange={(allowManuscript) => onPatch({ allowManuscript })}
          />
          <p className="rounded-md border border-gold/25 bg-gold-soft/30 px-3 py-2 text-[11.5px] leading-5 text-ink-2">
            {tr("服务器、信任、书稿上下文和工具白名单默认关闭。空白名单表示拒绝所有工具。")}
          </p>
        </fieldset>
      </Card>

      <McpToolPanel
        server={server}
        status={status}
        dirty={dirty}
        busy={busy}
        callResult={callResult}
        callError={callError}
        onPatch={onPatch}
        onCall={onCall}
      />
    </div>
  );
}

interface McpToolPanelProps {
  server: McpServerConfig;
  status: McpServerStatus;
  dirty: boolean;
  busy: BusyAction;
  callResult?: McpCallResult;
  callError?: string;
  onPatch: (patch: Partial<McpServerConfig>) => void;
  onCall: (tool: McpToolInfo, args: Record<string, unknown>) => Promise<void>;
}

function McpToolPanel({ server, status, dirty, busy, callResult, callError, onPatch, onCall }: McpToolPanelProps) {
  const tr = useT();
  const [toolDraft, setToolDraft] = React.useState("");
  const [toolDraftError, setToolDraftError] = React.useState("");
  const [selectedToolName, setSelectedToolName] = React.useState<string | null>(null);
  const [argsText, setArgsText] = React.useState("{}");
  const [argsError, setArgsError] = React.useState("");
  const selectedTool = status.tools.find((tool) => tool.name === selectedToolName) ?? null;
  const disabled = busy !== null;

  React.useEffect(() => {
    setArgsText("{}");
    setArgsError("");
  }, [selectedToolName]);

  React.useEffect(() => {
    if (selectedToolName && !status.tools.some((tool) => tool.name === selectedToolName)) setSelectedToolName(null);
  }, [selectedToolName, status.tools]);

  const addTool = () => {
    const name = toolDraft.trim();
    if (!name) {
      setToolDraftError(tr("请填写工具名称"));
      return;
    }
    if (!TOOL_NAME_RE.test(name)) {
      setToolDraftError(tr("工具名称只能包含字母、数字、点、下划线、冒号和连字符，最长 120 个字符"));
      return;
    }
    if (isWriteTool(name)) {
      setToolDraftError(tr("第一版拒绝写入类工具"));
      return;
    }
    if (server.allowedTools.includes(name)) {
      setToolDraftError(tr("该工具已在白名单中"));
      return;
    }
    if (server.allowedTools.length >= MAX_ALLOWED_TOOLS) {
      setToolDraftError(tr("工具白名单不能超过 {count} 项", { count: MAX_ALLOWED_TOOLS }));
      return;
    }
    onPatch({ allowedTools: [...server.allowedTools, name] });
    setToolDraft("");
    setToolDraftError("");
  };

  const toggleTool = (name: string, allowed: boolean) => {
    onPatch({
      allowedTools: allowed
        ? [...new Set([...server.allowedTools, name])]
        : server.allowedTools.filter((toolName) => toolName !== name),
    });
  };

  const invokeSelected = async () => {
    if (!selectedTool) return;
    let args: unknown;
    try {
      args = argsText.trim() ? JSON.parse(argsText) : {};
    } catch {
      setArgsError(tr("工具参数必须是合法的 JSON 对象。"));
      return;
    }
    if (!args || typeof args !== "object" || Array.isArray(args)) {
      setArgsError(tr("工具参数必须是合法的 JSON 对象。"));
      return;
    }
    setArgsError("");
    await onCall(selectedTool, args as Record<string, unknown>);
  };

  const selectedWriteDenied = selectedTool ? isWriteToolInfo(selectedTool) : false;
  const selectedAllowed = selectedTool ? server.allowedTools.includes(selectedTool.name) : false;
  const callDisabledReason = dirty
    ? tr("配置有未保存更改，保存后才能调用工具。")
    : status.state !== "ready"
      ? tr("请先测试连接。")
      : !selectedTool
        ? tr("请选择一个已允许的工具。")
        : !selectedAllowed
          ? tr("该工具不在白名单中。")
          : selectedWriteDenied
            ? tr("第一版拒绝写入类工具")
            : "";

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h4 className="text-[13px] font-medium text-ink">{tr("工具白名单")}</h4>
            <p className="mt-1 text-[11.5px] leading-5 text-ink-3">{tr("只有列入白名单的只读工具才能调用；空白名单表示拒绝所有工具。")}</p>
          </div>
          <Badge tone="default">{tr("{count} 个工具", { count: server.allowedTools.length })}</Badge>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Input
            value={toolDraft}
            disabled={disabled}
            className="min-w-48 flex-1 font-mono text-[12px]"
            aria-label={tr("添加工具名称")}
            placeholder={tr("输入工具名称")}
            onChange={(event) => {
              setToolDraft(event.target.value);
              setToolDraftError("");
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                addTool();
              }
            }}
          />
          <Button size="sm" icon={<Plus className="size-3.5" aria-hidden />} disabled={disabled} onClick={addTool}>
            {tr("添加")}
          </Button>
        </div>
        {toolDraftError ? <p role="alert" className="mt-2 text-[11.5px] text-danger">{toolDraftError}</p> : null}
        {server.allowedTools.length > 0 ? (
          <ul className="mt-3 flex flex-wrap gap-1.5">
            {server.allowedTools.map((name) => (
              <li key={name} className="inline-flex min-w-0 items-center gap-1 rounded-full border border-line bg-surface-2 py-0.5 pl-2.5 pr-1 text-[11px] text-ink-2">
                <span className="break-all font-mono">{name}</span>
                <IconButton
                  label={tr("移除工具 {name}", { name })}
                  size="sm"
                  className="size-5"
                  disabled={disabled}
                  onClick={() => toggleTool(name, false)}
                >
                  <X className="size-3" />
                </IconButton>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-[11.5px] text-ink-3">{tr("白名单为空，所有工具调用都会被拒绝。")}</p>
        )}
      </Card>

      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h4 className="text-[13px] font-medium text-ink">{tr("工具列表")}</h4>
            <p className="mt-1 text-[11.5px] leading-5 text-ink-3">{tr("测试连接后显示服务器返回的工具；此处不会自动启动进程。")}</p>
          </div>
          <Badge tone="gold">
            <ShieldAlert className="size-3" aria-hidden />
            {tr("不可信参考资料")}
          </Badge>
        </div>

        {status.tools.length === 0 ? (
          <div className="mt-3 rounded-md border border-dashed border-line px-3 py-5 text-center text-[12px] text-ink-3">
            {status.state === "ready" ? tr("服务器未返回工具。") : tr("测试连接后可查看工具列表。")}
          </div>
        ) : (
          <ul className="mt-3 space-y-2">
            {status.tools.map((tool) => {
              const allowed = server.allowedTools.includes(tool.name);
              const writeDenied = isWriteToolInfo(tool);
              const callBlocked = dirty || status.state !== "ready" || !allowed || writeDenied || disabled;
              return (
                <li key={tool.name} className="min-w-0 rounded-md border border-line bg-surface-2/50 p-3">
                  <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="break-all font-mono text-[12px] font-medium text-ink">{tool.name}</span>
                        {writeDenied ? <Badge tone="danger">{tr("写入类 · 已拒绝")}</Badge> : null}
                      </div>
                      <p className="mt-1 whitespace-pre-wrap break-words text-[11.5px] leading-5 text-ink-2">
                        {tool.description || tr("工具未提供说明。")}
                      </p>
                    </div>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-ink-2">
                        <input
                          type="checkbox"
                          checked={allowed}
                          disabled={disabled || (writeDenied && !allowed)}
                          aria-label={tr("允许工具 {name}", { name: tool.name })}
                          className="size-3.5 accent-accent"
                          onChange={(event) => toggleTool(tool.name, event.target.checked)}
                        />
                        {allowed ? tr("已允许") : tr("未允许")}
                      </label>
                      <Button
                        size="sm"
                        variant={selectedToolName === tool.name ? "primary" : "ghost"}
                        disabled={callBlocked}
                        aria-pressed={selectedToolName === tool.name}
                        onClick={() => setSelectedToolName(tool.name)}
                      >
                        {tr("测试调用")}
                      </Button>
                    </div>
                  </div>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-[11px] text-ink-3">{tr("查看参数结构")}</summary>
                    <pre className="scroll-thin mt-2 max-h-56 overflow-auto whitespace-pre-wrap break-all rounded-md border border-line bg-surface p-2.5 font-mono text-[11px] leading-5 text-ink-2">
                      {JSON.stringify(tool.inputSchema, null, 2)}
                    </pre>
                  </details>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card className="space-y-3 p-4">
        <div>
          <h4 className="text-[13px] font-medium text-ink">{tr("单工具测试调用")}</h4>
          <p className="mt-1 text-[11.5px] leading-5 text-ink-3">
            {selectedTool ? tr("当前工具：{name}", { name: selectedTool.name }) : tr("从上方工具列表选择一个已允许的只读工具。")}
          </p>
        </div>
        <Textarea
          rows={5}
          value={argsText}
          disabled={disabled || !selectedTool}
          aria-label={tr("工具参数 JSON")}
          className="font-mono text-[12px]"
          placeholder="{}"
          onChange={(event) => {
            setArgsText(event.target.value);
            setArgsError("");
          }}
        />
        {argsError ? <p role="alert" className="text-[11.5px] text-danger">{argsError}</p> : null}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] leading-5 text-ink-3">{callDisabledReason || tr("调用会执行所选只读工具，结果仅作为参考。")}</p>
          <Button
            size="sm"
            variant="primary"
            loading={busy === "call"}
            disabled={disabled || callDisabledReason !== ""}
            icon={<Play className="size-3.5" aria-hidden />}
            onClick={() => void invokeSelected()}
          >
            {tr("调用工具")}
          </Button>
        </div>

        {callError ? (
          <p role="alert" className="whitespace-pre-wrap break-words rounded-md border border-danger/25 bg-danger/5 p-3 text-[12px] leading-5 text-danger">
            {callError}
          </p>
        ) : null}

        {callResult ? (
          <div className="space-y-2 rounded-md border border-line bg-surface-2 p-3" role="status" aria-live="polite">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone="gold">
                <ShieldAlert className="size-3" aria-hidden />
                {tr("不可信参考资料")}
              </Badge>
              <span className="break-all font-mono text-[11px] text-ink-2">{callResult.toolName}</span>
              {callResult.isError ? <Badge tone="danger">{tr("工具返回错误")}</Badge> : <Badge tone="success">{tr("调用完成")}</Badge>}
              {callResult.truncated ? <Badge tone="danger">{tr("输出已截断")}</Badge> : null}
            </div>
            {callResult.truncated ? (
              <p role="alert" className="text-[11.5px] leading-5 text-danger">
                {tr("返回内容超过 {bytes} 字节，仅显示截断后的纯文本。", { bytes: server.maxOutputBytes })}
              </p>
            ) : null}
            <pre className="scroll-thin max-h-80 overflow-auto whitespace-pre-wrap break-words border-t border-line pt-2 font-mono text-[12px] leading-5 text-ink" dir="auto">
              {callResult.content || tr("工具未返回文本内容。")}
            </pre>
            <p className="text-[10.5px] tabular-nums text-ink-3">{tr("耗时 {duration} 毫秒", { duration: callResult.durationMs })}</p>
          </div>
        ) : null}
      </Card>
    </div>
  );
}

export function McpSection() {
  const tr = useT();
  const { toast } = useToast();
  const mcpApi = useApi<McpListResponse>("/api/mcp/servers");
  const [servers, setServers] = React.useState<McpServerConfig[]>([]);
  const [savedServers, setSavedServers] = React.useState<McpServerConfig[]>([]);
  const [statuses, setStatuses] = React.useState<Record<string, McpServerStatus>>({});
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState<BusyAction>(null);
  const [editorIssue, setEditorIssue] = React.useState<ValidationIssue | null>(null);
  const [actionError, setActionError] = React.useState("");
  const [pendingConnect, setPendingConnect] = React.useState<McpServerConfig | null>(null);
  const [pendingDelete, setPendingDelete] = React.useState<McpServerConfig | null>(null);
  const [pendingSave, setPendingSave] = React.useState(false);
  const [discardAction, setDiscardAction] = React.useState<DiscardAction>(null);
  const [callResults, setCallResults] = React.useState<Record<string, McpCallResult>>({});
  const [callErrors, setCallErrors] = React.useState<Record<string, string>>({});
  const actionController = React.useRef<AbortController | null>(null);

  React.useEffect(() => () => actionController.current?.abort(), []);

  const beginAction = (action: Exclude<BusyAction, null>) => {
    const controller = new AbortController();
    actionController.current = controller;
    setBusy(action);
    return controller;
  };

  const finishAction = (controller: AbortController) => {
    if (actionController.current === controller) actionController.current = null;
    setBusy(null);
  };

  React.useEffect(() => {
    const data = mcpApi.data;
    if (!data) return;
    const items = Array.isArray(data.items) ? data.items : [];
    setServers(items);
    setSavedServers(items);
    setStatuses(Object.fromEntries((Array.isArray(data.statuses) ? data.statuses : []).map((status) => [status.id, status])));
    setSelectedId((current) => items.some((server) => server.id === current) ? current : items[0]?.id ?? null);
    setCallResults({});
    setCallErrors({});
  }, [mcpApi.data]);

  const dirty = JSON.stringify(servers) !== JSON.stringify(savedServers);
  const initialLoading = mcpApi.loading && !mcpApi.data;
  const selectedServer = servers.find((server) => server.id === selectedId) ?? null;
  const selectedStatus = selectedServer
    ? statuses[selectedServer.id] ?? statusAfterSave(selectedServer)
    : null;
  const activeConnections = Object.values(statuses).filter((status) => {
    return status.state === "ready" || status.state === "starting";
  }).length;

  React.useEffect(() => {
    if (!dirty) return;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const clearServerOutput = (serverId: string) => {
    setCallResults((prev) => {
      const next = { ...prev };
      delete next[serverId];
      return next;
    });
    setCallErrors((prev) => {
      const next = { ...prev };
      delete next[serverId];
      return next;
    });
  };

  const patchServer = (serverId: string, patch: Partial<McpServerConfig>) => {
    setServers((prev) => prev.map((server) => server.id === serverId ? { ...server, ...patch } : server));
    setEditorIssue(null);
    setActionError("");
    clearServerOutput(serverId);
  };

  const addServer = () => {
    if (busy || initialLoading || servers.length >= MAX_SERVERS) return;
    const server = createServer();
    setServers((prev) => [...prev, server]);
    setSelectedId(server.id);
    setEditorIssue(null);
    setActionError("");
  };

  const confirmDelete = () => {
    if (!pendingDelete) return;
    const remaining = servers.filter((server) => server.id !== pendingDelete.id);
    setServers(remaining);
    setSelectedId((current) => current === pendingDelete.id ? remaining[0]?.id ?? null : current);
    clearServerOutput(pendingDelete.id);
    setPendingDelete(null);
    setEditorIssue(null);
    setActionError("");
  };

  const persistServers = async () => {
    if (busy || !dirty) return;
    const seen = new Set<string>();
    for (const server of servers) {
      const message = seen.has(server.id) ? tr("MCP 服务器 ID 不能重复") : validateServer(server, tr);
      if (message) {
        setSelectedId(server.id);
        setEditorIssue({ serverId: server.id, message });
        setPendingSave(false);
        return;
      }
      seen.add(server.id);
    }
    if (servers.length > MAX_SERVERS) {
      setActionError(tr("最多只能配置 {count} 个 MCP 服务器", { count: MAX_SERVERS }));
      setPendingSave(false);
      return;
    }

    const controller = beginAction("save");
    setActionError("");
    try {
      const result = await apiPut<McpSaveResponse>("/api/mcp/servers", { servers }, { signal: controller.signal });
      const items = Array.isArray(result.items) ? result.items : [];
      setServers(items);
      setSavedServers(items);
      setStatuses(Object.fromEntries(items.map((server) => [server.id, statusAfterSave(server)])));
      setSelectedId((current) => items.some((server) => server.id === current) ? current : items[0]?.id ?? null);
      setCallResults({});
      setCallErrors({});
      setEditorIssue(null);
      setPendingSave(false);
      mcpApi.setData({ items, statuses: items.map(statusAfterSave) });
      notifyDataChanged("mcp");
      toast({
        title: tr("MCP 配置已保存"),
        description: tr("现有连接已停止；服务器不会自动启动。"),
        tone: "success",
      });
    } catch (cause) {
      if (controller.signal.aborted) return;
      const message = translatedError(cause, tr);
      setActionError(message);
      toast({ title: tr("保存失败"), description: message, tone: "error" });
    } finally {
      finishAction(controller);
    }
  };

  const requestSave = () => {
    if (!dirty || busy) return;
    if (activeConnections > 0) setPendingSave(true);
    else void persistServers();
  };

  const discardChanges = () => {
    setServers(savedServers);
    setSelectedId((current) => savedServers.some((server) => server.id === current) ? current : savedServers[0]?.id ?? null);
    setEditorIssue(null);
    setActionError("");
    setDiscardAction(null);
  };

  const refreshServers = async () => {
    if (busy || mcpApi.loading) return;
    const controller = beginAction("refresh");
    setActionError("");
    try {
      const data = await apiGet<McpListResponse>("/api/mcp/servers", { signal: controller.signal });
      mcpApi.setData(data);
    } catch (cause) {
      if (controller.signal.aborted) return;
      const message = translatedError(cause, tr);
      setActionError(message);
      toast({ title: tr("加载失败"), description: message, tone: "error" });
    } finally {
      finishAction(controller);
    }
  };

  const requestRefresh = () => {
    if (busy || mcpApi.loading) return;
    if (dirty) {
      setDiscardAction("refresh");
      return;
    }
    void refreshServers();
  };

  const requestTest = () => {
    if (!selectedServer || busy || dirty) return;
    const message = validateServer(selectedServer, tr);
    if (message) {
      setEditorIssue({ serverId: selectedServer.id, message });
      return;
    }
    if (!selectedServer.enabled) {
      setEditorIssue({ serverId: selectedServer.id, message: tr("请先启用服务器，再测试连接。") });
      return;
    }
    if (!selectedServer.trusted) {
      setEditorIssue({ serverId: selectedServer.id, message: tr("请先确认信任，再测试连接。") });
      return;
    }
    setPendingConnect(selectedServer);
  };

  const connectServer = async () => {
    if (!pendingConnect || busy) return;
    const server = pendingConnect;
    setPendingConnect(null);
    const controller = beginAction("connect");
    setActionError("");
    setStatuses((prev) => ({ ...prev, [server.id]: { id: server.id, state: "starting", tools: [] } }));
    clearServerOutput(server.id);
    try {
      const result = await apiPost<McpConnectResponse>(`/api/mcp/servers/${encodeURIComponent(server.id)}/connect`, { confirm: true }, { signal: controller.signal });
      setStatuses((prev) => ({ ...prev, [server.id]: result.status }));
      toast({
        title: tr("连接测试成功"),
        description: tr("发现 {count} 个工具", { count: result.tools.length }),
        tone: "success",
      });
    } catch (cause) {
      if (controller.signal.aborted) return;
      const message = translatedError(cause, tr);
      setStatuses((prev) => ({ ...prev, [server.id]: { id: server.id, state: "error", tools: [], error: message } }));
      toast({ title: tr("连接失败"), description: message, tone: "error" });
    } finally {
      finishAction(controller);
    }
  };

  const disconnectServer = async () => {
    if (!selectedServer || busy || selectedStatus?.state !== "ready") return;
    const server = selectedServer;
    const controller = beginAction("disconnect");
    setActionError("");
    try {
      await apiDelete(`/api/mcp/servers/${encodeURIComponent(server.id)}/connect`, undefined, { signal: controller.signal });
      setStatuses((prev) => ({ ...prev, [server.id]: { id: server.id, state: "stopped", tools: [] } }));
      clearServerOutput(server.id);
      toast({ title: tr("MCP 服务器已断开"), tone: "success" });
    } catch (cause) {
      if (controller.signal.aborted) return;
      const message = translatedError(cause, tr);
      setActionError(message);
      toast({ title: tr("断开失败"), description: message, tone: "error" });
    } finally {
      finishAction(controller);
    }
  };

  const callTool = async (tool: McpToolInfo, args: Record<string, unknown>) => {
    if (!selectedServer || busy || dirty || selectedStatus?.state !== "ready") return;
    const server = selectedServer;
    const controller = beginAction("call");
    setActionError("");
    clearServerOutput(server.id);
    try {
      const result = await apiPost<McpCallResult>(`/api/mcp/servers/${encodeURIComponent(server.id)}/call`, {
        toolName: tool.name,
        arguments: args,
      }, { signal: controller.signal });
      setCallResults((prev) => ({ ...prev, [server.id]: result }));
    } catch (cause) {
      if (controller.signal.aborted) return;
      const message = translatedError(cause, tr);
      setCallErrors((prev) => ({ ...prev, [server.id]: message }));
    } finally {
      finishAction(controller);
    }
  };

  return (
    <div className="@container/mcp space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="font-serif text-lg text-ink">{tr("MCP 服务器")}</h2>
          <p className="mt-1 max-w-[68ch] text-[12px] leading-6 text-ink-3">
            {tr("连接本地 stdio 工具服务，为 AI 提供严格限权的只读参考。配置保存在本机。")}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <IconButton label={tr("刷新 MCP 配置")} size="sm" disabled={busy !== null || mcpApi.loading} onClick={requestRefresh}>
            <RefreshCw className={cn("size-3.5", busy === "refresh" && "animate-spin")} />
          </IconButton>
          <Button
            size="sm"
            icon={<Plus className="size-3.5" aria-hidden />}
            disabled={busy !== null || initialLoading || servers.length >= MAX_SERVERS}
            onClick={addServer}
          >
            {tr("新建服务器")}
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={<Save className="size-3.5" aria-hidden />}
            loading={busy === "save"}
            disabled={busy !== null || initialLoading || !dirty}
            onClick={requestSave}
          >
            {dirty ? tr("保存更改") : tr("保存")}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy !== null || !dirty} onClick={() => setDiscardAction("discard")}>
            {tr("放弃更改")}
          </Button>
        </div>
      </div>

      <Card className="border-gold/30 bg-gold-soft/25 p-4">
        <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
          <ShieldAlert className="size-4 text-gold" aria-hidden />
          {tr("安全边界")}
        </h3>
        <ul className="mt-2 space-y-1.5 text-[11.5px] leading-5 text-ink-2">
          <li>{tr("stdio 不是沙箱：进程以当前用户权限运行，可访问该用户有权读取的文件。")}</li>
          <li>{tr("默认拒绝：启用、信任、书稿上下文与工具白名单都默认关闭；保存不会启动进程，只有测试连接或之后实际调用才会启动。")}</li>
          <li>{tr("第一版拒绝写入类工具：工具名包含 write、create、delete、update、remove、append、move、rename、save、edit、patch、insert、drop、execute、run 或 shell，或被服务器标注为不可只读/破坏性时不允许调用；这不是安全边界。")}</li>
          <li>{tr("外部工具说明、参数结构与返回内容都是不可信参考资料，只按纯文本显示，不渲染 HTML 或链接。")}</li>
        </ul>
      </Card>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-ink-3" role="status" aria-live="polite">
        <span>{tr("共 {count} 个服务器", { count: servers.length })}</span>
        {dirty ? (
          <span className="flex items-center gap-1.5 text-gold">
            <span className="size-1.5 rounded-full bg-gold" aria-hidden />
            {tr("有未保存的改动；保存会停止现有连接，但不会启动服务器。")}
          </span>
        ) : (
          <span>{tr("保存只写入配置；测试连接需要明确确认命令风险。")}</span>
        )}
      </div>

      {actionError ? (
        <p role="alert" className="rounded-md border border-danger/25 bg-danger/5 px-3 py-2.5 text-[12px] leading-5 text-danger">
          {actionError}
        </p>
      ) : null}

      <div className="grid min-w-0 gap-4 @min-[840px]/mcp:grid-cols-[minmax(15rem,0.8fr)_minmax(0,1.45fr)]">
        <Card padded={false} className="min-w-0 overflow-hidden">
          <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-3">
            <h3 className="flex items-center gap-1.5 text-[12.5px] font-medium text-ink">
              <Server className="size-3.5 text-ink-3" aria-hidden />
              {tr("服务器列表")}
            </h3>
            {servers.length >= MAX_SERVERS ? <span className="text-[10.5px] text-ink-4">{tr("上限 {count} 个", { count: MAX_SERVERS })}</span> : null}
          </div>
          {mcpApi.loading && !mcpApi.data ? (
            <div className="space-y-2 p-3">
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
              <Skeleton className="h-16 w-full" />
            </div>
          ) : mcpApi.error && !mcpApi.data ? (
            <div className="p-4 text-center">
              <p role="alert" className="text-[12px] leading-5 text-danger">
                {tr("MCP 配置加载失败：{error}", { error: translatedError(mcpApi.error, tr) })}
              </p>
              <Button size="sm" variant="ghost" className="mt-2" icon={<RefreshCw className="size-3.5" />} onClick={requestRefresh}>
                {tr("重试")}
              </Button>
            </div>
          ) : servers.length === 0 ? (
            <EmptyState
              icon={<PlugZap className="size-5" />}
              title={tr("还没有 MCP 服务器")}
              description={tr("新建一个本地 stdio 服务；默认停用、不信任，也不会自动启动。")}
              className="px-4 py-10"
              action={
                <Button size="sm" icon={<Plus className="size-3.5" />} disabled={busy !== null || initialLoading} onClick={addServer}>
                  {tr("新建服务器")}
                </Button>
              }
            />
          ) : (
            <ul className="scroll-thin max-h-[22rem] space-y-1.5 overflow-y-auto p-2 @min-[840px]/mcp:max-h-[42rem]" aria-label={tr("服务器列表")}>
              {servers.map((server) => {
                const status = statuses[server.id] ?? statusAfterSave(server);
                const selected = server.id === selectedId;
                const serverDirty = JSON.stringify(server) !== JSON.stringify(savedServers.find((saved) => saved.id === server.id));
                return (
                  <li key={server.id}>
                    <button
                      type="button"
                      aria-pressed={selected}
                      onClick={() => {
                        setSelectedId(server.id);
                        setEditorIssue(null);
                        setActionError("");
                      }}
                      className={cn(
                        "w-full rounded-md border px-3 py-2.5 text-left transition-colors focus-visible:outline-accent",
                        selected ? "border-accent/40 bg-accent-soft" : "border-transparent hover:border-line hover:bg-surface-2",
                      )}
                    >
                      <div className="flex min-w-0 items-start justify-between gap-2">
                        <span className="min-w-0 break-words text-[12.5px] font-medium text-ink">{server.name || tr("未命名服务器")}</span>
                        <McpStatusBadge status={status} />
                      </div>
                      <span className="mt-1 block break-all font-mono text-[10.5px] leading-4 text-ink-3">{server.command || tr("尚未填写命令")}</span>
                      <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-ink-4">
                        <span>{tr("{count} 个参数", { count: server.args.length })}</span>
                        <span aria-hidden>·</span>
                        <span>{tr("{count} 个工具", { count: server.allowedTools.length })}</span>
                        {serverDirty ? <Badge tone="gold">{tr("未保存")}</Badge> : null}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>

        <div className="min-w-0">
          {selectedServer && selectedStatus ? (
            <McpServerEditor
              key={selectedServer.id}
              server={selectedServer}
              status={selectedStatus}
              dirty={dirty}
              busy={busy}
              issue={editorIssue?.serverId === selectedServer.id ? editorIssue : null}
              callResult={callResults[selectedServer.id]}
              callError={callErrors[selectedServer.id]}
              onPatch={(patch) => patchServer(selectedServer.id, patch)}
              onDelete={() => setPendingDelete(selectedServer)}
              onTest={requestTest}
              onDisconnect={() => void disconnectServer()}
              onCall={(tool, args) => callTool(tool, args)}
            />
          ) : !mcpApi.loading && !mcpApi.error ? (
            <Card className="flex min-h-56 items-center justify-center p-6 text-center text-[12.5px] text-ink-3">
              {tr("选择或新建一个 MCP 服务器。")}
            </Card>
          ) : null}
        </div>
      </div>

      <ConfirmDialog
        open={pendingConnect !== null}
        title={tr("确认运行 MCP 命令？")}
        description={
          <div className="space-y-3">
            <p>{tr("测试会立即启动「{name}」。请确认以下完整命令与参数：", { name: pendingConnect?.name ?? "" })}</p>
            {pendingConnect ? <CommandPreview server={pendingConnect} /> : null}
            <p>{tr("stdio 不是沙箱，进程以当前用户权限运行，可读取该用户有权访问的文件。请仅信任你检查过程序与来源的程序。")}</p>
          </div>
        }
        confirmText={tr("我确认风险，启动测试")}
        danger
        loading={busy === "connect"}
        onConfirm={() => void connectServer()}
        onClose={() => setPendingConnect(null)}
      />

      <ConfirmDialog
        open={pendingSave}
        title={tr("保存 MCP 配置？")}
        description={tr("保存会停止 {count} 个现有连接，且不会自动启动任何服务器。所有服务器配置会一次性写入。", { count: activeConnections })}
        confirmText={tr("保存并停止连接")}
        danger
        loading={busy === "save"}
        onConfirm={() => void persistServers()}
        onClose={() => setPendingSave(false)}
      />

      <ConfirmDialog
        open={pendingDelete !== null}
        title={tr("移除 MCP 服务器「{name}」？", { name: pendingDelete?.name ?? "" })}
        description={tr("服务器将从本地草稿中移除；点击“保存更改”后生效。保存时现有连接会停止。")}
        confirmText={tr("移除服务器")}
        danger
        onConfirm={confirmDelete}
        onClose={() => setPendingDelete(null)}
      />

      <ConfirmDialog
        open={discardAction !== null}
        title={tr("放弃未保存的 MCP 更改？")}
        description={discardAction === "refresh"
          ? tr("放弃更改并重新读取已保存配置。")
          : tr("新建、编辑和移除的服务器更改都会丢失；已保存配置与连接状态不变。")}
        confirmText={tr("放弃更改")}
        danger
        onConfirm={() => {
          if (discardAction === "refresh") {
            discardChanges();
            void refreshServers();
          } else {
            discardChanges();
          }
        }}
        onClose={() => setDiscardAction(null)}
      />
    </div>
  );
}
