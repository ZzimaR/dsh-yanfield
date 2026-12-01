import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = process.cwd();
const dir = await mkdtemp(path.join(tmpdir(), "yanfield-p1-mobile-layout-"));
try {
  const outfile = path.join(dir, "mobile-layout.mjs");
  await build({
    stdin: {
      contents: [
        'export * from "@/lib/ui/panel-layout"',
        'export * from "@/lib/editor/selection-toolbar-position"',
        'export * from "@/lib/ui/visual-viewport"',
      ].join("\n"),
      resolveDir: root,
      sourcefile: "mobile-layout-entry.ts",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    outfile,
    alias: { "@": path.join(root, "src/yanfield") },
    logLevel: "silent",
  });
  const {
    panelSize,
    narrowDrawerReducer,
    selectionToolbarPlacement,
    visualViewportKeyboardInset,
    visualViewportRect,
  } = await import(pathToFileURL(outfile).href);

  // N01: one narrow drawer at a time.
  assert.equal(narrowDrawerReducer("none", { type: "toggle", side: "left" }), "left");
  assert.equal(narrowDrawerReducer("left", { type: "toggle", side: "right" }), "right");
  assert.equal(narrowDrawerReducer("right", { type: "toggle", side: "right" }), "none");
  assert.equal(narrowDrawerReducer("none", { type: "open", side: "left" }), "left");
  assert.equal(narrowDrawerReducer("left", { type: "open", side: "right" }), "right");
  assert.equal(narrowDrawerReducer("left", { type: "close" }), "none");

  // N02: hand-off always lands on the AI side; escape/chapter collapse; breakpoints normalize.
  assert.equal(narrowDrawerReducer("left", { type: "handoff" }), "right");
  assert.equal(narrowDrawerReducer("right", { type: "escape" }), "none");
  assert.equal(narrowDrawerReducer("left", { type: "chapter" }), "none");
  assert.equal(narrowDrawerReducer("left", { type: "normalize", size: "medium" }), "none");
  assert.equal(narrowDrawerReducer("right", { type: "normalize", size: "medium" }), "right");
  assert.equal(narrowDrawerReducer("right", { type: "normalize", size: "wide" }), "none");
  assert.equal(narrowDrawerReducer("right", { type: "normalize", size: "compact" }), "right");

  // N03: clamp inside panelRect ∩ visualViewport and flip below when the top is clipped.
  const panel = { left: 0, top: 0, width: 390, height: 844 };
  const keyboardViewport = { left: 0, top: 0, width: 390, height: 600 };
  const toolbar = { width: 300, height: 36 };
  const above = selectionToolbarPlacement({
    anchor: { left: 100, top: 560, width: 100, height: 20 },
    panel, viewport: keyboardViewport, toolbar,
  });
  assert.equal(above.below, false);
  assert.equal(above.left, 158);
  assert.equal(above.top, 516);
  assert.ok(above.left - toolbar.width / 2 >= 8);
  assert.ok(above.left + toolbar.width / 2 <= 382);
  assert.ok(above.top - toolbar.height >= 8);
  const below = selectionToolbarPlacement({
    anchor: { left: 20, top: 10, width: 100, height: 20 },
    panel, viewport: keyboardViewport, toolbar,
  });
  assert.equal(below.below, true);
  assert.equal(below.top, 38);
  assert.ok(below.top + toolbar.height <= 592);
  const offset = selectionToolbarPlacement({
    anchor: { left: 120, top: 340, width: 100, height: 20 },
    panel: { left: 100, top: 50, width: 390, height: 700 },
    viewport: { left: 100, top: 50, width: 390, height: 320 },
    toolbar,
  });
  assert.equal(offset.left, 258);
  assert.ok(offset.left - toolbar.width / 2 >= 108);
  assert.ok(offset.left + toolbar.width / 2 <= 482);
  assert.ok(offset.top - toolbar.height >= 58);

  // N04: ignore address-bar jitter below 80px; keep real keyboard insets.
  assert.equal(visualViewportKeyboardInset({ layoutHeight: 844, viewportHeight: 800 }), 0);
  assert.equal(visualViewportKeyboardInset({ layoutHeight: 844, viewportHeight: 544 }), 300);
  assert.equal(visualViewportKeyboardInset({ layoutHeight: 844, viewportHeight: 524, viewportOffsetTop: 20 }), 300);
  assert.equal(visualViewportKeyboardInset({ layoutHeight: 844, viewportHeight: 764 }), 80);
  assert.deepEqual(visualViewportRect({ width: 390, height: 300, offsetLeft: 10, offsetTop: 20 }), {
    left: 10, top: 20, width: 390, height: 300,
  });

  // N05: structural breakpoint boundaries.
  assert.equal(panelSize(0), "compact");
  assert.equal(panelSize(767), "compact");
  assert.equal(panelSize(768), "medium");
  assert.equal(panelSize(1023), "medium");
  assert.equal(panelSize(1024), "wide");
  assert.equal(panelSize(1440), "wide");
  assert.equal(panelSize(Number.NaN), "compact");

  console.log("P1 mobile layout primitives: ok");
} finally {
  await rm(dir, { recursive: true, force: true });
}
