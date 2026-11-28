"use client";

import * as React from "react";
import { ExternalLink, Info, ShieldCheck, Sparkles } from "lucide-react";
import { InkstoneMark } from "@/components/brand/InkstoneMark";
import { Badge, Card } from "@/components/ui/kit";
import { GITHUB_URL, DOCS_URL, ISSUES_URL, VERSION } from "@/components/landing/constants";
import { BUILD_STAMP } from "@/lib/build-info";
import { useT } from "@/lib/i18n";
import { isStandaloneApp } from "@/lib/app-mode";

const STACK = ["DeepSeek Harness", "React", "TypeScript", "Tailwind CSS v4", "TipTap", "SQLite", "lucide-react"];

/** build 脚本写的是 UTC 时间，展示成本地时间更好核对。 */
function buildStampLabel(stamp: string): string {
  const parsed = Date.parse(stamp);
  if (Number.isNaN(parsed)) return stamp;
  return new Date(parsed).toLocaleString("zh-CN", { hour12: false });
}

const CREDITS = [
  { name: "React", note: "写作台界面" },
  { name: "TipTap", note: "沉浸式块级编辑器" },
  { name: "Tailwind CSS", note: "设计 token 与排版系统" },
  { name: "lucide-react", note: "图标" },
  { name: "node:sqlite", note: "零依赖本地数据库" },
  { name: "所有开源作者", note: "以及每一位愿意把故事写下去的人" },
];

export function AboutSection() {
  const tr = useT();
  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-serif text-lg text-ink">{tr("关于")}</h2>
        <p className="mt-1 text-[12px] leading-6 text-ink-3">{isStandaloneApp()
          ? tr("砚田是本地运行的长篇写作台。书稿留在本机，模型用你配置的 DeepSeek 或本地推理服务。")
          : tr("砚田是 DeepSeek Harness 里的写作台。书稿留在本机，模型用当前 profile 里已经配好的服务。")}</p>
      </div>

      <Card className="p-4">
        <div className="flex flex-wrap items-center gap-2">
          <InkstoneMark className="size-9" />
          <div>
            <p className="font-serif text-[15px] text-ink">{tr("砚田 Yanfield")}</p>
            <p className="font-mono text-[10.5px] text-ink-3">{VERSION} · {tr("不可商用")}</p>
          </div>
          <Badge tone="jade">{tr("源码公开")}</Badge>
          <Badge tone="gold">{tr("本地优先")}</Badge>
        </div>
        <dl className="mt-3.5 space-y-2 border-t border-line pt-3 text-[12px]">
          <div className="flex items-center justify-between gap-3">
            <dt className="text-ink-3">{tr("仓库")}</dt>
            <dd>
              <a
                href={GITHUB_URL}
                target="_blank"
                rel="noreferrer noopener"
                className="inline-flex items-center gap-1 text-accent link-underline"
              >
                {GITHUB_URL.replace("https://", "")}
                <ExternalLink className="size-3" aria-hidden />
              </a>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-ink-3">{tr("文档")}</dt>
            <dd>
              <a href={DOCS_URL} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-accent link-underline">
                {tr("使用说明")}
                <ExternalLink className="size-3" aria-hidden />
              </a>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-ink-3">{tr("问题反馈")}</dt>
            <dd>
              <a href={ISSUES_URL} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-accent link-underline">
                GitHub Issues
                <ExternalLink className="size-3" aria-hidden />
              </a>
            </dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-ink-3">{tr("构建")}</dt>
            <dd className="font-mono text-[11px] text-ink-2">{buildStampLabel(BUILD_STAMP)}</dd>
          </div>
          <div className="flex items-center justify-between gap-3">
            <dt className="text-ink-3">{tr("许可证")}</dt>
            <dd className="text-ink-2">{tr("PolyForm Noncommercial 1.0.0 · 可自己用、修改与分享，不可商用")}</dd>
          </div>
        </dl>
      </Card>

      <Card className="p-4">
        <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
          <ShieldCheck className="size-3.5 text-ink-3" aria-hidden />
          {tr("你的数据属于你")}
        </h3>
        <p className="mt-1.5 text-[12px] leading-6 text-ink-2">
          {isStandaloneApp()
            ? tr("书稿与设定只保存在本机 SQLite；API Key 由操作系统加密后写入数据库，没有账号、没有云端同步、没有遥测。")
            : tr("书稿、设定与 API Key 都只保存在本机 SQLite 文件中，没有账号、没有云端同步、没有遥测。")}{" "}
          {isStandaloneApp()
            ? tr("停服后可以整库备份或迁移到另一台电脑；迁移后请重新填写 API Key，并勿将数据库提交到公开仓库。")
            : tr("停服后可以整库备份或迁移到另一台电脑；数据库含明文 API Key，请勿提交到公开仓库。")}
        </p>
      </Card>

      <Card className="p-4">
        <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
          <Info className="size-3.5 text-ink-3" aria-hidden />
          {tr("技术栈")}
        </h3>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          {STACK.map((item) => (
            <span key={item} className="rounded-sm border border-line bg-surface-2 px-2 py-0.5 font-mono text-[10.5px] text-ink-3">
              {item}
            </span>
          ))}
        </div>
      </Card>

      <Card className="p-4">
        <h3 className="flex items-center gap-1.5 text-[13px] font-medium text-ink">
          <Sparkles className="size-3.5 text-ink-3" aria-hidden />
          {tr("致谢")}
        </h3>
        <ul className="mt-2.5 grid gap-1.5 sm:grid-cols-2">
          {CREDITS.map((credit) => (
            <li key={credit.name} className="text-[11.5px] text-ink-3">
              <span className="text-ink-2">{tr(credit.name)}</span>
              <span className="text-ink-3"> — {tr(credit.note)}</span>
            </li>
          ))}
        </ul>
        <p className="mt-3 border-t border-line pt-2.5 text-[11px] text-ink-3">
          {tr("若砚田帮你把一本书写完，欢迎回仓库点一颗星，或提交你改好的提示词。")}
        </p>
      </Card>
    </div>
  );
}
