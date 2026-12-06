/**
 * Tarik Tambang difficulty (PRD 6.6): what Santai, Seru and Gila change, and how a match escalates
 * over three acts (first round, middle rounds, the deciding round). Pure data plus small helpers;
 * `TarikMatch` reads them, nothing here keeps state.
 *
 *  - Santai: today's forgiving feel. Mashing works, the ring only speeds up a little.
 *  - Seru:   "napas" (stamina). Mashing above the breathing rate drains it; out of breath your taps
 *            pull at 40 % until you ease off. Supers give breath back and grow with the combo. The
 *            ring speeds up every act, the rope gets heavier, and "Licin!" moments double every tap.
 *  - Gila:   less breath, harsher penalty (25 %), tighter super window, faster ring, more Licin.
 */
import { byLevel, type Level } from '../common/level';

/** 1 = first round, 2 = middle rounds, 3 = the round that decides the match. */
export type Act = 1 | 2 | 3;
/** One value per act. */
export type PerAct<T> = readonly [T, T, T];

export interface StaminaRules {
  /** Napas spent per counted tap (napas runs 0..1). */
  drainPerTap: number;
  /** Napas regained per second, always: `recoverPerSec / drainPerTap` taps/s can be held forever. */
  recoverPerSec: number;
  /** Below this the phone warns that breath is running low. */
  lowAt: number;
  /** Out of breath (napas hit 0): taps pull with this weight until napas is back at `recoverTo`. */
  windedWeight: number;
  recoverTo: number;
  /** A super pull is a breath: it gives back this much napas. */
  superRefund: number;
}

export interface SlickRules {
  /** Pull clock ms at which a Licin moment starts, per act. */
  atMs: PerAct<readonly number[]>;
  durMs: number;
  /** Warning shown this long before it starts. */
  warnMs: number;
  /** Rope speed multiplier while it lasts (centering pull switched off too). */
  gainMul: number;
}

export interface LevelRules {
  /** A tap within this many ms of a ring cycle end is a super (never below ~80 ms: network jitter). */
  superWindowMs: number;
  superBonusTaps: number;
  /** Extra impulse per combo step beyond the first, up to this much. */
  comboBonusMax: number;
  ringPeriodMs: PerAct<number>;
  /** Rope speed per unit of force difference (rope units per second per tap/s). */
  pullGain: PerAct<number>;
  stamina: StaminaRules | null;
  slick: SlickRules | null;
}

export type SlickPhase = 'none' | 'soon' | 'on';

const SANTAI: LevelRules = {
  superWindowMs: 100,
  superBonusTaps: 6,
  comboBonusMax: 0,
  ringPeriodMs: [1600, 1500, 1400],
  pullGain: [0.0422, 0.0422, 0.0422],
  stamina: null,
  slick: null,
};

const SERU: LevelRules = {
  superWindowMs: 90,
  superBonusTaps: 6,
  comboBonusMax: 2,
  ringPeriodMs: [1500, 1300, 1150],
  pullGain: [0.0422, 0.047, 0.052],
  stamina: {
    drainPerTap: 0.1,
    recoverPerSec: 0.65,
    lowAt: 0.3,
    windedWeight: 0.4,
    recoverTo: 0.4,
    superRefund: 0.12,
  },
  slick: { atMs: [[], [17_000], [12_000, 27_000]], durMs: 3_500, warnMs: 1_500, gainMul: 2 },
};

const GILA: LevelRules = {
  superWindowMs: 80,
  superBonusTaps: 7,
  comboBonusMax: 3,
  ringPeriodMs: [1400, 1200, 1000],
  pullGain: [0.047, 0.052, 0.058],
  stamina: {
    drainPerTap: 0.11,
    recoverPerSec: 0.6,
    lowAt: 0.3,
    windedWeight: 0.25,
    recoverTo: 0.5,
    superRefund: 0.1,
  },
  slick: {
    atMs: [[20_000], [12_000, 28_000], [9_000, 21_000, 33_000]],
    durMs: 3_500,
    warnMs: 1_500,
    gainMul: 2.4,
  },
};

/**
 * Kejutan per ronde (PRD 6.6), from the shared planner: never the first round, none on Santai.
 * - berat:  "Tali Berat", the rope moves 30 % slower, so the round lasts and napas decides it.
 * - cincin: "Cincin Kilat", the ring spins 30 % faster and every super pulls 2 taps harder.
 */
export const TARIK_SURPRISES = ['berat', 'cincin'] as const;
export type TarikSurprise = (typeof TARIK_SURPRISES)[number];

export interface SurpriseMod {
  gainMul: number;
  ringMul: number;
  superAdd: number;
}

export const SURPRISE_MODS: Readonly<Record<TarikSurprise, SurpriseMod>> = {
  berat: { gainMul: 0.7, ringMul: 1, superAdd: 0 },
  cincin: { gainMul: 1, ringMul: 0.7, superAdd: 2 },
};

const NO_MOD: SurpriseMod = { gainMul: 1, ringMul: 1, superAdd: 0 };

export function surpriseMod(s: TarikSurprise | null): SurpriseMod {
  return s ? SURPRISE_MODS[s] : NO_MOD;
}

export function rulesFor(level: Level): LevelRules {
  return byLevel(level, { santai: SANTAI, seru: SERU, gila: GILA });
}

/** Which act a round belongs to: the deciding (or last) round is always act 3. */
export function actOf(round: number, totalRounds: number, decider: boolean): Act {
  if (decider || round >= totalRounds) return 3;
  return round <= 1 ? 1 : 2;
}

export function perAct<T>(values: PerAct<T>, act: Act): T {
  return act === 1 ? values[0] : act === 2 ? values[1] : values[2];
}

/** Taps per second a player can hold without ever running out of breath. */
export function sustainRate(st: StaminaRules): number {
  return st.recoverPerSec / st.drainPerTap;
}

/** Licin state at `elapsed` ms into the pull, and the index of the moment it belongs to (-1: none). */
export function slickAt(
  slick: SlickRules | null,
  act: Act,
  elapsed: number,
): { phase: SlickPhase; index: number } {
  if (!slick) return { phase: 'none', index: -1 };
  const starts = perAct(slick.atMs, act);
  for (let i = 0; i < starts.length; i++) {
    const start = starts[i]!;
    if (elapsed >= start && elapsed < start + slick.durMs) return { phase: 'on', index: i };
    if (elapsed >= start - slick.warnMs && elapsed < start) return { phase: 'soon', index: i };
  }
  return { phase: 'none', index: -1 };
}
