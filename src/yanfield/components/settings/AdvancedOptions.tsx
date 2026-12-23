"use client"

import type { ReactNode } from "react"
import { ChevronDown } from "lucide-react"
import { useLocalStorageState } from "@/lib/ui/hooks"

export function AdvancedOptions({ section, label, summary, children }: {
  section: "writer" | "context" | "layout"
  label: string
  summary: string
  children: ReactNode
}) {
  const [open, setOpen] = useLocalStorageState("yanfield:settings:advanced:" + section, false)
  return <div className="border-t border-line pt-2">
    <button type="button" aria-label={label} aria-expanded={open}
      className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-md py-1.5 text-left text-xs text-ink-2 hover:text-accent focus-visible:outline-accent"
      onClick={() => setOpen(value => !value)}>
      <ChevronDown aria-hidden className={open ? "size-3.5" : "size-3.5 -rotate-90"} />
      <span className="font-medium">{label}</span>
      <span className="ml-auto min-w-0 truncate text-[11px] text-ink-3" title={summary}>{summary}</span>
    </button>
    <div className="mt-2 space-y-4" hidden={!open}>{children}</div>
  </div>
}
