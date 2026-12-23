"use client"

import * as React from "react"
import { extractChapterArchive } from "@/components/archives/extract"
import { Button, useToast } from "@/components/ui/kit"
import { apiGet, notifyDataChanged } from "@/lib/client/api"
import { useT } from "@/lib/i18n"
import type { AppSettings } from "@/lib/types"
import type { AgentRun } from "@/lib/ai/agent/types"
import { onCommittedProse } from "@/lib/ai/agent/client"

export function ArchiveSync() {
  const { toast } = useToast()
  const tr = useT()
  const [pending, setPending] = React.useState(0)
  const controller = React.useRef<AbortController | null>(null)
  React.useEffect(() => {
    const queue = new Map<string, string>()
    let disposed = false
    async function drain() {
      if (controller.current || !queue.size) return
      const active = new AbortController()
      controller.current = active
      try {
        for (const [chapterId, novelId] of queue) {
          if (active.signal.aborted) break
          try {
            const settings = await apiGet<AppSettings>("/api/settings")
            if (active.signal.aborted || !settings.syncAfterWriting) break
            const result = await extractChapterArchive({ novelId, chapterId, signal: active.signal })
            if (active.signal.aborted) break
            if (!result.ok) throw new Error(tr(result.error ?? "提取失败"))
            notifyDataChanged("archives")
            toast({ title: tr("已更新故事档案"), tone: "success" })
          } catch (error) {
            if (!active.signal.aborted) toast({ title: tr("正文已保存，档案未更新"), tone: "error",
              description: error instanceof Error ? error.message : undefined })
          }
          queue.delete(chapterId)
          if (!disposed) setPending(queue.size)
        }
      } finally {
        queue.clear()
        if (controller.current === active) controller.current = null
        if (!disposed) setPending(0)
      }
    }
    const remove = onCommittedProse((run: AgentRun, ids) => {
      for (const change of run.changes) {
        if (!ids.has(change.id) || change.kind !== "chapter" || !change.syncOnApply || change.state !== "applied") continue
        const id = change.appliedId ?? change.targetId
        if (id) queue.set(id, run.novelId)
      }
      setPending(queue.size)
      void drain()
    })
    return () => {
      disposed = true
      remove()
      controller.current?.abort()
      controller.current = null
    }
  }, [toast, tr])
  if (!pending) return null
  return <div role="status" className="flex shrink-0 items-center justify-center gap-2 bg-surface-2 px-2 text-xs text-ink-2">
    {tr("正在整理档案，剩余 {count} 章", { count: pending })}
    <Button size="sm" variant="ghost" onClick={() => controller.current?.abort()}>{tr("停止整理")}</Button>
  </div>
}
