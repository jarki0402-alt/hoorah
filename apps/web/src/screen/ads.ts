/**
 * Promo breaks between games for free rooms (owner decisions 2026-11-23). Pure: the caller passes
 * the room's access, the owner's config and the time, so every rule is unit tested.
 *
 * Rules:
 * - only in a free room (`isPremium` false) and only while `config.adsEnabled`;
 * - never during Mode Pesta (a Pass feature, but checked anyway);
 * - never before the first game of the session;
 * - a break comes before the next game once `config.adEveryGames` games have finished since the
 *   last break (a finished game = a result arrived; "Main lagi" replays count too);
 * - and at least `config.adMinGapMin` minutes after the last break (the first one: after the
 *   session started).
 */
import { type AppConfig, isPremium, type RoomAccess } from '@hoorah/protocol';
import { GAMES, type GameId } from '../shared/games';

const MINUTE = 60_000;

export class AdPlanner {
  private sessionStart: number;
  private lastBreak: number | null = null;
  private finishedSinceBreak = 0;
  private finishedTotal = 0;
  private breaks = 0;

  constructor(now: number = Date.now()) {
    this.sessionStart = now;
  }

  /** A game ended with a result (including a "Main lagi" replay). */
  gameFinished(): void {
    this.finishedSinceBreak++;
    this.finishedTotal++;
  }

  /** True when a break should play before the next game starts. */
  due(access: RoomAccess | null | undefined, config: AppConfig, now: number, inParty = false): boolean {
    if (!config.adsEnabled || isPremium(access) || inParty) return false;
    if (this.finishedTotal === 0) return false;
    if (this.finishedSinceBreak < Math.max(1, config.adEveryGames)) return false;
    const since = this.lastBreak ?? this.sessionStart;
    return now - since >= Math.max(0, config.adMinGapMin) * MINUTE;
  }

  /** A break was shown (call when it starts, so a reload mid-break does not show it twice). */
  shown(now: number): void {
    this.lastBreak = now;
    this.finishedSinceBreak = 0;
    this.breaks++;
  }

  /** How many breaks this session has shown (rotates the showcase). */
  get count(): number {
    return this.breaks;
  }

  /** Starts a new session (a new room on this main screen). */
  reset(now: number): void {
    this.sessionStart = now;
    this.lastBreak = null;
    this.finishedSinceBreak = 0;
    this.finishedTotal = 0;
    this.breaks = 0;
  }
}

/** The main screen's planner for this page load. */
export const adPlanner = new AdPlanner();

/**
 * Games the break shows clips of (owner 2026-11-25): favourites that look best in motion, and the
 * newest Pass games, which carry a "Baru" label. Clips are recorded by tools/clips.
 */
export const AD_FAVORITES: readonly GameId[] = ['bom', 'runtuh', 'bajaj', 'arena', 'hantu', 'juragan'];
export const AD_NEW: readonly GameId[] = ['obby', 'langkah', 'es'];

/** Most clips a break shows; also the cap a far-away screen accepts. */
export const AD_REEL_MAX = 4;

/** `count` ids of `pool` from a window that moves `count` places per round, skipping `skip`. */
function rotate(pool: readonly GameId[], skip: GameId, round: number, count: number): GameId[] {
  const list = pool.filter((id) => id !== skip && GAMES[id].available);
  if (list.length <= count) return list;
  const start = (((round * count) % list.length) + list.length) % list.length;
  return Array.from({ length: count }, (_, i) => list[(start + i) % list.length]!);
}

/**
 * The clips of break number `round`: two favourites, then one new game, never the game about to
 * start. Back-to-back breaks show different games.
 */
export function adReel(next: GameId, round = 0): GameId[] {
  const favs = rotate(AD_FAVORITES, next, round, 2);
  const fresh = rotate(AD_NEW, next, round, 1);
  return [...favs, ...fresh];
}

/** Whether `id` is one of the newest games (labelled "Baru" in the break). */
export function isNewInAd(id: GameId): boolean {
  return AD_NEW.includes(id);
}

/** Lengths of the break's parts in ms: logo, each clip, and the Pass card at the end. */
export interface AdTimeline {
  total: number;
  intro: number;
  clip: number;
  clips: number;
  outro: number;
}

export type AdScene =
  | { kind: 'intro'; at: number }
  | { kind: 'clip'; index: number; at: number }
  | { kind: 'outro'; at: number };

/**
 * Splits a break of `totalMs` into the logo (at most 1.5 s), `clips` clips of equal length and the
 * Pass card (at most 3.5 s). Short breaks shrink the logo and the card in proportion.
 */
export function adTimeline(totalMs: number, clips: number): AdTimeline {
  const total = Math.max(1000, totalMs);
  const n = Math.max(0, Math.floor(clips));
  const intro = Math.min(1500, total * 0.1);
  const outro = n > 0 ? Math.min(3500, total * 0.25) : total - intro;
  const clip = n > 0 ? (total - intro - outro) / n : 0;
  return { total, intro, clip, clips: n, outro };
}

/** The part of the break at `ms` from its start, and how far into that part (`at`, ms). */
export function adSceneAt(t: AdTimeline, ms: number): AdScene {
  const x = Math.max(0, ms);
  if (x < t.intro) return { kind: 'intro', at: x };
  const inClips = x - t.intro;
  if (t.clips > 0 && inClips < t.clip * t.clips) {
    const index = Math.min(t.clips - 1, Math.floor(inClips / t.clip));
    return { kind: 'clip', index, at: inClips - index * t.clip };
  }
  return { kind: 'outro', at: Math.max(0, inClips - t.clip * t.clips) };
}

/** A stable key per scene, to notice when the break moves on. */
export function sceneKey(s: AdScene): string {
  return s.kind === 'clip' ? `clip${s.index}` : s.kind;
}
