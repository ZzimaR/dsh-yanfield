/** visualViewport geometry with address-bar jitter filtering. */

export interface VisualViewportRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** Ignore toolbar/address-bar wobble smaller than this. */
export const KEYBOARD_INSET_THRESHOLD = 80;

/**
 * How much the software keyboard reduced the visible layout area.
 * `layoutHeight - (visualViewport.offsetTop + visualViewport.height)`.
 * Values below the threshold are treated as browser chrome wobble, not a keyboard.
 */
export function visualViewportKeyboardInset(input: {
  layoutHeight: number;
  viewportHeight: number;
  viewportOffsetTop?: number;
  threshold?: number;
}): number {
  const layout = Math.max(0, Number.isFinite(input.layoutHeight) ? input.layoutHeight : 0);
  const top = Math.max(0, Number.isFinite(input.viewportOffsetTop ?? 0) ? input.viewportOffsetTop ?? 0 : 0);
  const height = Math.max(0, Number.isFinite(input.viewportHeight) ? input.viewportHeight : 0);
  const inset = Math.max(0, layout - (top + height));
  const threshold = Math.max(0, input.threshold ?? KEYBOARD_INSET_THRESHOLD);
  return inset >= threshold ? Math.round(inset) : 0;
}

export function visualViewportRect(input: {
  width: number;
  height: number;
  offsetLeft?: number;
  offsetTop?: number;
}): VisualViewportRect {
  return {
    left: Math.max(0, input.offsetLeft ?? 0),
    top: Math.max(0, input.offsetTop ?? 0),
    width: Math.max(0, input.width),
    height: Math.max(0, input.height),
  };
}
