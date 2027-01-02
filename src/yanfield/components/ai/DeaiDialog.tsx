"use client"

import * as React from "react"
import { Button, Dialog } from "@/components/ui/kit"
import { deaiLevels, type DeaiLevel } from "@/lib/ai/deai"
import { useT } from "@/lib/i18n"

const levels = {
  light: { label: "轻度", description: "只精简套话和赘词，保留句式与段落。" },
  standard: { label: "标准", description: "删掉套路反应和多余的点题，保留原有细节。" },
  deep: { label: "深度", description: "可拆句、重组句式和调整节奏，保留视角与事件顺序。" },
}

export function DeaiDialog({ onClose, onConfirm }: {
  onClose: () => void
  onConfirm: (level: DeaiLevel, label: string) => void
}) {
  const tr = useT()
  const [level, setLevel] = React.useState<DeaiLevel>("standard")
  const name = React.useId()
  return (
    <Dialog open title={tr("去 AI 味")} width={460} onClose={onClose}
      description={tr("仅改选区。检测到数字或对白变化时保留原文，接受前请核对事实。")}
      footer={<>
        <Button variant="ghost" onClick={onClose}>{tr("取消")}</Button>
        <Button onClick={() => onConfirm(level, tr(levels[level].label))}>{tr("生成改稿")}</Button>
      </>}>
      <fieldset className="space-y-2">
        <legend className="sr-only">{tr("改稿力度")}</legend>
        {deaiLevels.map(value => (
          <label key={value} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${value === level ? "border-ink/50 bg-ink/5" : "border-line"}`}>
            <input className="mt-1" type="radio" name={name} checked={value === level} onChange={() => setLevel(value)} />
            <span className="text-sm font-medium text-ink">
              {tr(levels[value].label)}
              <span className="mt-1 block text-xs font-normal leading-relaxed text-ink-2">{tr(levels[value].description)}</span>
            </span>
          </label>
        ))}
      </fieldset>
    </Dialog>
  )
}
