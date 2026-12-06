/**
 * Tantangan harian (PRD 6.6), pure part: one challenge a day (a game, a level and a goal), the same
 * for every main screen because it follows the date in Asia/Jakarta (WIB, UTC+7, no daylight
 * saving). Completing it on a main screen marks the day done there and grows a streak of days in a
 * row. No accounts, no server: storage is the screen's `prefs`, passed in.
 *
 * A goal is judged only from what the game's result really carries: `win` from the ranking (a
 * player of this screen alone or jointly on top, with someone below), `streak` from
 * `GameResult.stats[].bestStreak`.
 */
import type { GameResult } from '@hoorah/sdk';
import type { Level } from '../games/common/level';
import type { GameId } from '../shared/games';
import { cleanStats } from './titles';

export type DailyGoal = { kind: 'win' } | { kind: 'streak'; min: number };

export interface DailyChallenge {
  /** Day it belongs to, `YYYY-MM-DD` in WIB. */
  date: string;
  game: GameId;
  level: Level;
  goal: DailyGoal;
}

type Template = Omit<DailyChallenge, 'date'>;

const WIN: DailyGoal = { kind: 'win' };

/**
 * The rotation: games that have levels and a computer opponent when played alone (so "menang" means
 * something with one player), and Kuis, whose result reports the best streak.
 */
export const DAILY_POOL: readonly Template[] = [
  { game: 'tarik', level: 'seru', goal: WIN },
  { game: 'kuis', level: 'seru', goal: { kind: 'streak', min: 4 } },
  { game: 'karung', level: 'seru', goal: WIN },
  { game: 'bom', level: 'gila', goal: WIN },
  { game: 'ludo', level: 'santai', goal: WIN },
  { game: 'runtuh', level: 'seru', goal: WIN },
  { game: 'es', level: 'seru', goal: WIN },
  { game: 'tarik', level: 'gila', goal: WIN },
  { game: 'langkah', level: 'seru', goal: WIN },
  { game: 'kuis', level: 'gila', goal: { kind: 'streak', min: 3 } },
  { game: 'ular', level: 'seru', goal: WIN },
  { game: 'nyebrang', level: 'seru', goal: WIN },
  { game: 'karung', level: 'gila', goal: WIN },
  { game: 'obby', level: 'seru', goal: WIN },
  { game: 'kata', level: 'seru', goal: WIN },
  { game: 'lari', level: 'seru', goal: WIN },
  { game: 'kuis', level: 'santai', goal: { kind: 'streak', min: 5 } },
  { game: 'runtuh', level: 'gila', goal: WIN },
  { game: 'bom', level: 'seru', goal: WIN },
  { game: 'ludo', level: 'seru', goal: WIN },
  { game: 'langkah', level: 'gila', goal: WIN },
  { game: 'es', level: 'gila', goal: WIN },
  { game: 'karung', level: 'santai', goal: WIN },
];

const WIB_MS = 7 * 3_600_000;
const DAY_MS = 86_400_000;
/** Step through the pool by a number with no common factor with its length: every entry once per cycle. */
const STRIDE = 7;

/** The WIB calendar date of a moment, `YYYY-MM-DD`. */
export function jakartaDate(now: number): string {
  return new Date(Math.floor(now) + WIB_MS).toISOString().slice(0, 10);
}

/** Days since 1970-01-01 of a `YYYY-MM-DD` date, or null for anything else. */
export function dayNumber(date: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const ms = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(ms) ? Math.round(ms / DAY_MS) : null;
}

function strideFor(n: number): number {
  let s = STRIDE;
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  while (gcd(s, n) !== 1) s++;
  return s;
}

/** The challenge of a date (WIB): the same everywhere. */
export function dailyChallenge(date: string, pool: readonly Template[] = DAILY_POOL): DailyChallenge {
  const n = pool.length;
  const day = dayNumber(date) ?? 0;
  const i = (((day * strideFor(n)) % n) + n) % n;
  const t = pool[i] as Template;
  return { date, game: t.game, level: t.level, goal: t.goal };
}

/** The day before a `YYYY-MM-DD` date. */
export function previousDate(date: string): string {
  const day = dayNumber(date);
  return day === null ? '' : new Date((day - 1) * DAY_MS).toISOString().slice(0, 10);
}

/**
 * A finished game meets the challenge: the same game, played on the challenge's level, and the goal
 * reached by one of `humans` (this screen's players; computer opponents never count).
 */
export function goalMet(
  ch: DailyChallenge,
  gameId: string,
  level: Level | undefined,
  result: Pick<GameResult, 'ranking' | 'stats'>,
  humans: ReadonlySet<number>,
): boolean {
  if (gameId !== ch.game || level !== ch.level) return false;
  const ranking = Array.isArray(result.ranking) ? result.ranking : [];
  if (ch.goal.kind === 'win') {
    const someoneBelow = ranking.some((r) => r.rank > 1);
    return someoneBelow && ranking.some((r) => r.rank === 1 && humans.has(r.playerId));
  }
  const min = ch.goal.min;
  return cleanStats(result.stats).some((s) => humans.has(s.playerId) && (s.bestStreak ?? 0) >= min);
}

/* ------------------------------------------------------------------ storage */

/** Key/value storage like `prefs` (same shape as `LevelStore`). */
export interface DailyStore {
  get<T>(key: string, fallback: T): T;
  set(key: string, value: unknown): void;
}

const DONE_KEY = 'daily.done';
const STREAK_KEY = 'daily.streak';

export interface DailyStatus {
  /** Today's challenge is done on this main screen. */
  done: boolean;
  /** Days in a row, counting today when done; 0 once a day was missed. */
  streak: number;
}

function stored(store: DailyStore): { last: string | null; streak: number } {
  const last = store.get<unknown>(DONE_KEY, null);
  const streak = store.get<unknown>(STREAK_KEY, 0);
  return {
    last: typeof last === 'string' && dayNumber(last) !== null ? last : null,
    streak: typeof streak === 'number' && Number.isInteger(streak) && streak > 0 ? Math.min(streak, 9999) : 0,
  };
}

/** Today's status: a streak still counts on the day after the last one done. */
export function dailyStatus(store: DailyStore, today: string): DailyStatus {
  const { last, streak } = stored(store);
  if (last === today) return { done: true, streak: Math.max(1, streak) };
  if (last !== null && last === previousDate(today)) return { done: false, streak };
  return { done: false, streak: 0 };
}

/** Mark today done; returns the streak after it (unchanged when today was already done). */
export function completeDaily(store: DailyStore, today: string): number {
  const now = dailyStatus(store, today);
  if (now.done) return now.streak;
  const streak = now.streak + 1;
  store.set(DONE_KEY, today);
  store.set(STREAK_KEY, streak);
  return streak;
}
