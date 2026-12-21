"use client"

import { useCallback, useEffect, useState } from "react"
import type { Editor } from "@tiptap/react"
import { useToast } from "@/components/ui/kit"
import { apiGet } from "@/lib/client/api"
import { collectTextSegments, findMatches } from "@/lib/editor/find"
import { findHighlightKey, revealProsePosition } from "@/lib/editor/find-highlight"
import type { Passage } from "@/lib/editor/passage"
import { useT } from "@/lib/i18n"
import type { Chapter } from "@/lib/types"

type Origin = { chapterId: string; position: number; scroll?: number }

export function usePassageNavigation(editor: Editor | null, chapterId: string | null,
  select: (id: string) => Promise<boolean>, flush: () => Promise<void>, closeDrawer: () => void) {
  const tr = useT()
  const { toast } = useToast()
  const [origin, setOrigin] = useState<Origin>()
  const [target, setTarget] = useState<Passage | Origin>()
  const [visible, setVisible] = useState(false)
  const stale = useCallback(() => toast({ title: tr("原文已变化或无法定位，请重新查找"), tone: "error" }), [toast, tr])
  const openPassage = useCallback(async (source: Passage) => {
    try {
      await flush()
      const saved = await apiGet<Chapter>("/api/chapters/" + encodeURIComponent(source.chapterId))
      if (saved.updatedAt !== source.updatedAt) return stale()
      const previous = chapterId && editor && !editor.isDestroyed ? {
        chapterId, position: editor.state.selection.from,
        scroll: editor.view.dom.closest("[data-prose-scroll]")?.scrollTop,
      } : undefined
      if (!await select(source.chapterId)) return
      setOrigin(current => current ?? previous)
      closeDrawer()
      setTarget(source)
    } catch { stale() }
  }, [chapterId, editor, flush, select, closeDrawer, stale])

  useEffect(() => {
    if (!editor || !target || target.chapterId !== chapterId) return
    const frame = requestAnimationFrame(() => {
      if (editor.isDestroyed) return
      setTarget(undefined)
      const view = editor.view
      if ("position" in target) {
        editor.commands.setTextSelection(Math.min(target.position, editor.state.doc.content.size))
        const area = view.dom.closest("[data-prose-scroll]")
        if (area && target.scroll !== undefined) area.scrollTop = target.scroll
        return
      }
      const matches = findMatches(collectTextSegments(editor.state.doc), target.quote)
      const hit = matches[target.occurrence]
      if (!hit) return stale()
      editor.commands.setTextSelection(hit.from)
      view.dispatch(view.state.tr.setMeta(findHighlightKey, { matches: [hit], activeIndex: 0 }))
      revealProsePosition(view, hit.from)
      setVisible(true)
    })
    return () => cancelAnimationFrame(frame)
  }, [editor, chapterId, target, stale])

  const dismiss = () => {
    setVisible(false)
    setOrigin(undefined)
    if (editor && !editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(findHighlightKey, { matches: [], activeIndex: -1 }))
  }
  const back = async () => {
    if (!origin || !await select(origin.chapterId)) return
    dismiss()
    setTarget(origin)
  }
  return { openPassage, visible, dismiss, back: origin ? back : undefined }
}
