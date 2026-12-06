/**
 * Rusun difficulty (PRD 6.6): what Santai, Seru and Gila change, and how one tower escalates over
 * three acts (warm-up floors, rising floors, the "Lantai Maut" climax). Pure data plus small
 * helpers; RusunLogic reads them, nothing here keeps state.
 *
 *  - Santai: the old feel. Calm air, 8 s turns, 3 misses before the tower falls, no penalties.
 *  - Seru:   the crane swings faster every act, wind gusts push the dropped floor sideways from
 *            the middle floors on, 6.5 s turns, 2 misses, a miss costs a point, a drop that tips
 *            the tower into the red zone costs a point ("MIRING"), Lantai Maut floors score double,
 *            every third PAS in a row earns a bonus point.
 *  - Gila:   faster from the start, wind from floor 1 and stronger, 5 s turns, harsher penalties,
 *            and the wind's direction and strength are a secret shown only on the dropper's phone
 *            (the main screen only says that there is wind).
 *
 * The PAS window stays 8 px on every level and the crane never swings faster than
 * FASTEST_PERIOD_MS: a faster crane would turn PAS into luck (frames and network jitter).
 *
 * In a game of several towers the last tower is the final crunch: all of it plays as act 3.
 */
import { byLevel, type Level } from '../common/level';

/** 1 = warm-up floors, 2 = rising floors, 3 = Lantai Maut (or the whole last tower). */
export type Act = 1 | 2 | 3;
export type PerAct<T> = readonly [T, T, T];

export interface WindRules {
  /** Chance that a turn has wind, per act. */
  chance: PerAct<number>;
  /** Sideways push (px) of the strongest gust (power 3), per act. */
  maxPx: PerAct<number>;
  /** Direction and power only on the dropper's phone; the main screen just says "ANGIN". */
  secret: boolean;
}

export interface RusunRules {
  turnMs: number;
  /** Misses by one player in one tower before it comes down with them. */
  strikes: number;
  /** Floor index (1 = first placed) where act 2 and act 3 begin. */
  riseFloor: number;
  climaxFloor: number;
  /** Swing period multiplier per act (lower = faster crane). */
  swingMul: PerAct<number>;
  wind: WindRules | null;
  /** Points lost on a miss. */
  missPenalty: number;
  /** Points lost by a landing that makes the tower lean more and leaves it in the red zone. */
  leanPenalty: number;
  /** Lantai Maut floors (act 3) score this many times the normal points. */
  climaxMul: number;
  /** Every N-th PAS in a row earns +1 (0 = never). */
  streakEvery: number;
}

const SANTAI: RusunRules = {
  turnMs: 8000,
  strikes: 3,
  riseFloor: 6,
  climaxFloor: 14,
  swingMul: [1, 1, 1],
  wind: null,
  missPenalty: 0,
  leanPenalty: 0,
  climaxMul: 1,
  streakEvery: 0,
};

const SERU: RusunRules = {
  turnMs: 6500,
  strikes: 2,
  riseFloor: 5,
  climaxFloor: 10,
  swingMul: [1, 0.92, 0.84],
  wind: { chance: [0, 0.4, 0.65], maxPx: [0, 27, 39], secret: false },
  missPenalty: 1,
  leanPenalty: 1,
  climaxMul: 2,
  streakEvery: 3,
};

const GILA: RusunRules = {
  turnMs: 5000,
  strikes: 2,
  riseFloor: 4,
  climaxFloor: 8,
  swingMul: [0.92, 0.84, 0.78],
  wind: { chance: [0.3, 0.6, 0.85], maxPx: [21, 33, 45], secret: true },
  missPenalty: 2,
  leanPenalty: 2,
  climaxMul: 2,
  streakEvery: 3,
};

/** The crane never completes a swing faster than this, whatever the level and act. */
export const FASTEST_PERIOD_MS = 1850;

export function rulesFor(level: Level): RusunRules {
  return byLevel(level, { santai: SANTAI, seru: SERU, gila: GILA });
}

export function perAct<T>(values: PerAct<T>, act: Act): T {
  return act === 1 ? values[0] : act === 2 ? values[1] : values[2];
}

/** The act of placing floor `floorIndex` in tower `round` of `rounds`. */
export function actOf(rules: RusunRules, floorIndex: number, round: number, rounds: number): Act {
  if (rounds > 1 && round >= rounds) return 3;
  if (floorIndex >= rules.climaxFloor) return 3;
  return floorIndex >= rules.riseFloor ? 2 : 1;
}

/** Wind for one turn: signed power (-3..3, 0 = calm) and the sideways push in px. */
export interface Wind {
  power: number;
  px: number;
}

export const CALM: Wind = { power: 0, px: 0 };

/** Deterministic 0..1 from a seed and a counter (no shared random state in the rules). */
export function hash01(seed: number, n: number, salt: number): number {
  let h =
    (Math.imul(seed | 0, 0x9e3779b1) ^ Math.imul(n | 0, 0x85ebca77) ^ Math.imul(salt | 0, 0xc2b2ae3d)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The wind of turn number `turn` (deterministic for a game seed). */
export function windFor(rules: RusunRules, act: Act, seed: number, turn: number): Wind {
  const w = rules.wind;
  if (!w || hash01(seed, turn, 1) >= perAct(w.chance, act)) return CALM;
  const maxPx = perAct(w.maxPx, act);
  if (maxPx <= 0) return CALM;
  const power = 1 + Math.min(2, Math.floor(hash01(seed, turn, 2) * 3));
  const dir = hash01(seed, turn, 3) < 0.5 ? -1 : 1;
  return { power: power * dir, px: Math.round((maxPx * power) / 3) * dir };
}

/** Points for a landing: base (+1 PAS), Lantai Maut multiplier, streak bonus, lean penalty. */
export function landPoints(
  rules: RusunRules,
  o: { pas: boolean; act: Act; streak: number; lean: boolean },
): { points: number; bonus: number } {
  const base = (1 + (o.pas ? 1 : 0)) * (o.act === 3 ? rules.climaxMul : 1);
  const bonus = o.pas && rules.streakEvery > 0 && o.streak > 0 && o.streak % rules.streakEvery === 0 ? 1 : 0;
  return { points: base + bonus - (o.lean ? rules.leanPenalty : 0), bonus };
}

/** Within this many px of the edge counts as "nyaris" (honest: measured, never invented). */
export const CLOSE_PX = 12;
