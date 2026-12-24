"use client"

import { Slider } from "@/components/ui/kit"
import { useT } from "@/lib/i18n"
import type { AppSettings } from "@/lib/types"

type Props = { settings: AppSettings; update: (patch: Partial<AppSettings>) => void }

export function TypeSliders({ settings, update }: Props) {
  const tr = useT()
  return <>
    <Slider
      label={tr("字号")}
      min={14}
      max={32}
      step={1}
      value={settings.editorFontSize}
      hint={`${settings.editorFontSize}px`}
      onChange={(value) => update({ editorFontSize: value })}
    />
    <Slider
      label={tr("行高")}
      min={1.2}
      max={3}
      step={0.05}
      value={settings.editorLineHeight}
      hint={settings.editorLineHeight.toFixed(2)}
      onChange={(value) => update({ editorLineHeight: value })}
    />
    <Slider
      label={tr("字间距")}
      min={0}
      max={0.1}
      step={0.005}
      value={settings.editorLetterSpacing}
      hint={`${Number(settings.editorLetterSpacing.toFixed(3))}em`}
      onChange={(value) => update({ editorLetterSpacing: value })}
    />
  </>
}

export function ParagraphSpacing({ settings, update }: Props) {
  const tr = useT()
  return (
    <Slider
      label={tr("段落间距")}
      min={0}
      max={40}
      step={2}
      value={settings.paragraphSpacing}
      hint={`${settings.paragraphSpacing}px`}
      onChange={(value) => update({ paragraphSpacing: value })}
    />
  )
}
