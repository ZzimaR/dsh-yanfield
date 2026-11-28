/**
 * Runtime form marker. The standalone entry (standalone/main.tsx) sets
 * window.__YANFIELD_STANDALONE__ before mounting; the DSH plugin never sets it.
 * Server-safe: returns false when there is no window.
 */
declare global {
  interface Window {
    __YANFIELD_STANDALONE__?: boolean;
  }
}

export function isStandaloneApp(): boolean {
  return typeof window !== "undefined" && window.__YANFIELD_STANDALONE__ === true;
}
