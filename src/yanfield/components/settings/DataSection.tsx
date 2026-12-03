"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Copy, Download, FileText, FolderOpen, HardDriveDownload, RefreshCw, TriangleAlert, Upload } from "lucide-react";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  Select,
  Skeleton,
  useToast,
} from "@/components/ui/kit";
import { apiPost, notifyDataChanged, useApi } from "@/lib/client/api";
import { useT } from "@/lib/i18n";
import type { Novel, SystemInfo } from "@/lib/types";
import { formatWords } from "@/lib/ui/cn";
import { downloadNovelExport } from "@/components/library/utils";
import type { NovelListResponse } from "@/components/library/types";
import { ImportDialog } from "@/components/import/ImportDialog";
import { BackupSection } from "./BackupSection";
import { BackupScheduleSection } from "./BackupScheduleSection";
import { RecoverySection } from "./RecoverySection";
import { navigateAfterSaving, useEditorSaveGuard } from "@/lib/editor/navigation";
import { isStandaloneApp, getDesktopBridge, isDesktopApp, type DesktopBridgeInfo } from "@/lib/app-mode";

export function DataSection({ saveSettings }: { saveSettings: () => Promise<void> }) {
  const tr = useT();
  const router = useRouter();
  const { toast } = useToast();
  const saveGuard = useEditorSaveGuard();
  const novelsApi = useApi<NovelListResponse>("/api/novels");
  const systemApi = useApi<SystemInfo>("/api/system");
  const [openingDir, setOpeningDir] = React.useState(false);
  const [desktopInfo, setDesktopInfo] = React.useState<DesktopBridgeInfo | null>(null);
  const [portableBusy, setPortableBusy] = React.useState(false);
  const [portableConfirm, setPortableConfirm] = React.useState(false);
  const [importOpen, setImportOpen] = React.useState(false);

  React.useEffect(() => {
    if (!isDesktopApp()) return;
    void getDesktopBridge()?.getInfo().then(setDesktopInfo).catch(() => undefined);
  }, []);

  const [demoOpen, setDemoOpen] = React.useState(false);
  const [demoLoading, setDemoLoading] = React.useState(false);

  const novels = novelsApi.data?.items ?? [];

  const createDemo = async () => {
    setDemoLoading(true);
    try {
      await saveGuard.flush();
      const novel = await apiPost<Novel>("/api/demo", {});
      notifyDataChanged("novels");
      void novelsApi.refresh();
      toast({ title: tr("示例作品已生成"), description: tr("《潮信》可以直接打开试写。"), tone: "success" });
      setDemoOpen(false);
      router.push(`/novel/${novel.id}`);
    } catch (cause) {
      toast({
        title: tr("生成失败"),
        description: cause instanceof Error ? cause.message : tr("请稍后再试"),
        tone: "error",
      });
    } finally {
      setDemoLoading(false);
    }
  };

  const openNovel = (novelId: string) => {
    void navigateAfterSaving(saveGuard.flush, () => router.push(`/novel/${novelId}`)).catch((cause) => {
      toast({
        title: tr("无法打开作品"),
        description: cause instanceof Error ? cause.message : tr("请检查当前章节的保存状态。"),
        tone: "error",
      });
    });
  };

  const exportNovels = async (novelIds: string[], format: "md" | "txt") => {
    try {
      await saveGuard.flush();
      novelIds.forEach((novelId) => downloadNovelExport(novelId, { format, scope: "book" }));
    } catch (cause) {
      toast({
        title: tr("无法导出作品"),
        description: cause instanceof Error ? cause.message : tr("请检查当前章节的保存状态。"),
        tone: "error",
      });
    }
  };

  const copyDbPath = async () => {
    const dbPath = systemApi.data?.dbPath;
    if (!dbPath) return;
    try {
      await navigator.clipboard.writeText(dbPath);
      toast({ title: tr("已复制数据库路径"), description: tr("复制路径本身不会备份数据。"), tone: "success" });
    } catch {
      toast({ title: tr("复制失败"), description: dbPath, tone: "error" });
    }
  };

  const openDataDir = async () => {
    setOpeningDir(true);
    try {
      await apiPost("/api/system", { action: "open-data-dir" });
    } catch (cause) {
      toast({
        title: tr("无法打开文件夹"),
        description: cause instanceof Error ? cause.message : systemApi.data?.dataDir,
        tone: "error",
      });
    } finally {
      setOpeningDir(false);
    }
  };

  const togglePortable = async () => {
    const bridge = getDesktopBridge();
    if (!bridge || !desktopInfo) return;
    setPortableBusy(true);
    try {
      const result = await bridge.setPortable(!desktopInfo.portable);
      if (!result.ok) throw new Error(result.error || tr("切换便携模式失败"));
      setPortableConfirm(false);
      if (result.restarting) toast({ title: tr("即将重启"), tone: "success" });
    } catch (cause) {
      toast({ title: tr("切换便携模式失败"), description: cause instanceof Error ? cause.message : tr("请稍后再试"), tone: "error" });
    } finally {
      setPortableBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-serif text-lg text-ink">{tr("数据")}</h2>
        <p className="mt-1 text-[12px] leading-6 text-ink-3">
          {tr("书稿是本地文件：可以整库备份、导出 Markdown，也可以把已有的书稿导入进来。")}
        </p>
      </div>

      <BackupSection novels={novels} saveSettings={saveSettings} refresh={() => void novelsApi.refresh()} />
      {isStandaloneApp() ? <BackupScheduleSection /> : null}
      <RecoverySection prepare={async () => {
        await saveGuard.flush();
        await saveSettings();
      }} />

      {isDesktopApp() ? (
        <Card className="p-4">
          <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
            <FolderOpen className="size-3.5 text-ink-3" aria-hidden />
            {tr("便携模式")}
          </h3>
          <p className="mt-1.5 text-[12px] leading-6 text-ink-2">
            {tr("把数据库和图片资产放到程序旁的 data 文件夹，复制整个程序文件夹即可迁移书稿。API Key 仍绑定本机凭据库，不会随便携目录迁移。切换后会重启应用。")}
          </p>
          <p className="mt-1 text-[11px] text-ink-3">
            {desktopInfo?.portable ? tr("当前使用程序旁的便携数据目录。") : tr("当前使用系统用户数据目录。")}
          </p>
          <div className="mt-2.5">
            <Button
              variant={desktopInfo?.portable ? "ghost" : "secondary"}
              size="sm"
              loading={portableBusy}
              disabled={!desktopInfo || portableBusy}
              onClick={() => setPortableConfirm(true)}
            >
              {desktopInfo?.portable ? tr("退出便携模式") : tr("启用便携模式")}
            </Button>
          </div>
        </Card>
      ) : null}

      <Card className="p-4">
        <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
          <HardDriveDownload className="size-3.5 text-ink-3" aria-hidden />
          {tr("本地备份")}
        </h3>
        <p className="mt-1.5 text-[12px] leading-6 text-ink-2">
          {tr("全部书稿和设置保存在下面这个数据库文件里{location}；API Key 不进入这个数据库。", {
            location: systemApi.data?.customDbPath ? tr("（自定义位置）") : "",
          })}
        </p>
        <p className="mt-1.5 break-all rounded-sm bg-surface-2 px-2 py-1.5 font-mono text-[11px] text-ink" data-testid="db-path">
          {systemApi.data?.dbPath ?? (systemApi.error ? tr("无法读取数据库位置") : tr("读取中…"))}
        </p>
        <p className="mt-1.5 text-[12px] leading-6 text-ink-2">
          {tr("备份时先停服，再复制整个文件夹（含可能存在的 -wal / -shm 文件）；运行中请使用 SQLite 在线备份，不要直接复制文件。")}
          {" "}
          {systemApi.data?.secretStorageMode === "os_keychain"
            ? tr("API Key 由操作系统凭据保险箱加密，独立存放在 secrets.enc.json，不进入书稿数据库。")
            : systemApi.data?.secretStorageMode === "env_master_key"
              ? tr("API Key 使用 YANFIELD_SECRET_KEY 派生的主密钥加密，独立存放在 secrets.enc.json，不进入书稿数据库。")
              : systemApi.data?.secretStorageMode === "host_env"
                ? tr("当前模型服务使用环境变量托管密钥，未写入本地数据库。")
                : systemApi.data
                  ? tr("API Key 使用本地独立主密钥文件（AES-256-GCM）加密，独立存放在 secrets.enc.json，不进入书稿数据库；主密钥与密文同目录，无法防止整个数据目录被整体拷走。")
                  : null}
        </p>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <Button
            variant="secondary"
            size="sm"
            icon={<FolderOpen className="size-3.5" />}
            disabled={!systemApi.data || openingDir}
            onClick={() => void openDataDir()}
          >
            {tr("打开所在文件夹")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon={<Copy className="size-3.5" />}
            disabled={!systemApi.data}
            onClick={() => void copyDbPath()}
          >
            {tr("复制路径")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            icon={<RefreshCw className="size-3.5" />}
            disabled={novels.length === 0}
            onClick={() => void exportNovels(novels.map((novel) => novel.id), "md")}
          >
            {tr("导出全部作品（Markdown）")}
          </Button>
        </div>
      </Card>

      <Card className="p-4">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
            <Download className="size-3.5 text-ink-3" aria-hidden />
            {tr("导出作品")}
          </h3>
          <span className="text-[11px] text-ink-3">{tr("{count} 部作品", { count: novels.length })}</span>
        </div>
        {novelsApi.loading && novels.length === 0 ? (
          <div className="mt-3 space-y-2">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        ) : novels.length === 0 ? (
          <p className="mt-3 rounded-md border border-dashed border-line px-3 py-5 text-center text-[12px] text-ink-3">
            {tr("还没有作品可导出。")}
          </p>
        ) : (
          <ul className="mt-2 divide-y divide-line/70">
            {novels.map((novel) => (
              <li key={novel.id} className="flex items-center gap-3 py-2.5">
                <FileText className="size-3.5 shrink-0 text-ink-3" aria-hidden />
                <Link
                  href={`/novel/${novel.id}`}
                  onNavigate={(event) => {
                    event.preventDefault();
                    openNovel(novel.id);
                  }}
                  className="min-w-0 flex-1 truncate text-[12.5px] text-ink hover:text-accent"
                >
                  {novel.title}
                </Link>
                <Badge tone="default">{tr(novel.genre)}</Badge>
                <span className="hidden shrink-0 font-mono text-[10.5px] text-ink-3 @min-[640px]/settings:inline">
                  {tr("{words} 字", { words: formatWords(novel.wordCount ?? 0) })}
                </span>
                <div className="flex shrink-0 gap-1">
                  <Button variant="ghost" size="sm" onClick={() => void exportNovels([novel.id], "md")}>
                    MD
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => void exportNovels([novel.id], "txt")}>
                    TXT
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card className="p-4">
        <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
          <Upload className="size-3.5 text-ink-3" aria-hidden />
          {tr("导入书稿")}
        </h3>
        <p className="mt-1.5 text-[11.5px] leading-5 text-ink-3">
          {tr("支持 TXT、Markdown、ZIP、GZ、EPUB、DOCX；先预览并勾选章节，再新建作品或追加到已有卷。")}
        </p>
        <div className="mt-2.5">
          <Button variant="secondary" size="sm" icon={<Upload className="size-3.5" />} onClick={() => setImportOpen(true)} data-yf-import-entry="settings">
            {tr("导入书稿")}
          </Button>
        </div>
      </Card>

      <Card className="border-danger/25 p-4">
        <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-danger">
          <TriangleAlert className="size-3.5" aria-hidden />
          {tr("危险区")}
        </h3>
        <p className="mt-1.5 text-[11.5px] leading-5 text-ink-3">
          {tr("重新生成示例作品《潮信》：会新增一部演示用的作品与章节，不会删除你已有的内容。")}
        </p>
        <div className="mt-2.5 flex flex-wrap gap-2">
          <Button variant="danger" size="sm" icon={<RefreshCw className="size-3.5" />} onClick={() => setDemoOpen(true)}>
            {tr("重新生成示例作品")}
          </Button>
        </div>
      </Card>

      <ImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        defaultTargetMode="existing"
        onImported={(result) => {
          setImportOpen(false);
          void novelsApi.refresh();
          router.push(`/novel/${result.novelId}`);
        }}
      />

      <ConfirmDialog
        open={portableConfirm}
        title={desktopInfo?.portable ? tr("退出便携模式") : tr("启用便携模式")}
        description={desktopInfo?.portable
          ? tr("退出后恢复使用系统用户数据目录；便携文件夹里的数据会保留。")
          : tr("启用后会将当前数据库和图片资产复制到程序旁的 data 文件夹（原有数据保留）；模型 API Key 不会迁移，请在切换后重新填写，或通过上方带密钥的加密备份导入。")}
        confirmText={desktopInfo?.portable ? tr("退出便携模式") : tr("启用便携模式")}
        loading={portableBusy}
        onConfirm={() => void togglePortable()}
        onClose={() => { if (!portableBusy) setPortableConfirm(false) }}
      />

      <ConfirmDialog
        open={demoOpen}
        title={tr("重新生成示例作品")}
        description={tr("会创建一部新的示例作品《潮信》，不影响现有作品。")}
        confirmText={tr("生成示例")}
        loading={demoLoading}
        onConfirm={() => void createDemo()}
        onClose={() => setDemoOpen(false)}
      />
    </div>
  );
}
