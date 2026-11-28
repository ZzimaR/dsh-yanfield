"use client"

import * as React from "react"
import { Globe, Image, Map, Package, type LucideIcon } from "lucide-react"
import { Button, Sheet, Tabs } from "@/components/ui/kit"
import { useT } from "@/lib/i18n"
import { useYanfieldPanelBounds } from "@/lib/ui/hooks"
import { UniversesPanel } from "./UniversesPanel"
import { MapPanel } from "./MapPanel"
import { ItemsPanel } from "./ItemsPanel"
import { MoodboardsPanel } from "./MoodboardsPanel"
import { listenUniverseWorkbench, takePendingUniverseWorkbench, type UniverseView, type UniverseWorkbenchDetail } from "./open"

const VIEWS: { value: UniverseView; label: string; icon: LucideIcon }[] = [
  { value: "universes", label: "宇宙", icon: Globe },
  { value: "map", label: "地图", icon: Map },
  { value: "items", label: "道具", icon: Package },
  { value: "moodboards", label: "情绪板", icon: Image },
]

export function UniverseWorkbenchHost({ novelId }: { novelId: string }) {
  const tr = useT()
  const [active, setActive] = React.useState<UniverseWorkbenchDetail | null>(null)
  const bounds = useYanfieldPanelBounds(Boolean(active))

  React.useEffect(() => { setActive(null) }, [novelId])
  React.useEffect(() => {
    const queued = takePendingUniverseWorkbench()
    if (queued?.novelId === novelId) setActive(queued)
    return listenUniverseWorkbench((detail) => {
      if (detail.novelId === novelId) setActive(detail)
    })
  }, [novelId])

  const close = React.useCallback(() => setActive(null), [])
  const wide = (bounds?.width ?? 0) >= 1200

  return (
    <Sheet
      open={Boolean(active)}
      onClose={close}
      title={tr("宇宙与资产")}
      width={wide ? 1320 : "100%"}
      footer={<div className="flex justify-end"><Button variant="secondary" size="sm" onClick={close}>{tr("关闭")}</Button></div>}
    >
      {active ? (
        <div className="flex h-full min-h-0 min-w-0 flex-col">
          <Tabs
            className="scroll-thin shrink-0 overflow-x-auto px-2 pt-1"
            value={active.view}
            onChange={(view) => setActive((current) => current ? { ...current, view: view as UniverseView } : current)}
            tabs={VIEWS.map(({ value, label, icon: Icon }) => ({
              value,
              label: <span className="inline-flex min-w-0 items-center gap-1.5"><Icon className="size-3.5 shrink-0" aria-hidden />{tr(label)}</span>,
            }))}
          />
          <div className="min-h-0 min-w-0 flex-1 overflow-y-auto">
            {active.view === "universes" ? <UniversesPanel key={`universes:${novelId}`} novelId={novelId} wide={wide} /> : null}
            {active.view === "map" ? <MapPanel key={`map:${novelId}`} novelId={novelId} wide={wide} /> : null}
            {active.view === "items" ? <ItemsPanel key={`items:${novelId}`} novelId={novelId} wide={wide} /> : null}
            {active.view === "moodboards" ? <MoodboardsPanel key={`moodboards:${novelId}`} novelId={novelId} wide={wide} /> : null}
          </div>
        </div>
      ) : null}
    </Sheet>
  )
}
