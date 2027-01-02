"use client"

import { useState } from "react"
import { ChevronDown, Columns2, Compass, Eraser, Gauge, Layers, ListTree, PenLine, Sparkles } from "lucide-react"
import { WriterCompare, type WithSavedChapter } from "./WriterCompare"
import { Button, Dropdown } from "@/components/ui/kit"
import { useEditorBridge } from "@/lib/editor/bridge"
import { handToAssistant } from "@/lib/editor/hand-off"
import { useT } from "@/lib/i18n"
import type { ContextConfig } from "@/lib/types"
import { cn } from "@/lib/ui/cn"
import { editorShortcut, shortcutLabels, type EditorShortcut } from "./editor-shortcuts"

const icons = {
  continue: PenLine, expand: Layers, polish: Sparkles, deai: Eraser,
  diagnose: Gauge, plot: Compass, outline: ListTree,
}

export interface AiTaskBarProps {
  withSavedChapter: WithSavedChapter
  novelId: string
  chapterId?: string | null
  selection?: string
  compact?: boolean
  context?: Partial<ContextConfig>
  className?: string
}

export function AiTaskBar({ novelId, chapterId, selection, className, context, withSavedChapter }: AiTaskBarProps) {
  const [comparing, setComparing] = useState(false)
  const bridge = useEditorBridge()
  const tr = useT()
  const run = (key: EditorShortcut) => {
    if (chapterId) handToAssistant(editorShortcut(key, chapterId, selection ?? bridge?.getSelectionText() ?? ""))
  }
  const items = (Object.keys(shortcutLabels) as EditorShortcut[]).map(key => {
    const Icon = icons[key]
    return { label: tr(shortcutLabels[key]), icon: <Icon className="size-3.5" />, disabled: !chapterId, onSelect: () => run(key) }
  })
  items.push({
    label: tr("双写手盲选"), icon: <Columns2 className="size-3.5" />, disabled: !chapterId,
    onSelect: () => setComparing(true),
  })
  return <>
    <Dropdown align="start" width={236} items={items} trigger={
      <Button className={cn("h-7 gap-1 px-1.5 text-accent", className)} size="sm" variant="ghost"
        aria-label={tr("AI 快捷任务")} title={tr("AI 快捷任务")} aria-haspopup="menu" disabled={!chapterId}
        icon={<Sparkles className="size-3.5" />}><ChevronDown className="size-3" aria-hidden /></Button>
    } />
    {comparing && chapterId && <WriterCompare novelId={novelId} chapterId={chapterId}
      context={context} withSavedChapter={withSavedChapter} onClose={() => setComparing(false)} />}
  </>
}
