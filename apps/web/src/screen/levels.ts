/**
 * The difficulty level each game remembers on this main screen (PRD 6.6), pure part. Seru is the
 * default; Gila stays locked for a game until it was finished once on Seru here. Storage is passed
 * in (the device's `prefs` in the app, a map in tests).
 */
import { isLevel, LEVEL_DEFAULT, type Level } from '../games/common/level';

/** Key/value storage like `prefs` in shared/device.ts. */
export interface LevelStore {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
}

/** What the detail page's Tingkat picker shows for one game. */
export interface LevelPick {
  level: Level;
  /** Gila can be picked (finished once on Seru on this main screen). */
  gila: boolean;
}

const levelKey = (gameId: string): string => `level.${gameId}`;
const unlockKey = (gameId: string): string => `level.unlocked.${gameId}`;

export function gilaOpen(store: LevelStore, gameId: string): boolean {
  return store.get<unknown>(unlockKey(gameId), false) === true;
}

/** The remembered level; a stored Gila that is not open (yet) plays as Seru. */
export function getLevel(store: LevelStore, gameId: string): Level {
  const v = store.get<unknown>(levelKey(gameId), LEVEL_DEFAULT);
  if (!isLevel(v)) return LEVEL_DEFAULT;
  return v === 'gila' && !gilaOpen(store, gameId) ? LEVEL_DEFAULT : v;
}

export function levelPick(store: LevelStore, gameId: string): LevelPick {
  return { level: getLevel(store, gameId), gila: gilaOpen(store, gameId) };
}

/** Remembers `level` for the game; returns false (nothing stored) for a locked Gila. */
export function setLevel(store: LevelStore, gameId: string, level: Level): boolean {
  if (level === 'gila' && !gilaOpen(store, gameId)) return false;
  store.set(levelKey(gameId), level);
  return true;
}

/** The game was finished on `level`; true when this opened Gila for the first time. */
export function markFinished(store: LevelStore, gameId: string, level: Level): boolean {
  if (level !== 'seru' || gilaOpen(store, gameId)) return false;
  store.set(unlockKey(gameId), true);
  return true;
}
