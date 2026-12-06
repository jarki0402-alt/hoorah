/**
 * Congklak computer brain (PRD 6.4, 6.6). Pure: every candidate hole is played out with the real
 * sowing rules from logic.ts, scored, ranked, and one is picked with human-like slips.
 *
 * Santai keeps the classic shallow lookahead. Seru and Gila plan several turns ahead with an
 * alpha-beta search (an extra turn keeps the same side moving), deepened step by step until a
 * node budget or a time budget runs out, so a weak Smart TV never stalls.
 *
 * Used for the solo opponent and for a side whose phones all dropped mid-game.
 */
import { bySkill, pickWithSlips, SKILL_MAX } from '../common/cpu';
import type { Level } from '../common/level';
import {
  type BurnRule,
  HOLES,
  holesOf,
  other,
  type Side,
  seedsOnSide,
  sow,
  sowFast,
  storeOf,
  validHoles,
} from './logic';

/** Ending in the own store is worth a little on its own (another move follows). */
const EXTRA_BONUS = 2;
/** How much the opponent's best reply counts against a move (a bit under 1: people hope). */
const REPLY_WEIGHT = 0.85;

export interface RankedHole {
  pos: number;
  score: number;
}

/** Plies of lookahead for a skill level: 1 (gentle), 2, or 3 (sharp). */
export function depthFor(skill: number): number {
  if (skill < 0.35) return 1;
  if (skill < 0.75) return 2;
  return 3;
}

/** Best net gain `side` can reach from `board`, looking `depth` plies ahead. */
function bestValue(board: readonly number[], side: Side, depth: number, burn: BurnRule | null): number {
  const holes = validHoles(board, side);
  if (holes.length === 0) return 0;
  let best = Number.NEGATIVE_INFINITY;
  for (const p of holes) best = Math.max(best, moveValue(board, side, p, depth, burn));
  return best;
}

/**
 * Value of sowing `pit`: seeds gained by the own store (captures included), plus a small extra
 * turn bonus. With depth left, an extra turn adds the best follow-up, any other ending subtracts
 * the opponent's best reply.
 */
export function moveValue(
  board: readonly number[],
  side: Side,
  pit: number,
  depth: number,
  burn: BurnRule | null = null,
): number {
  const own = storeOf(side);
  const t = sow(board, side, pit, burn);
  const gain = t.after[own]! - board[own]!;
  const extra = t.outcome === 'store';
  if (depth <= 1) return gain + (extra ? EXTRA_BONUS : 0);
  if (extra) return gain + EXTRA_BONUS / 2 + bestValue(t.after, side, depth - 1, burn);
  return gain - REPLY_WEIGHT * bestValue(t.after, other(side), depth - 1, burn);
}

/**
 * Every legal hole of `side`, best first. Ties go to the hole nearest the own store (the higher
 * position on that side), which is what most players reach for.
 */
export function rankHoles(
  board: readonly number[],
  side: Side,
  depth: number,
  burn: BurnRule | null = null,
): RankedHole[] {
  return validHoles(board, side)
    .map((pos) => ({ pos, score: moveValue(board, side, pos, depth, burn) }))
    .sort((a, b) => b.score - a.score || b.pos - a.pos);
}

/** The hole the computer plays: ranked by skill-dependent lookahead, with occasional slips. */
export function chooseHole(
  board: readonly number[],
  side: Side,
  skill: number,
  rnd: () => number = Math.random,
): number {
  const ranked = rankHoles(board, side, depthFor(skill));
  if (ranked.length === 0) throw new Error(`side ${side} has no move`);
  return pickWithSlips(ranked, skill, rnd).pos;
}

/* ------------------------------------------------------------------ search (Seru, Gila) */

/** How the brain plays at a level. */
export interface BrainPlan {
  /** Santai: the classic one-to-three ply lookahead. */
  classic: boolean;
  skill: number;
  /** Deepest search, in moves (an extra turn counts as a move). */
  depth: number;
  /** Most moves played out per decision. */
  nodes: number;
  /** Most ms per decision (checked every few hundred moves). */
  ms: number;
  /** Gila: slips only go to a move within this many seeds of the best. */
  slipWithin: number;
  burn: BurnRule | null;
}

/** The plan for a level and the remembered adaptive skill (cpu.ts). */
export function planFor(level: Level, skill: number, burn: BurnRule | null): BrainPlan {
  if (level === 'santai') {
    return { classic: true, skill, depth: depthFor(skill), nodes: 0, ms: 0, slipWithin: Infinity, burn };
  }
  if (level === 'seru') {
    return {
      classic: false,
      skill,
      depth: Math.round(bySkill(skill, 2, 5)),
      nodes: 6_000,
      ms: 40,
      slipWithin: Infinity,
      burn,
    };
  }
  return {
    classic: false,
    skill: Math.min(SKILL_MAX, skill + 0.25),
    depth: 9,
    nodes: 40_000,
    ms: 90,
    slipWithin: 1.5,
    burn,
  };
}

/** Seeds on the own side are worth a part of a seed: they go home at the end of the round. */
const SIDE_WEIGHT = 0.3;

class OutOfBudget extends Error {}

interface Ctx {
  nodes: number;
  maxNodes: number;
  deadline: number;
  now: () => number;
  burn: BurnRule | null;
}

/** Board value for `side`: store difference plus a part of the seeds still on each side. */
export function evaluate(board: readonly number[], side: Side): number {
  const o = other(side);
  return (
    board[storeOf(side)]! -
    board[storeOf(o)]! +
    SIDE_WEIGHT * (seedsOnSide(board, side) - seedsOnSide(board, o))
  );
}

/** The round is over (`side` has no move): seeds go home, the exact store difference counts. */
function final(board: readonly number[], side: Side): number {
  const o = other(side);
  return board[storeOf(side)]! - board[storeOf(o)]! + seedsOnSide(board, side) - seedsOnSide(board, o);
}

interface Child {
  board: number[];
  extra: boolean;
  key: number;
}

function children(board: readonly number[], side: Side, ctx: Ctx): Child[] {
  const out: Child[] = [];
  const own = storeOf(side);
  for (const p of holesOf(side)) {
    if (board[p]! <= 0) continue;
    if (++ctx.nodes > ctx.maxNodes) throw new OutOfBudget();
    const b = board.slice();
    const extra = sowFast(b, side, p, ctx.burn);
    out.push({ board: b, extra, key: (extra ? 100 : 0) + b[own]! - board[own]! });
  }
  if ((ctx.nodes & 255) < HOLES && ctx.now() > ctx.deadline) throw new OutOfBudget();
  // Moves that go again or gain most first: alpha-beta cuts more.
  return out.sort((a, b) => b.key - a.key);
}

/** Extra turns in a row searched without using up depth (a move that goes again is not a reply). */
const EXTENSIONS = 4;

/** Value for `side` of a position reached by a move with `depth` moves and `ext` extensions left. */
function after(
  c: Child,
  side: Side,
  depth: number,
  ext: number,
  alpha: number,
  beta: number,
  ctx: Ctx,
): number {
  if (c.extra) {
    return ext > 0
      ? negamax(c.board, side, depth, ext - 1, alpha, beta, ctx)
      : negamax(c.board, side, depth - 1, 0, alpha, beta, ctx);
  }
  return -negamax(c.board, other(side), depth - 1, ext, -beta, -alpha, ctx);
}

function negamax(
  board: readonly number[],
  side: Side,
  depth: number,
  ext: number,
  alpha: number,
  beta: number,
  ctx: Ctx,
): number {
  if (seedsOnSide(board, side) === 0) return final(board, side);
  if (depth <= 0) return evaluate(board, side);
  let best = Number.NEGATIVE_INFINITY;
  let a = alpha;
  for (const c of children(board, side, ctx)) {
    const v = after(c, side, depth, ext, a, beta, ctx);
    if (v > best) best = v;
    if (v > a) a = v;
    if (a >= beta) break;
  }
  return best;
}

/** Every legal hole scored by a full-window search `depth` moves deep. */
function rankAt(board: readonly number[], side: Side, depth: number, ctx: Ctx): RankedHole[] {
  const out: RankedHole[] = [];
  for (const p of validHoles(board, side)) {
    if (++ctx.nodes > ctx.maxNodes) throw new OutOfBudget();
    const b = board.slice();
    const extra = sowFast(b, side, p, ctx.burn);
    const v = after(
      { board: b, extra, key: 0 },
      side,
      depth,
      EXTENSIONS,
      Number.NEGATIVE_INFINITY,
      Number.POSITIVE_INFINITY,
      ctx,
    );
    out.push({ pos: p, score: v });
  }
  return out.sort((a, b) => b.score - a.score || b.pos - a.pos);
}

export interface SearchResult {
  ranked: RankedHole[];
  /** Deepest search that finished. */
  depth: number;
  nodes: number;
}

/** Fallback ranking without search: the board right after each move, going again counts extra. */
function greedy(board: readonly number[], side: Side, burn: BurnRule | null): RankedHole[] {
  return validHoles(board, side)
    .map((pos) => {
      const b = board.slice();
      const extra = sowFast(b, side, pos, burn);
      return { pos, score: evaluate(b, side) + (extra ? EXTRA_BONUS : 0) };
    })
    .sort((a, b) => b.score - a.score || b.pos - a.pos);
}

/**
 * Iterative deepening up to `plan.depth`: the ranking of the deepest search that finished within
 * the node and time budget (depth 0, a plain greedy ranking, when not even one move finished).
 */
export function search(
  board: readonly number[],
  side: Side,
  plan: Pick<BrainPlan, 'depth' | 'nodes' | 'ms' | 'burn'>,
  now: () => number = () => Date.now(),
): SearchResult {
  const ctx: Ctx = {
    nodes: 0,
    maxNodes: plan.nodes,
    deadline: now() + plan.ms,
    now,
    burn: plan.burn,
  };
  let ranked = greedy(board, side, plan.burn);
  let depth = 0;
  for (let d = 1; d <= plan.depth; d++) {
    try {
      ranked = rankAt(board, side, d, ctx);
      depth = d;
    } catch (e) {
      if (e instanceof OutOfBudget) break;
      throw e;
    }
  }
  return { ranked, depth, nodes: ctx.nodes };
}

/** The hole the computer plays at a level: searched, then picked with skill-dependent slips. */
export function choosePlanned(
  board: readonly number[],
  side: Side,
  plan: BrainPlan,
  rnd: () => number = Math.random,
  now: () => number = () => Date.now(),
): number {
  if (plan.classic) {
    const ranked = rankHoles(board, side, plan.depth, plan.burn);
    if (ranked.length === 0) throw new Error(`side ${side} has no move`);
    return pickWithSlips(ranked, plan.skill, rnd).pos;
  }
  const { ranked } = search(board, side, plan, now);
  if (ranked.length === 0) throw new Error(`side ${side} has no move`);
  const top = ranked[0]!.score;
  const near = ranked.filter((r) => r.score >= top - plan.slipWithin);
  return pickWithSlips(near, plan.skill, rnd).pos;
}
