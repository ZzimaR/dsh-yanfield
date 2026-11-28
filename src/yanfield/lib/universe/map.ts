export const MAP_WIDTH = 1200;
export const MAP_HEIGHT = 800;
export const MAP_MIN_SCALE = 0.4;
export const MAP_MAX_SCALE = 2.5;

export interface MapViewport {
  x: number;
  y: number;
  scale: number;
}

export interface MapPoint {
  x: number;
  y: number;
}

export function clampMapPoint(point: MapPoint): MapPoint {
  return {
    x: Math.max(0, Math.min(MAP_WIDTH, point.x)),
    y: Math.max(0, Math.min(MAP_HEIGHT, point.y)),
  };
}

export function clampMapScale(scale: number): number {
  return Math.max(MAP_MIN_SCALE, Math.min(MAP_MAX_SCALE, scale));
}

export function screenToWorld(point: MapPoint, viewport: MapViewport): MapPoint {
  return {
    x: (point.x - viewport.x) / viewport.scale,
    y: (point.y - viewport.y) / viewport.scale,
  };
}

export function worldToScreen(point: MapPoint, viewport: MapViewport): MapPoint {
  return {
    x: point.x * viewport.scale + viewport.x,
    y: point.y * viewport.scale + viewport.y,
  };
}

/** Keep the world coordinate under the cursor fixed while zooming. */
export function zoomMapViewport(viewport: MapViewport, nextScale: number, center: MapPoint): MapViewport {
  const scale = clampMapScale(nextScale);
  const world = screenToWorld(center, viewport);
  return {
    scale,
    x: center.x - world.x * scale,
    y: center.y - world.y * scale,
  };
}

export function nudgeMapPoint(point: MapPoint, key: string, step = 10): MapPoint {
  const delta: Record<string, MapPoint> = {
    arrowleft: { x: -step, y: 0 },
    arrowright: { x: step, y: 0 },
    arrowup: { x: 0, y: -step },
    arrowdown: { x: 0, y: step },
  };
  const move = delta[key.toLowerCase()];
  return move ? clampMapPoint({ x: point.x + move.x, y: point.y + move.y }) : point;
}
