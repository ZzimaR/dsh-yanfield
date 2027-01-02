"use client"

import { useState } from "react"
import { ChevronDown, LockKeyhole } from "lucide-react"
import { Dialog, Dropdown } from "@/components/ui/kit"
import { modeLabels, taskModes, type TaskMode } from "@/lib/ai/agent/mode"
import { useT } from "@/lib/i18n"

export function TaskModeMenu({ value, onChange, disabled }: {
  value: TaskMode
  onChange: (mode: TaskMode) => void
  disabled: boolean
}) {
  const tr = useT()
  const [advanced, setAdvanced] = useState(false)
  const readOnly = value === "research" || value === "review"
  const label = value === "auto" ? tr("智能协作") : readOnly ? tr("只读分析") : tr(modeLabels[value])
  return <>
    <Dropdown align="start" width={236} trigger={
      <button type="button" disabled={disabled} aria-label={tr("任务模式 · {mode}", { mode: label })}
        className="inline-flex max-w-44 items-center gap-1 rounded-md px-1 py-1 text-[11px] text-ink-2 hover:bg-surface-2">
        {readOnly && <LockKeyhole className="size-3 shrink-0" />}
        <span className="truncate">{label}</span><ChevronDown className="size-3 shrink-0" />
      </button>
    } items={[
      { label: tr("智能协作"), onSelect: () => onChange("auto") },
      { label: tr(modeLabels.quick), onSelect: () => onChange("quick") },
      { label: tr("只读分析"), onSelect: () => onChange("research") },
      { separator: true },
      { label: tr("高级任务模式"), onSelect: () => setAdvanced(true) },
    ]} />
    <Dialog open={advanced} onClose={() => setAdvanced(false)} title={tr("高级任务模式")}
      description={tr("限制本次对话可生成的候选类型。随时切回智能协作。")} width={400}>
      {taskModes.filter(mode => mode !== "auto" && mode !== "quick" && mode !== "research").map(mode =>
        <button type="button" key={mode} aria-pressed={mode === value}
          className="block w-full rounded-md px-3 py-2 text-left text-sm text-ink hover:bg-surface-2 aria-pressed:text-jade"
          onClick={() => { onChange(mode); setAdvanced(false) }}>{tr(modeLabels[mode])}</button>)}
    </Dialog>
  </>
}
