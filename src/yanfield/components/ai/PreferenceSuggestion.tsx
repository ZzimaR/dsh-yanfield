"use client"

import { useState } from "react"
import { Button, Dialog, useToast } from "@/components/ui/kit"
import { apiPost, notifyDataChanged } from "@/lib/client/api"
import { broadcastRun } from "@/lib/ai/agent/client"
import type { AgentRun } from "@/lib/ai/agent/types"
import { useT } from "@/lib/i18n"

export function PreferenceSuggestion({ run, disabled }: { run: AgentRun; disabled: boolean }) {
  const tr = useT()
  const { toast } = useToast()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [scope, setScope] = useState<"book" | "global">("book")
  const [text, setText] = useState(run.preferenceSuggestion ?? "")
  const [error, setError] = useState("")
  async function decide(action: "save" | "dismiss") {
    if (busy || disabled) return
    setBusy(true)
    setError("")
    try {
      const updated = await apiPost<AgentRun>("/api/ai/preferences", {
        action, novelId: run.novelId, runId: run.id, ...(action === "save" && { scope, text }),
      })
      if (action === "save") {
        notifyDataChanged(scope === "book" ? "novels" : "settings")
        toast({ title: tr("写作偏好已保存") })
      }
      broadcastRun(updated)
    } catch (err) {
      const message = err instanceof Error ? err.message : tr("保存失败")
      if (open) setError(message)
      else toast({ title: message, tone: "error" })
    } finally {
      setBusy(false)
    }
  }
  return <div className="mt-2 flex flex-wrap items-center gap-1">
    <Button size="sm" disabled={busy || disabled} onClick={() => setOpen(true)}>{tr("查看偏好建议")}</Button>
    <Button size="sm" variant="ghost" disabled={busy || disabled} onClick={() => void decide("dismiss")}>{tr("不保存")}</Button>
    <Dialog open={open} onClose={() => { if (!busy) setOpen(false) }} title={tr("保存写作偏好")}
      description={tr("确认后追加到记忆。后续协作会将记忆发送给模型，轻量聊天不携带记忆。")}
      footer={<>
        <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>{tr("取消")}</Button>
        <Button loading={busy} disabled={disabled || busy || !text.trim()} onClick={() => void decide("save")}>{tr("保存偏好")}</Button>
      </>}>
      <p className="text-xs text-ink-3">{tr("来源 · 你的消息")}</p>
      <blockquote className="my-2 break-words border-l-2 border-line pl-3 text-sm text-ink-2">{run.request}</blockquote>
      <label className="mt-4 block text-sm text-ink">{tr("要记住的偏好")}
        <textarea className="mt-1 block w-full resize-y rounded-md border border-line bg-surface p-2 text-sm text-ink"
          rows={3} value={text} disabled={busy} maxLength={3000} onChange={event => setText(event.target.value)} />
      </label>
      <fieldset className="mt-3 flex flex-wrap gap-4 text-sm text-ink-2" disabled={busy}>
        <legend className="sr-only">{tr("记忆范围")}</legend>
        {(["book", "global"] as const).map(value => <label key={value} className="inline-flex items-center gap-1">
          <input type="radio" name={run.id} value={value} checked={scope === value} onChange={() => setScope(value)} />
          {value === "book" ? tr("本书记忆") : tr("全局记忆")}
        </label>)}
      </fieldset>
      {error && <p role="alert" className="mt-2 text-sm text-danger">{error}</p>}
    </Dialog>
  </div>
}
