"use client";

import * as React from "react";
import { isSaveShortcut } from "@/lib/editor/navigation";
import { useHotkeys } from "@/lib/ui/hooks";
import type { NarrowDrawer, NarrowDrawerAction } from "@/lib/ui/panel-layout";
import type { EditorLeftTab } from "./LeftPanel";

interface UseEditorShortcutsOptions {
  isDesktop: boolean;
  memeEnabled: boolean;
  immersive: boolean;
  narrowDrawer: NarrowDrawer;
  setTab: (value: EditorLeftTab | ((prev: EditorLeftTab) => EditorLeftTab)) => void;
  setLeftOpen: (value: boolean | ((prev: boolean) => boolean)) => void;
  dispatchNarrowDrawer: React.Dispatch<NarrowDrawerAction>;
  setPaletteOpen: React.Dispatch<React.SetStateAction<boolean>>;
  saveChapter: () => void;
  flush: () => Promise<void>;
  requestAiFocus: () => void;
  toggleLeft: () => void;
  toggleRight: () => void;
  toggleImmersive: () => void;
  exitImmersive: () => void;
}

/**
 * 写作台快捷键绑定、保存快捷拦截、左侧页签展开及外部面板事件监听。
 */
export function useEditorShortcuts({
  isDesktop,
  memeEnabled,
  immersive,
  narrowDrawer,
  setTab,
  setLeftOpen,
  dispatchNarrowDrawer,
  setPaletteOpen,
  saveChapter,
  flush,
  requestAiFocus,
  toggleLeft,
  toggleRight,
  toggleImmersive,
  exitImmersive,
}: UseEditorShortcutsOptions) {
  /** 打开左栏某个页签（桌面展开内联栏 / 窄屏打开抽屉） */
  const openLeftTab = React.useCallback(
    (next: EditorLeftTab) => {
      setTab(next);
      if (isDesktop) setLeftOpen(true);
      else dispatchNarrowDrawer({ type: "open", side: "left" });
    },
    [isDesktop, setTab, setLeftOpen, dispatchNarrowDrawer],
  );

  const closeNarrowDrawerAfterInsert = React.useCallback(() => {
    if (!isDesktop) dispatchNarrowDrawer({ type: "close" });
  }, [isDesktop, dispatchNarrowDrawer]);

  React.useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSaveShortcut(event)) return;
      event.preventDefault();
      event.stopPropagation();
      saveChapter();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [saveChapter]);

  useHotkeys(
    {
      // 聚焦 AI 输入框（Ctrl/Cmd+J 被浏览器占用为下载页，改用 Alt+J）
      "alt+j": (event) => {
        event.preventDefault();
        requestAiFocus();
      },
      // 左栏 / 右栏 / 沉浸
      "alt+1": (event) => {
        event.preventDefault();
        toggleLeft();
      },
      "alt+2": (event) => {
        event.preventDefault();
        toggleRight();
      },
      "alt+3": (event) => {
        event.preventDefault();
        toggleImmersive();
      },
      // 直达左栏页签（浏览器保留 Ctrl/Cmd+1..9，改用 mod+shift+数字）
      "mod+shift+1": (event) => {
        event.preventDefault();
        openLeftTab("toc");
      },
      "mod+shift+2": (event) => {
        event.preventDefault();
        openLeftTab("outline");
      },
      "mod+shift+3": (event) => {
        event.preventDefault();
        openLeftTab("codex");
      },
      "mod+shift+4": (event) => {
        event.preventDefault();
        openLeftTab("archives");
      },
      "mod+shift+5": (event) => {
        event.preventDefault();
        openLeftTab("relations");
      },
      "mod+shift+6": (event) => {
        if (!memeEnabled) return;
        event.preventDefault();
        openLeftTab("memes");
      },
      // 命令面板
      "mod+k": (event) => {
        event.preventDefault();
        setPaletteOpen((prev) => !prev);
      },
      // Esc 退出沉浸 / 关闭抽屉（useHotkeys 的 key 是 event.key.toLowerCase()）
      esc: () => {
        if (narrowDrawer !== "none") dispatchNarrowDrawer({ type: "escape" });
        else if (immersive) exitImmersive();
      },
      escape: () => {
        if (narrowDrawer !== "none") dispatchNarrowDrawer({ type: "escape" });
        else if (immersive) exitImmersive();
      },
    },
    [
      flush,
      requestAiFocus,
      toggleLeft,
      toggleRight,
      toggleImmersive,
      immersive,
      exitImmersive,
      narrowDrawer,
      openLeftTab,
      memeEnabled,
      dispatchNarrowDrawer,
      setPaletteOpen,
    ],
  );

  React.useEffect(() => {
    const openPanel = (event: Event) => {
      const next = (event as CustomEvent<{ tab?: EditorLeftTab }>).detail?.tab;
      if (next !== "toc" && next !== "outline" && next !== "codex" && next !== "archives" && next !== "relations" && next !== "memes") return;
      if (next === "memes" && !memeEnabled) return;
      openLeftTab(next);
    };
    window.addEventListener("yanfield:editor-panel", openPanel);
    return () => {
      window.removeEventListener("yanfield:editor-panel", openPanel);
    };
  }, [openLeftTab, memeEnabled]);

  return { openLeftTab, closeNarrowDrawerAfterInsert };
}
