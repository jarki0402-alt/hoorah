/**
 * Difficulty level picked on the main screen before a game starts (PRD 6.6): Santai, Seru (the
 * default) or Gila. The main screen passes it as `settings.level`; each game maps it to its own
 * numbers with `byLevel`. Independent from the solo computer's adaptive skill (cpu.ts).
 */

export const LEVELS = ['santai', 'seru', 'gila'] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_DEFAULT: Level = 'seru';

export function isLevel(v: unknown): v is Level {
  return typeof v === 'string' && (LEVELS as readonly string[]).includes(v);
}

/** The level in a game's settings; anything missing or unknown plays as Seru. */
export function levelFrom(settings: Readonly<Record<string, unknown>>): Level {
  const v = settings.level;
  return isLevel(v) ? v : LEVEL_DEFAULT;
}

/** Pick the value for `level`, e.g. `byLevel(level, { santai: 0.3, seru: 0.2, gila: 0.12 })`. */
export function byLevel<T>(level: Level, values: Readonly<Record<Level, T>>): T {
  return values[level];
}
