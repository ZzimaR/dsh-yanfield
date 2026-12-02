/** 热梗冷却窗口（纯函数）。 */

const DAY_MS = 86_400_000;

export function toEpochMs(value: string | number | Date | null | undefined): number | null {
  if (value == null) return null;
  const ms = value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

export interface MemeCooldownFields {
  id: string;
  cooldownDays: number;
  lastUsedAt?: string | null;
}

/** 剩余冷却天数；0 表示已可再次使用。 */
export function memeCooldownRemainingDays(meme: MemeCooldownFields, now: string | number | Date = Date.now()): number {
  const used = toEpochMs(meme.lastUsedAt);
  const nowMs = toEpochMs(now);
  if (used == null || nowMs == null) return 0;
  const cooldown = Math.max(0, Number(meme.cooldownDays) || 0) * DAY_MS;
  const remaining = cooldown - (nowMs - used);
  return remaining > 0 ? Math.ceil(remaining / DAY_MS) : 0;
}

export function isMemeCooling(meme: MemeCooldownFields, now: string | number | Date = Date.now()): boolean {
  return memeCooldownRemainingDays(meme, now) > 0;
}

/** 自动择梗前过滤未冷却候选；手动定向选梗可绕过。 */
export function filterCoolingMemes<T extends MemeCooldownFields>(memes: readonly T[], now: string | number | Date = Date.now()): T[] {
  return memes.filter((meme) => !isMemeCooling(meme, now));
}
