/**
 * Jago Masak recipes: numbers only (targets, time limits, hold windows). Every player-facing
 * word lives in strings.ts, keyed by the same ids.
 */
import type { GestureIcon } from '@hoorah/protocol';
import type { Level } from '../common/level';

export type GestureMode = 'tap' | 'stir' | 'swipe' | 'hold';
export type SwipeDir = 'up' | 'down' | 'left' | 'right';
export type DishId = 'nasgor' | 'sate' | 'martabak';

/** Where on the cooking island the camera looks during a step. */
export type Focus = 'board' | 'cobek' | 'bowl' | 'tray' | 'wok' | 'pan' | 'grill' | 'loyang' | 'plate';

/** Skill family, used for awards and sounds. */
export type Skill = 'knife' | 'pound' | 'stir' | 'swipe' | 'heat' | 'pour' | 'sprinkle';

export type StepId =
  | 'nasgor-chop'
  | 'nasgor-pound'
  | 'nasgor-saute'
  | 'nasgor-toss'
  | 'nasgor-egg'
  | 'nasgor-plate'
  | 'sate-cut'
  | 'sate-skewer'
  | 'sate-fan'
  | 'sate-flip'
  | 'sate-sauce'
  | 'sate-sprinkle'
  | 'mart-mix'
  | 'mart-pour'
  | 'mart-butter'
  | 'mart-sprinkle'
  | 'mart-fold'
  | 'mart-cut';

/**
 * Hold steps: the amount grows by 1 per `fillMs` of holding (presses add up). Releasing at or
 * above `lo` finishes the step; reaching `burn` while holding finishes it as a failure.
 */
export interface HoldSpec {
  fillMs: number;
  /** Golden window. */
  lo: number;
  hi: number;
  /** Center of the window and the half-width around it that counts as Sempurna. */
  sweet: number;
  perfect: number;
  /** Burnt (fry) or spilled (pour). */
  burn: number;
  over: 'burn' | 'spill';
}

export interface StepDef {
  id: StepId;
  mode: GestureMode;
  icon: GestureIcon;
  dir?: SwipeDir;
  focus: Focus;
  skill: Skill;
  /** Cooking time limit. */
  timeMs: number;
  /** Count steps: taps / quarter turns / swipes needed. Hold steps: 1. */
  target: number;
  /** Count steps finished within this many ms are Sempurna. */
  perfectMs: number;
  hold?: HoldSpec;
}

export interface Dish {
  id: DishId;
  steps: StepDef[];
}

const EGG: HoldSpec = { fillMs: 4000, lo: 0.6, hi: 0.82, sweet: 0.71, perfect: 0.055, burn: 1, over: 'burn' };
const SAUCE: HoldSpec = {
  fillMs: 3200,
  lo: 0.56,
  hi: 0.8,
  sweet: 0.68,
  perfect: 0.06,
  burn: 1,
  over: 'spill',
};
const BATTER: HoldSpec = {
  fillMs: 3400,
  lo: 0.6,
  hi: 0.82,
  sweet: 0.71,
  perfect: 0.055,
  burn: 1,
  over: 'spill',
};

export const DISHES: Record<DishId, Dish> = {
  nasgor: {
    id: 'nasgor',
    steps: [
      {
        id: 'nasgor-chop',
        mode: 'tap',
        icon: 'knife',
        focus: 'board',
        skill: 'knife',
        timeMs: 8000,
        target: 14,
        perfectMs: 4200,
      },
      {
        id: 'nasgor-pound',
        mode: 'tap',
        icon: 'pestle',
        focus: 'cobek',
        skill: 'pound',
        timeMs: 9000,
        target: 18,
        perfectMs: 4800,
      },
      {
        id: 'nasgor-saute',
        mode: 'stir',
        icon: 'spoon',
        focus: 'wok',
        skill: 'stir',
        timeMs: 8000,
        target: 12,
        perfectMs: 4200,
      },
      {
        id: 'nasgor-toss',
        mode: 'stir',
        icon: 'spoon',
        focus: 'wok',
        skill: 'stir',
        timeMs: 9000,
        target: 20,
        perfectMs: 5400,
      },
      {
        id: 'nasgor-egg',
        mode: 'hold',
        icon: 'pan',
        focus: 'pan',
        skill: 'heat',
        timeMs: 9000,
        target: 1,
        perfectMs: 0,
        hold: EGG,
      },
      {
        id: 'nasgor-plate',
        mode: 'swipe',
        icon: 'spoon',
        dir: 'down',
        focus: 'plate',
        skill: 'swipe',
        timeMs: 7000,
        target: 4,
        perfectMs: 3600,
      },
    ],
  },
  sate: {
    id: 'sate',
    steps: [
      {
        id: 'sate-cut',
        mode: 'tap',
        icon: 'knife',
        focus: 'board',
        skill: 'knife',
        timeMs: 8000,
        target: 14,
        perfectMs: 4200,
      },
      {
        id: 'sate-skewer',
        mode: 'swipe',
        icon: 'hand',
        dir: 'right',
        focus: 'tray',
        skill: 'swipe',
        timeMs: 7500,
        target: 5,
        perfectMs: 3800,
      },
      {
        id: 'sate-fan',
        mode: 'swipe',
        icon: 'hand',
        dir: 'left',
        focus: 'grill',
        skill: 'swipe',
        timeMs: 7500,
        target: 7,
        perfectMs: 4000,
      },
      {
        id: 'sate-flip',
        mode: 'swipe',
        icon: 'hand',
        dir: 'up',
        focus: 'grill',
        skill: 'swipe',
        timeMs: 7000,
        target: 4,
        perfectMs: 3400,
      },
      {
        id: 'sate-sauce',
        mode: 'hold',
        icon: 'spoon',
        focus: 'plate',
        skill: 'pour',
        timeMs: 9000,
        target: 1,
        perfectMs: 0,
        hold: SAUCE,
      },
      {
        id: 'sate-sprinkle',
        mode: 'tap',
        icon: 'shaker',
        focus: 'plate',
        skill: 'sprinkle',
        timeMs: 7000,
        target: 12,
        perfectMs: 3800,
      },
    ],
  },
  martabak: {
    id: 'martabak',
    steps: [
      {
        id: 'mart-mix',
        mode: 'stir',
        icon: 'spoon',
        focus: 'bowl',
        skill: 'stir',
        timeMs: 9000,
        target: 20,
        perfectMs: 5400,
      },
      {
        id: 'mart-pour',
        mode: 'hold',
        icon: 'pan',
        focus: 'loyang',
        skill: 'pour',
        timeMs: 9000,
        target: 1,
        perfectMs: 0,
        hold: BATTER,
      },
      {
        id: 'mart-butter',
        mode: 'stir',
        icon: 'spoon',
        focus: 'loyang',
        skill: 'stir',
        timeMs: 8000,
        target: 12,
        perfectMs: 4200,
      },
      {
        id: 'mart-sprinkle',
        mode: 'tap',
        icon: 'shaker',
        focus: 'loyang',
        skill: 'sprinkle',
        timeMs: 7500,
        target: 14,
        perfectMs: 4200,
      },
      {
        id: 'mart-fold',
        mode: 'swipe',
        icon: 'hand',
        dir: 'left',
        focus: 'loyang',
        skill: 'swipe',
        timeMs: 6500,
        target: 3,
        perfectMs: 3000,
      },
      {
        id: 'mart-cut',
        mode: 'tap',
        icon: 'knife',
        focus: 'board',
        skill: 'knife',
        timeMs: 7000,
        target: 8,
        perfectMs: 3600,
      },
    ],
  },
};

export const DISH_IDS: readonly DishId[] = ['nasgor', 'sate', 'martabak'];

/** Accent colour per dish (phone progress bar, HUD chips). No violet. */
export const DISH_COLOR: Record<DishId, string> = {
  nasgor: '#FF5A1F',
  sate: '#FFC928',
  martabak: '#22B35E',
};

/**
 * Dishes to cook, in a seeded order (three or more: the whole menu, shuffled). Difficulty comes
 * from the position in the match (see `planSteps`), not from the dish, so any order is fair.
 */
export function dishOrder(count: number, seed: number): DishId[] {
  const n = Math.max(1, Math.min(DISH_IDS.length, Math.floor(count)));
  const pool = [...DISH_IDS];
  const out: DishId[] = [];
  let s = Math.abs(Math.floor(seed)) >>> 0;
  for (let i = 0; i < n; i++) {
    s = (Math.imul(s ^ (s >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    const pick = pool.splice(s % pool.length, 1)[0]!;
    out.push(pick);
  }
  return out;
}

/* ------------------------------------------------------------------ Difficulty */

/**
 * Per-level multipliers on the base recipes above (PRD 6.6). Santai keeps the base numbers
 * (the old forgiving feel), Seru needs real effort, Gila is for experts.
 */
export interface MasakTuning {
  /** Count steps: target multiplier (more taps, turns or swipes). */
  target: number;
  /** Count steps: Sempurna time multiplier. */
  perfect: number;
  /** Time limit multiplier. */
  time: number;
  /** Extra tightening reached at the end of the match (0 = none), see `heatCurve`. */
  ramp: number;
  /** Extra multiplier on every window of the Hidangan Juri (the last dish). */
  judge: number;
  /** Hold steps: fill time multiplier (smaller = the needle runs faster). */
  fill: number;
  /** Hold steps: Sempurna half-width multiplier. */
  holdPerfect: number;
  /** Hold steps: golden window width multiplier. */
  band: number;
  /** Hold steps: the food burns (or spills) this far past the golden window; null = at 1. */
  burnPad: number | null;
  /** Hold steps: the golden window moves up to this much from its usual spot (seeded). */
  shift: number;
}

export const TUNING: Record<Level, MasakTuning> = {
  santai: {
    target: 1,
    perfect: 1,
    time: 1,
    ramp: 0,
    judge: 1,
    fill: 1,
    holdPerfect: 1,
    band: 1,
    burnPad: null,
    shift: 0,
  },
  seru: {
    target: 1.2,
    perfect: 0.85,
    time: 0.9,
    ramp: 0.15,
    judge: 0.92,
    fill: 0.9,
    holdPerfect: 0.72,
    band: 0.8,
    burnPad: 0.12,
    shift: 0.05,
  },
  gila: {
    target: 1.3,
    perfect: 0.75,
    time: 0.8,
    ramp: 0.2,
    judge: 0.9,
    fill: 0.8,
    holdPerfect: 0.55,
    band: 0.65,
    burnPad: 0.07,
    shift: 0.08,
  },
};

/** Share of the match played as a warm-up at the level's base numbers. */
export const WARMUP = 0.2;
/** No Sempurna window (hold) is ever narrower than this, whatever the level (network jitter). */
export const MIN_WINDOW_MS = 85;
/** A count step always leaves at least this long between Sempurna and the time limit. */
const PERFECT_GAP_MS = 1000;

/**
 * 0 during the warm-up (first WARMUP of the match), then rising to 1 at the last step: the
 * three-act curve (warm-up, ramp, climax). `index` counts steps over the whole match.
 */
export function heatCurve(index: number, total: number): number {
  if (total <= 1) return 0;
  const p = index / (total - 1);
  return Math.max(0, Math.min(1, (p - WARMUP) / (1 - WARMUP)));
}

/** Deterministic value in [-1, 1] for (seed, k). */
export function seededUnit(seed: number, k: number): number {
  let s = (Math.abs(Math.floor(seed)) ^ Math.imul(k + 1, 0x9e3779b1)) >>> 0;
  s = Math.imul(s ^ (s >>> 16), 0x85ebca6b) >>> 0;
  s = Math.imul(s ^ (s >>> 13), 0xc2b2ae35) >>> 0;
  s = (s ^ (s >>> 16)) >>> 0;
  return (s / 0xffffffff) * 2 - 1;
}

/**
 * One step tuned for the level and its place in the match. `heat` is `heatCurve`, `judge` marks
 * the Hidangan Juri, `shift` (-1..1) moves a hold step's golden window.
 */
export function tuneStep(
  base: StepDef,
  t: MasakTuning,
  heat: number,
  judge: boolean,
  shift: number,
): StepDef {
  const j = judge ? t.judge : 1;
  const tight = (1 - t.ramp * heat) * j;
  const timeMs = Math.round(base.timeMs * t.time * (1 - 0.5 * t.ramp * heat) * j);
  const h = base.hold;
  if (!h) {
    const target = Math.max(base.target, Math.round(base.target * t.target));
    const perfectMs = Math.min(Math.round(base.perfectMs * t.perfect * tight), timeMs - PERFECT_GAP_MS);
    return { ...base, timeMs, target, perfectMs };
  }
  const fillMs = Math.round(h.fillMs * t.fill);
  const half = ((h.hi - h.lo) / 2) * t.band;
  const pad = t.burnPad;
  const perfectMs = Math.max(
    MIN_WINDOW_MS,
    h.perfect * h.fillMs * t.holdPerfect * (1 - 0.5 * t.ramp * heat) * j,
  );
  const perfect = Math.min(half, perfectMs / fillMs);
  const maxSweet = (pad === null ? h.burn - 0.05 : 1 - pad) - half;
  const sweet = Math.max(
    0.3 + half,
    Math.min(maxSweet, h.sweet + Math.max(-1, Math.min(1, shift)) * t.shift),
  );
  const hi = sweet + half;
  const hold: HoldSpec = {
    ...h,
    fillMs,
    lo: sweet - half,
    hi,
    sweet,
    perfect,
    burn: pad === null ? h.burn : Math.min(1, hi + pad),
  };
  return { ...base, timeMs, hold };
}
