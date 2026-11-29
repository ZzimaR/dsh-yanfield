"use client";

import * as React from "react";
import { Download } from "lucide-react";
import { Button, Dialog, Input, Segmented, Select, useToast } from "@/components/ui/kit";
import { getYanfieldLocale, useT, type Translate } from "@/lib/i18n";
import { downloadNovelEpub } from "./utils";

interface ChapterOption {
  id: string;
  title: string;
  volumeTitle: string;
}

interface ExportEpubDialogProps {
  open: boolean;
  novelId: string;
  volumes: Array<{ id: string; title: string; chapters: Array<{ id: string; title: string }> }>;
  looseChapters: Array<{ id: string; title: string }>;
  onClose: () => void;
}

function errorMessage(cause: unknown, tr: Translate): string {
  return cause instanceof Error ? tr(cause.message) : tr("导出失败，请稍后重试。");
}

export function ExportEpubDialog({ open, novelId, volumes, looseChapters, onClose }: ExportEpubDialogProps) {
  const tr = useT();
  const { toast } = useToast();
  const [scope, setScope] = React.useState<"book" | "chapter">("book");
  const [chapterId, setChapterId] = React.useState("");
  const [language, setLanguage] = React.useState("und");
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState("");
  const chapters = React.useMemo<ChapterOption[]>(() => [
    ...volumes.flatMap((volume) => volume.chapters.map((chapter) => ({ id: chapter.id, title: chapter.title, volumeTitle: volume.title }))),
    ...looseChapters.map((chapter) => ({ id: chapter.id, title: chapter.title, volumeTitle: tr("未分卷") })),
  ], [looseChapters, tr, volumes]);

  React.useEffect(() => {
    if (!open) return;
    setScope("book");
    setChapterId(chapters[0]?.id ?? "");
    setLanguage("und");
    setError("");
  }, [chapters, open]);

  const exportEpub = async () => {
    if (busy) return;
    const code = language.trim();
    if (!/^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(code)) {
      setError(tr("请输入有效的 BCP 47 语言代码，例如 zh-CN、en 或 und。"));
      return;
    }
    if (scope === "chapter" && !chapterId) {
      setError(tr("请选择要导出的章节。"));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await downloadNovelEpub(novelId, { scope, id: scope === "chapter" ? chapterId : undefined, language: code, locale: getYanfieldLocale() });
      toast({ title: tr("EPUB 已导出"), tone: "success" });
      onClose();
    } catch (cause) {
      setError(errorMessage(cause, tr));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => { if (!busy) onClose() }}
      title={tr("导出 EPUB")}
      description={tr("生成可在阅读器中打开的 EPUB 3 文件；书稿内容不会被翻译。")}
      width={560}
      footer={
        <>
          <Button variant="ghost" disabled={busy} onClick={onClose}>{tr("取消")}</Button>
          <Button variant="primary" icon={<Download className="size-3.5" aria-hidden />} loading={busy} disabled={!chapters.length} onClick={() => void exportEpub()}>
            {tr("导出 EPUB")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <p className="mb-1.5 text-[12px] font-medium text-ink-2">{tr("导出范围")}</p>
          <Segmented
            value={scope}
            onChange={(value) => setScope(value as "book" | "chapter")}
            options={[
              { value: "book", label: tr("整部作品") },
              { value: "chapter", label: tr("单个章节") },
            ]}
          />
        </div>
        {scope === "chapter" ? (
          <Select
            label={tr("选择章节")}
            value={chapterId}
            onChange={(event) => setChapterId(event.target.value)}
            options={chapters.map((chapter) => ({ value: chapter.id, label: `${chapter.volumeTitle} · ${chapter.title}` }))}
          />
        ) : null}
        <Input
          label={tr("内容语言")}
          value={language}
          maxLength={35}
          spellCheck={false}
          placeholder="zh-CN / en / ja / und"
          hint={tr("使用 BCP 47 语言代码；不确定时填 und。界面语言不用于推断书稿语言。")}
          onChange={(event) => setLanguage(event.target.value)}
        />
        <p className="rounded-md border border-line bg-surface-2 px-3 py-2 text-[11.5px] leading-5 text-ink-3">
          {tr("EPUB 只包含作品元数据、卷章目录与正文；不包含章纲、设定、批注、聊天、AI 日志、API Key 或本地路径。")}
        </p>
        {!chapters.length ? <p className="rounded-md border border-gold/25 bg-gold/5 px-3 py-2 text-[12px] leading-5 text-gold">{tr("没有可导出的章节")}</p> : null}
        {error ? <p role="alert" className="rounded-md border border-danger/25 bg-danger/5 px-3 py-2 text-[12px] leading-5 text-danger">{error}</p> : null}
      </div>
    </Dialog>
  );
}
