/**
 * Runtime form markers. The standalone entry sets __YANFIELD_STANDALONE__;
 * the desktop preload exposes a narrow yanfieldDesktop bridge. Server-safe.
 */
declare global {
  interface Window {
    __YANFIELD_STANDALONE__?: boolean;
    yanfieldDesktop?: DesktopBridge;
  }
}

export interface DesktopUpdateResult {
  status: "offline" | "up-to-date" | "update-available" | "unsupported" | "error";
  code?: "UPDATE_OFFLINE" | "UPDATE_TIMEOUT" | "UPDATE_FAILED" | "UPDATE_UNSUPPORTED";
  version?: string;
}

export interface DesktopBridgeInfo {
  portable: boolean;
  version: string;
  platform: string;
  autoCheckUpdates: boolean;
  autoUpdateSchedulerArmed: boolean;
  updateCheckCalls: number;
}

export interface DesktopBridge {
  getInfo(): Promise<DesktopBridgeInfo>;
  setPortable(enabled: boolean): Promise<{ ok: boolean; restarting?: boolean; secretsMigrated?: boolean; error?: string }>;
  setAutoCheckUpdates(enabled: boolean): Promise<{ ok: boolean; autoCheckUpdates: boolean; error?: string }>;
  checkForUpdates(): Promise<DesktopUpdateResult>;
}

export function isStandaloneApp(): boolean {
  return typeof window !== "undefined" && window.__YANFIELD_STANDALONE__ === true;
}

export function isDesktopApp(): boolean {
  return typeof window !== "undefined" && Boolean(window.yanfieldDesktop);
}

export function getDesktopBridge(): DesktopBridge | null {
  return typeof window !== "undefined" ? window.yanfieldDesktop ?? null : null;
}
