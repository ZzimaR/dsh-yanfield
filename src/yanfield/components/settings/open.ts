/**
 * 打开设置悬浮窗的轻量入口（不引入 SettingsDialog 组件本身）。
 *
 * 任何客户端组件都可以：
 *   import { openSettingsDialog } from "@/components/settings/open";
 *   openSettingsDialog();            // 打开并保持上次分区
 *   openSettingsDialog("providers"); // 直接定位到「模型服务」
 *
 * If the host has not mounted yet (desktop startup handoff, first render),
 * the request is queued and replayed when SettingsDialogHost mounts.
 */
import type { SettingsSectionKey } from "./sections";

/** 打开设置悬浮窗的全局事件名。 */
export const OPEN_SETTINGS_EVENT = "yanfield:open-settings";

export interface OpenSettingsDetail {
  section?: SettingsSectionKey;
}

let hostReady = false;
let queued: SettingsSectionKey | undefined;

/** 在任意客户端组件里打开设置悬浮窗。 */
export function openSettingsDialog(section?: SettingsSectionKey): void {
  if (typeof window === "undefined") return;
  if (!hostReady) {
    queued = section;
    return;
  }
  window.dispatchEvent(new CustomEvent<OpenSettingsDetail>(OPEN_SETTINGS_EVENT, { detail: { section } }));
}

/** SettingsDialogHost mounts/unmounts around the dialog lifetime. */
export function markSettingsHostReady(): void {
  hostReady = true;
}

export function markSettingsHostUnready(): void {
  hostReady = false;
}

export function takeQueuedSettingsSection(): SettingsSectionKey | undefined {
  const next = queued;
  queued = undefined;
  return next;
}
