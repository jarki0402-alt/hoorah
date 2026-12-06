/**
 * Bajaj Rush difficulty (PRD 6.6): what Santai, Seru and Gila change, and how a race escalates over
 * three acts (first lap, middle laps, final lap). Pure data plus small helpers; `Race` and the AI
 * read them, nothing here keeps state.
 *
 *  - Santai: the old feel. CPUs top out below the player, they wait when far ahead, walls only
 *            scrub a little speed.
 *  - Seru:   CPUs as fast as a clean human line, they stop waiting for the leader on the final
 *            lap, hard wall hits cost real speed and wobble the steering, off-road is slower,
 *            item boxes refill slower, oil is spilled on the road for the final lap, and a clean
 *            lap (no wall, no hit, no off-road) earns a nitro.
 *  - Gila:   CPUs may be faster than the player (they never wait), a hard wall hit spins the
 *            bajaj, more oil on the final lap, the slowest box refill.
 *
 * Arena Tempur and Lawan Waktu keep their own rules; only the CPU pace and box refill change there.
 */
import { byLevel, type Level } from '../common/level';

/** 1 = first lap, 2 = middle laps, 3 = final lap. */
export type Act = 1 | 2 | 3;

export interface BajajRules {
  /** CPU top-speed multiplier range in Grand Prix (the human drives at 1). */
  cpuMul: readonly [number, number];
  /** The lone CPU in Duel. */
  duelMul: readonly [number, number];
  /** How close to the cornering limit CPUs dare (0.8 timid .. 0.97 brave). */
  nerve: readonly [number, number];
  /** CPU speed while more than 55 m ahead of every human (1 = never waits). */
  waitMul: number;
  /** CPUs stop waiting on the final lap. */
  noWaitFinal: boolean;
  /** Extra CPU speed on the final lap. */
  finalPush: number;
  /** Adaptive solo skill (cpu.ts, 0..1) shifts CPU speed by up to this either way. */
  skillSpread: number;
  /** Top speed off the road. */
  offroadMul: number;
  /** A wall hit harder than `hardWall` m/s keeps this share of the speed... */
  hardWallKeep: number;
  hardWall: number;
  /** ...and wobbles (seconds) or spins (Gila) the bajaj. 0 = neither. */
  wallWobbleS: number;
  wallSpinS: number;
  boxRespawnS: number;
  /** Oil slicks spilled across the road when the leader starts the final lap (0 = none). */
  finalOil: number;
  /** A clean lap gives a nitro (boost item) if the item slot is empty. */
  cleanLapNitro: boolean;
}

const SANTAI: BajajRules = {
  cpuMul: [0.885, 0.945],
  duelMul: [0.94, 0.97],
  nerve: [0.82, 0.92],
  waitMul: 0.92,
  noWaitFinal: false,
  finalPush: 0,
  skillSpread: 0,
  offroadMul: 0.55,
  hardWallKeep: 0.9,
  hardWall: 4,
  wallWobbleS: 0,
  wallSpinS: 0,
  boxRespawnS: 3.5,
  finalOil: 0,
  cleanLapNitro: false,
};

const SERU: BajajRules = {
  cpuMul: [0.93, 0.975],
  duelMul: [0.965, 0.99],
  nerve: [0.86, 0.94],
  waitMul: 0.95,
  noWaitFinal: true,
  finalPush: 0.015,
  skillSpread: 0.02,
  offroadMul: 0.45,
  hardWallKeep: 0.75,
  hardWall: 6,
  wallWobbleS: 0.7,
  wallSpinS: 0,
  boxRespawnS: 5,
  finalOil: 3,
  cleanLapNitro: true,
};

const GILA: BajajRules = {
  cpuMul: [0.975, 1.01],
  duelMul: [1.0, 1.025],
  nerve: [0.9, 0.96],
  waitMul: 1,
  noWaitFinal: true,
  finalPush: 0.03,
  skillSpread: 0.025,
  offroadMul: 0.38,
  hardWallKeep: 0.6,
  hardWall: 6,
  wallWobbleS: 0,
  wallSpinS: 0.75,
  boxRespawnS: 6.5,
  finalOil: 5,
  cleanLapNitro: true,
};

export function rulesFor(level: Level): BajajRules {
  return byLevel(level, { santai: SANTAI, seru: SERU, gila: GILA });
}

/** The act of a racer on lap `lap` (1-based) of `laps`. */
export function actOf(lap: number, laps: number): Act {
  if (lap >= laps) return 3;
  return lap <= 1 ? 1 : 2;
}

/** CPU base speed: a point in the level's range, shifted by the adaptive solo skill (0..1). */
export function cpuBaseMul(rules: BajajRules, duel: boolean, pick: number, skill: number | null): number {
  const [lo, hi] = duel ? rules.duelMul : rules.cpuMul;
  const base = lo + (hi - lo) * Math.min(1, Math.max(0, pick));
  if (skill === null) return base;
  return base + (Math.min(1, Math.max(0, skill)) * 2 - 1) * rules.skillSpread;
}

/** Finish gap (ms) to the racer just ahead that counts as "Nyaris!" (measured, never invented). */
export const NEAR_MISS_MS = 1000;

/** Gaps (s) told on the phone, in half-second steps so the view does not change every frame. */
export function gapSeconds(metres: number, speed: number): number {
  const s = Math.max(0, metres) / Math.max(8, speed);
  return Math.round(s * 2) / 2;
}
