"use client";

import * as React from "react";
import { ArrowUpRight, Package, RefreshCw, X } from "lucide-react";
import { version } from "@/package.json";
import { Button, IconButton, useToast } from "@/components/ui/kit";
import { useEditorSaveGuard } from "@/lib/editor/navigation";
import { useT } from "@/lib/i18n";
import { GITHUB_URL } from "@/components/landing/constants";

export type PluginUpdateCheck =
  | { status: "available"; version: string }
  | { status: "current" | "unavailable" | "error" };

export interface PluginUpdateHost {
  check: (force?: boolean) => Promise<PluginUpdateCheck>;
  open: () => boolean;
}

const dismissalKey = "yanfield:dismissed-update";
const PluginUpdateContext = React.createContext<{
  result?: PluginUpdateCheck;
  checking: boolean;
  dismissed?: string | null;
  dismiss: (version: string) => void;
  check: (force?: boolean) => void;
  open: () => boolean;
}>({ checking: false, check: () => {}, dismiss: () => {}, open: () => false });

export function PluginUpdatesProvider({ host, children }: { host: PluginUpdateHost; children: React.ReactNode }) {
  const [result, setResult] = React.useState<PluginUpdateCheck>();
  const [checking, setChecking] = React.useState(false);
  const [dismissed, setDismissed] = React.useState<string | null>(() => {
    try { return window.localStorage.getItem(dismissalKey); } catch { return null; }
  });
  const dismiss = (version: string) => {
    setDismissed(version);
    try { window.localStorage.setItem(dismissalKey, version); } catch { /* In-memory dismissal still applies. */ }
  };
  const pending = React.useRef(false);
  const check = React.useCallback((force = false) => {
    if (pending.current) return;
    pending.current = true;
    setChecking(true);
    void host.check(force).then(setResult, () => setResult({ status: "error" })).finally(() => {
      pending.current = false;
      setChecking(false);
    });
  }, [host]);
  return <PluginUpdateContext.Provider value={{ result, checking, check, dismissed, dismiss, open: host.open }}>
    {children}
  </PluginUpdateContext.Provider>;
}

function UpdateButton({ compact = false }: { compact?: boolean }) {
  const tr = useT();
  const { open, result } = React.useContext(PluginUpdateContext);
  const saveGuard = useEditorSaveGuard();
  const { toast } = useToast();
  const [opening, setOpening] = React.useState(false);
  const [fallback, setFallback] = React.useState(false);

  return fallback ? <a className="inline-flex items-center gap-1 text-[12px] text-ink link-underline"
    href={`${GITHUB_URL}/releases`} target="_blank" rel="noreferrer noopener">
    {tr("查看发布记录")}<ArrowUpRight className="size-3" aria-hidden />
  </a> : <Button size="sm" loading={opening} icon={<ArrowUpRight className="size-3.5" aria-hidden />} onClick={() => {
    setOpening(true);
    void saveGuard.flush().then(() => {
      if (!open()) setFallback(true);
    }).catch(() => toast({ title: tr("保存失败"), tone: "error" })).finally(() => setOpening(false));
  }} aria-label={compact ? tr("前往插件更新") : undefined}>{compact && result?.status === "available"
    ? <span className="hidden @min-[640px]/editor-header:inline">{tr("更新 v{version}", { version: result.version })}</span>
    : tr("前往插件更新")}</Button>;
}

export function LibraryUpdateNotice() {
  const tr = useT();
  const { check, result, dismissed, dismiss } = React.useContext(PluginUpdateContext);

  React.useEffect(() => {
    const handle = window.setTimeout(check, 500);
    return () => window.clearTimeout(handle);
  }, [check]);

  if (result?.status !== "available" || result.version === dismissed) return null;
  return <aside aria-label={tr("砚田更新")} className="mt-5 flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg border border-line bg-surface px-3.5 py-2.5">
    <Package className="size-4 shrink-0 text-ink-3" aria-hidden />
    <p className="min-w-0 flex-1 text-[12.5px] text-ink">{tr("砚田有新版本 v{version}", { version: result.version })}</p>
    <UpdateButton />
    <IconButton label={tr("关闭此版本的提示")} size="sm" onClick={() => dismiss(result.version)}><X className="size-3.5" aria-hidden /></IconButton>
  </aside>;
}

export function EditorUpdateNotice() {
  const { check, result, dismissed } = React.useContext(PluginUpdateContext);
  React.useEffect(() => {
    if (result) return;
    const handle = window.setTimeout(check, 500);
    return () => window.clearTimeout(handle);
  }, [check, result]);
  return result?.status === "available" && result.version !== dismissed ? <UpdateButton compact /> : null;
}

export function PluginUpdateStatus() {
  const tr = useT();
  const { check, checking, result } = React.useContext(PluginUpdateContext);
  const message = result?.status === "available" ? tr("砚田有新版本 v{version}", { version: result.version })
    : result?.status === "current" ? tr("已是最新兼容版本")
      : result?.status === "unavailable" ? tr("可在 Harness 的插件页面管理当前安装")
        : result?.status === "error" ? tr("暂时无法检查更新，请稍后重试") : "";
  return <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
    <div className="text-[12px] text-ink-3">
      <p>{tr("当前版本 v{version}", { version })}</p>
      <p aria-live="polite">{message}</p>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <Button size="sm" variant="ghost" loading={checking} icon={<RefreshCw className="size-3.5" aria-hidden />} onClick={() => check(true)}>{tr("检查更新")}</Button>
      {result?.status === "available" || result?.status === "unavailable" ? <UpdateButton /> : null}
    </div>
  </div>;
}
