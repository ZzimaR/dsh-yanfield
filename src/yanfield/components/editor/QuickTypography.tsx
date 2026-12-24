"use client"

import * as React from "react"
import { Popover } from "@/components/ui/kit"
import { ParagraphSpacing, TypeSliders } from "@/components/settings/TypographyControls"
import { useT } from "@/lib/i18n"
import type { AppSettings } from "@/lib/types"

type Props = { settings: AppSettings; update: (patch: Partial<AppSettings>) => void }

export function QuickTypography(props: Props) {
  const tr = useT()
  return <Popover title={tr("正文排版")} width={272} align="before" trigger={
    <button type="button" aria-haspopup="dialog" aria-label={tr("正文排版")} title={tr("正文排版")}
      className="h-7 rounded-md px-2 font-serif text-base text-ink-2 hover:bg-surface-2">Aa</button>
  }>
    {() => <TypographyPanel {...props} />}
  </Popover>
}

function TypographyPanel({ settings, update }: Props) {
  const tr = useT()
  const [original] = React.useState(() => {
    const { proseFont, editorFontSize, editorLineHeight, editorLetterSpacing, paragraphSpacing } = settings
    return { proseFont, editorFontSize, editorLineHeight, editorLetterSpacing, paragraphSpacing }
  })
  return <div className="space-y-3 p-3">
    <div className="flex items-center justify-between">
      <h3 className="text-sm font-medium text-ink">{tr("正文排版")}</h3>
      <button type="button" className="text-xs text-ink-3 hover:text-accent" onClick={() => update(original)}>{tr("还原本次调整")}</button>
    </div>
    <div className="flex gap-1 rounded-md bg-surface-2 p-1" role="group" aria-label={tr("正文字体")}>
      {(["serif", "sans"] as const).map(font => <button key={font} type="button"
        className="flex-1 rounded py-1 text-sm text-ink-2 aria-pressed:bg-surface aria-pressed:shadow-xs"
        data-initial-focus={settings.proseFont === font || undefined}
        aria-pressed={settings.proseFont === font} onClick={() => update({ proseFont: font })}>
        <span className={font === "serif" ? "font-serif" : "font-sans"}>{tr(font === "serif" ? "宋体" : "黑体")}</span>
      </button>)}
    </div>
    <TypeSliders settings={settings} update={update} />
    <ParagraphSpacing settings={settings} update={update} />
  </div>
}
