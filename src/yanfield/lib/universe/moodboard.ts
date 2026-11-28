export const MOODBOARD_WIDTH = 1600;
export const MOODBOARD_HEIGHT = 1000;
export const MOODBOARD_CARD_MIN_WIDTH = 140;
export const MOODBOARD_CARD_MIN_HEIGHT = 120;

export interface MoodboardPoint {
  x: number;
  y: number;
}

export interface MoodboardSize {
  width: number;
  height: number;
}

export function clampMoodboardCard(point: MoodboardPoint, size: MoodboardSize): MoodboardPoint {
  return {
    x: Math.max(0, Math.min(MOODBOARD_WIDTH - size.width, point.x)),
    y: Math.max(0, Math.min(MOODBOARD_HEIGHT - size.height, point.y)),
  };
}

export function resizeMoodboardCard(size: MoodboardSize, width: number, height: number): MoodboardSize {
  return {
    width: Math.max(MOODBOARD_CARD_MIN_WIDTH, Math.min(MOODBOARD_WIDTH, width)),
    height: Math.max(MOODBOARD_CARD_MIN_HEIGHT, Math.min(MOODBOARD_HEIGHT, height)),
  };
}

export function nudgeMoodboardCard(point: MoodboardPoint, size: MoodboardSize, key: string, step = 10): MoodboardPoint {
  const delta: Record<string, MoodboardPoint> = {
    arrowleft: { x: -step, y: 0 },
    arrowright: { x: step, y: 0 },
    arrowup: { x: 0, y: -step },
    arrowdown: { x: 0, y: step },
  };
  const move = delta[key.toLowerCase()];
  return move ? clampMoodboardCard({ x: point.x + move.x, y: point.y + move.y }, size) : point;
}
