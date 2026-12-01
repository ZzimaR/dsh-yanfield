"use client";

import { useEffect } from "react";
import { visualViewportKeyboardInset } from "./visual-viewport";

/**
 * Publish the visual viewport / keyboard inset as CSS variables on the document
 * root. Custom properties inherit through shadow roots, so both the plugin and
 * the standalone shell can use `var(--yf-keyboard-inset, 0px)` for bottom
 * spacing without a React re-render on every keyboard animation frame.
 */
export function useVisualViewportVars(): void {
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    let frame = 0;
    const root = document.documentElement;

    const apply = () => {
      frame = 0;
      const inset = visualViewportKeyboardInset({
        layoutHeight: window.innerHeight,
        viewportHeight: viewport.height,
        viewportOffsetTop: viewport.offsetTop,
      });
      root.style.setProperty("--yf-vv-width", `${Math.round(viewport.width)}px`);
      root.style.setProperty("--yf-vv-height", `${Math.round(viewport.height)}px`);
      root.style.setProperty("--yf-vv-offset-top", `${Math.round(viewport.offsetTop)}px`);
      root.style.setProperty("--yf-keyboard-inset", `${inset}px`);
    };

    const schedule = () => {
      if (frame) return;
      frame = window.requestAnimationFrame(apply);
    };

    apply();
    viewport.addEventListener("resize", schedule);
    viewport.addEventListener("scroll", schedule);
    window.addEventListener("orientationchange", schedule);
    return () => {
      if (frame) window.cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", schedule);
      viewport.removeEventListener("scroll", schedule);
      window.removeEventListener("orientationchange", schedule);
      root.style.removeProperty("--yf-vv-width");
      root.style.removeProperty("--yf-vv-height");
      root.style.removeProperty("--yf-vv-offset-top");
      root.style.removeProperty("--yf-keyboard-inset");
    };
  }, []);
}
