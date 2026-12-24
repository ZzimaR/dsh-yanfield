"use client"

import * as React from "react"
import { Button, ConfirmDialog, Dialog, useToast } from "@/components/ui/kit"
import { apiGet, apiPatch, notifyDataChanged } from "@/lib/client/api"
import type { AppSettings, Novel } from "@/lib/types"
import { styleSample } from "@/lib/ai/style-sample"
import { useT } from "@/lib/i18n"

export function WritingPreferences({ novelId, settings, onClose }: {
  novelId: string
  settings: AppSettings
  onClose: () => void
}) {
  const tr = useT()
  const { toast } = useToast()
  const [original, setOriginal] = React.useState<Novel>()
  const [global, setGlobal] = React.useState(settings.globalMemory ?? "")
  const [book, setBook] = React.useState("")
  const [guide, setGuide] = React.useState("")
  const [review, setReview] = React.useState(!!settings.reviewDrafts)
  const [sync, setSync] = React.useState(!!settings.syncAfterWriting)
  const [sample, setSample] = React.useState("")
  const [discard, setDiscard] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState("")
  const path = "/api/novels/" + encodeURIComponent(novelId)
  React.useEffect(() => {
    let current = true
    apiGet<Novel>(path).then(value => {
      if (!current) return
      setOriginal(value)
      setBook(value.bookMemory ?? "")
      setGuide(value.styleGuide)
    }).catch(err => { if (current) setError(err.message) })
    return () => { current = false }
  }, [path])
  const bookPatch: Partial<Novel> = {}
  if (original && book !== (original.bookMemory ?? "")) bookPatch.bookMemory = book
  if (original && guide !== original.styleGuide) bookPatch.styleGuide = guide
  const globalPatch: Partial<AppSettings> = {}
  if (global !== (settings.globalMemory ?? "")) globalPatch.globalMemory = global
  if (review !== !!settings.reviewDrafts) globalPatch.reviewDrafts = review
  if (sync !== !!settings.syncAfterWriting) globalPatch.syncAfterWriting = sync
  const bookChanged = Object.keys(bookPatch).length > 0
  const globalChanged = Object.keys(globalPatch).length > 0

  async function save() {
    if (!original || busy) return
    setBusy(true)
    setError("")
    try {
      if (bookChanged) {
        const saved = await apiPatch<Novel>(path, { ...bookPatch, expectedUpdatedAt: original.updatedAt })
        setOriginal(saved)
        notifyDataChanged("novels")
      }
      if (globalChanged) {
        await apiPatch("/api/settings", globalPatch)
        notifyDataChanged("settings")
      }
      toast({ title: tr("写作偏好已保存") })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("保存失败"))
    } finally {
      setBusy(false)
    }
  }
  const stats = React.useMemo(() => styleSample(sample), [sample])
  const rhythm = stats && tr("参考节奏：平均每句 {sentence} 字、每段 {paragraph} 字，短句约 {short}%，引号内文字约 {dialogue}%，问句约 {questions}%。句长中间一半为 {lower}–{upper} 字，独立对白段约 {standalone}%。随情节自然变化。", stats)
  const area = "mt-1 block w-full resize-y rounded-md border border-line bg-surface p-2 text-sm text-ink"
  function requestClose() {
    if (busy) return
    if (bookChanged || globalChanged) {
      setDiscard(true)
    } else {
      onClose()
    }
  }
  return <>
    <Dialog open onClose={requestClose} title={tr("写作偏好")}
      footer={<Button variant="primary" disabled={!original} loading={busy} onClick={save}>{tr("保存")}</Button>}>
      <div className="space-y-4 text-xs leading-5 text-ink-2">
        <p>{tr("记忆用于助手对话和写作，会发送给模型。当前要求优先，本书记忆优先于全局。清空后保存即可停用。")}</p>
        <label className="block">{tr("全局记忆")}
          <textarea className={area} rows={2} maxLength={3000} value={global} onChange={e => setGlobal(e.target.value)} />
        </label>
        <label className="block">{tr("本书记忆")} · {original?.title}
          <textarea className={area} disabled={!original} rows={2} maxLength={3000} value={book} onChange={e => setBook(e.target.value)} />
        </label>
        <label className="block">{tr("文风指南")}
          <textarea className={area} rows={5} disabled={!original} value={guide} onChange={e => setGuide(e.target.value)} />
        </label>
        <details>
          <summary className="cursor-pointer text-accent">{tr("从样文提炼节奏")}</summary>
          <p>{tr("粘贴自己的样文。仅在本机统计，样文不会保存或上传。可编辑提炼结果。")}</p>
          <textarea className={area} aria-label={tr("样文")} rows={4} maxLength={30000} value={sample} onChange={e => setSample(e.target.value)} />
          {rhythm && <p className="my-2">{rhythm}</p>}
          <Button size="sm" disabled={!original || !rhythm || guide.includes(rhythm)} onClick={() => setGuide([guide, rhythm].filter(Boolean).join("\n"))}>
            {tr("追加到文风指南")}
          </Button>
        </details>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={sync} onChange={e => setSync(e.target.checked)} />
          <span>{tr("适用于所有作品。智能协作续写或起草时可按需整理资料，应用相关正文后提取档案。额外模型调用会计费。")}</span>
        </label>
        <label className="flex items-start gap-2">
          <input type="checkbox" className="mt-1" checked={review} onChange={e => setReview(e.target.checked)} />
          <span>{tr("写后复核（所有作品）。可对比修订建议，默认保留初稿。每轮最多额外调用一次写手模型，按用量计费。")}</span>
        </label>
        {error && <p role="alert" className="text-danger">{error}</p>}
      </div>
    </Dialog>
    <ConfirmDialog open={discard} title={tr("放弃未保存的修改？")} danger
      confirmText={tr("放弃修改")} cancelText={tr("继续编辑")}
      onClose={() => setDiscard(false)} onConfirm={onClose} />
  </>
}
