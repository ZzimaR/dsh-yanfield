/** Pure geometry for the floating selection toolbar. */

export interface ToolbarRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface ToolbarSize {
  width: number;
  height: number;
}

export interface ToolbarPlacement {
  /** Center X in viewport coordinates. The component applies translateX(-50%). */
  left: number;
  /** Top edge when below, bottom edge when above (translateY(-100%)). */
  top: number;
  below: boolean;
}

export interface SelectionToolbarInput {
  /** Selection rect in layout-viewport coordinates. */
  anchor: ToolbarRect;
  /** Plugin panel rect in layout-viewport coordinates. */
  panel: ToolbarRect;
  /** visualViewport rect in layout-viewport coordinates (optional). */
  viewport?: ToolbarRect;
  toolbar: ToolbarSize;
  gap?: number;
  margin?: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function intersection(a: ToolbarRect, b: ToolbarRect): ToolbarRect {
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  const right = Math.min(a.left + a.width, b.left + b.width);
  const bottom = Math.min(a.top + a.height, b.top + b.height);
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

/**
 * Clamp the toolbar inside panelRect ∩ visualViewport. It prefers above the
 * selection and flips below when the top edge would be clipped; when neither
 * side fits it stays inside the visible rect.
 */
export function selectionToolbarPlacement(input: SelectionToolbarInput): ToolbarPlacement {
  const gap = input.gap ?? 8;
  const margin = input.margin ?? 8;
  const visible = input.viewport ? intersection(input.panel, input.viewport) : input.panel;
  const toolbarWidth = Math.max(0, input.toolbar.width);
  const toolbarHeight = Math.max(0, input.toolbar.height);
  const visibleLeft = visible.left;
  const visibleTop = visible.top;
  const visibleRight = visible.left + visible.width;
  const visibleBottom = visible.top + visible.height;

  const center = input.anchor.left + input.anchor.width / 2;
  const minCenter = visibleLeft + margin + toolbarWidth / 2;
  const maxCenter = visibleRight - margin - toolbarWidth / 2;
  const left = maxCenter >= minCenter
    ? clamp(center, minCenter, maxCenter)
    : (visibleLeft + visibleRight) / 2;

  const anchorTop = input.anchor.top;
  const anchorBottom = input.anchor.top + input.anchor.height;
  const aboveTop = anchorTop - gap - toolbarHeight;
  const belowTop = anchorBottom + gap;
  const minTop = visibleTop + margin;
  const maxTop = visibleBottom - margin - toolbarHeight;

  if (aboveTop >= minTop) {
    return { left, top: aboveTop, below: false };
  }
  const top = maxTop >= minTop ? clamp(belowTop, minTop, maxTop) : minTop;
  return { left, top, below: true };
}
