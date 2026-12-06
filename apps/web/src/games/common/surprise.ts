/**
 * Kejutan per ronde (PRD 6.6): one shared, pure planner for surprise rounds. A game lists the
 * surprises it offers (each one changes how the round is played, for everyone alike) and, if it has
 * one, its final-round twist ("Ronde final: poin dobel"). The plan is drawn once per match from a
 * seed, so the same seed always gives the same rounds; the game publishes the surprise of the
 * current round to far-away main screens like any other state, and announces it on the main
 * screen's intro card before the round starts.
 *
 * Rules: never on the first round, at most one surprise per round, none on Santai, sometimes on
 * Seru, more often on Gila (Gila always gets at least one when a round allows it). The final twist
 * only ever lands on the last round.
 */
import type { Level } from './level';

export interface SurprisePlanOptions<T extends string> {
  /** Any integer; the same seed, rounds, level and pool give the same plan. */
  seed: number;
  /** Rounds in the match (the plan has one slot per round, 0-based). */
  rounds: number;
  level: Level;
  /** Mid-match surprises the game offers right now (e.g. without the ones that need rivals). */
  pool: readonly T[];
  /** The game's final-round twist, if it has one. */
  final?: T;
  /** Rounds (0-based) the game lets a surprise land on; every round but the first by default. */
  eligible?: (round: number) => boolean;
}

/** How often each level gets surprises. Santai never does. */
export interface SurpriseOdds {
  /** Chance per eligible mid-match round. */
  chance: number;
  /** Most mid-match surprises per match = max(1, floor(rounds / perRounds)). */
  perRounds: number;
  /** Chance that the final round gets the game's twist. */
  finalChance: number;
  /** At least one surprise when any round allows it. */
  atLeastOne: boolean;
}

export const SURPRISE_ODDS: Readonly<Record<Level, SurpriseOdds | null>> = {
  santai: null,
  seru: { chance: 0.35, perRounds: 4, finalChance: 0.5, atLeastOne: false },
  gila: { chance: 0.6, perRounds: 3, finalChance: 1, atLeastOne: true },
};

/** Small seeded generator (mulberry32): deterministic on every device. */
export function surpriseRng(seed: number): () => number {
  let a = (Math.floor(seed) ^ 0x5eed_c0de) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/**
 * The surprise of every round (null = a normal round). Pure and deterministic. A surprise does not
 * repeat until the game's pool ran through, and two surprise rounds never follow each other, so
 * each one still feels like a surprise.
 */
export function planSurprises<T extends string>(opts: SurprisePlanOptions<T>): (T | null)[] {
  const rounds = Number.isFinite(opts.rounds) ? Math.max(0, Math.floor(opts.rounds)) : 0;
  const plan: (T | null)[] = Array.from({ length: rounds }, () => null);
  const odds = SURPRISE_ODDS[opts.level];
  if (!odds || rounds < 2) return plan;
  const rand = surpriseRng(opts.seed);
  const allowed = (r: number) => r > 0 && r < rounds && (opts.eligible ? opts.eligible(r) : true);
  const last = rounds - 1;

  // The final twist first: it owns the last round when it lands.
  const finalRound = opts.final !== undefined && allowed(last) && rand() < odds.finalChance;
  if (finalRound) plan[last] = opts.final as T;

  const pool = [...new Set(opts.pool)];
  if (pool.length === 0) return plan;
  const slots: number[] = [];
  for (let r = 1; r < rounds; r++) if (allowed(r) && !(finalRound && r === last)) slots.push(r);
  if (slots.length === 0) return plan;

  const cap = Math.max(1, Math.floor(rounds / odds.perRounds));
  let bag: T[] = [];
  const draw = (): T => {
    if (bag.length === 0) bag = shuffled(pool, rand);
    return bag.pop() as T;
  };
  const lonely = (r: number) => (plan[r - 1] ?? null) === null && (plan[r + 1] ?? null) === null;
  let placed = 0;
  for (const r of slots) {
    if (placed >= cap) break;
    // One draw per slot either way, so a skipped slot does not shift the rest of the plan.
    const hit = rand() < odds.chance;
    if (hit && lonely(r)) {
      plan[r] = draw();
      placed++;
    }
  }
  if (placed === 0 && odds.atLeastOne) {
    const calm = slots.filter(lonely);
    const from = calm.length > 0 ? calm : slots;
    const r = from[Math.floor(rand() * from.length)] as number;
    plan[r] = draw();
  }
  return plan;
}

/** The surprise of round `round` (0-based) in a plan, or null. */
export function surpriseAt<T extends string>(plan: readonly (T | null)[], round: number): T | null {
  return Number.isInteger(round) ? (plan[round] ?? null) : null;
}

/** Narrow an unknown value (e.g. from a mirror packet) to one of `ids`, else null. */
export function parseSurprise<T extends string>(v: unknown, ids: readonly T[]): T | null {
  return typeof v === 'string' && (ids as readonly string[]).includes(v) ? (v as T) : null;
}

function shuffled<T>(list: readonly T[], rand: () => number): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
}
