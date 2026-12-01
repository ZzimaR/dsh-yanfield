/** Pure layout primitives shared by the editor shell and its tests. */

export type PanelSize = "compact" | "medium" | "wide";

/** Structural panel breakpoints: compact <768, medium 768..1023, wide >=1024. */
export function panelSize(width: number): PanelSize {
  if (!Number.isFinite(width) || width < 768) return "compact";
  if (width < 1024) return "medium";
  return "wide";
}

export type NarrowDrawer = "none" | "left" | "right";

export type NarrowDrawerAction =
  | { type: "toggle"; side: "left" | "right" }
  | { type: "open"; side: "left" | "right" }
  | { type: "close" }
  | { type: "handoff" }
  | { type: "escape" }
  | { type: "chapter" }
  | { type: "normalize"; size: PanelSize };

/**
 * One narrow drawer at a time. `normalize` is called when the panel crosses a
 * breakpoint so a stale side cannot reappear after resizing.
 */
export function narrowDrawerReducer(state: NarrowDrawer, action: NarrowDrawerAction): NarrowDrawer {
  switch (action.type) {
    case "toggle":
      return state === action.side ? "none" : action.side;
    case "open":
      return action.side;
    case "handoff":
      return "right";
    case "close":
    case "escape":
    case "chapter":
      return "none";
    case "normalize":
      if (action.size === "wide") return "none";
      if (action.size === "medium" && state === "left") return "none";
      return state;
    default:
      return state;
  }
}
