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

export interface DesktopBridgeInfo {
  portable: boolean;
  version: string;
  platform: string;
}

export interface DesktopBridge {
  getInfo(): Promise<DesktopBridgeInfo>;
  setPortable(enabled: boolean): Promise<{ ok: boolean; restarting?: boolean; error?: string }>;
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
