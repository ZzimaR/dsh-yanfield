import type { ChapterBlueprint } from "@/lib/types"

/** Values a chapter blueprint has before the author fills anything in. */
export const BLUEPRINT_DEFAULTS = { suspense: "medium", twist: "medium", targetWords: 2500 } as const

/** Older read paths stored rows holding only defaults; those do not count as an authored blueprint. */
export function hasBlueprintContent(blueprint: ChapterBlueprint): boolean {
  return Boolean(
    blueprint.goal?.trim() ||
      blueprint.conflict?.trim() ||
      blueprint.emotionalArc?.trim() ||
      blueprint.scenes?.length ||
      blueprint.plotPoints?.length ||
      blueprint.hooks?.length ||
      blueprint.pov?.trim() ||
      blueprint.notes?.trim() ||
      blueprint.targetWords !== BLUEPRINT_DEFAULTS.targetWords ||
      blueprint.suspense !== BLUEPRINT_DEFAULTS.suspense ||
      blueprint.twist !== BLUEPRINT_DEFAULTS.twist,
  )
}
