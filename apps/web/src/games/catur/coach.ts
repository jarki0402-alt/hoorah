/**
 * The coach: honest feedback from the engine's own analysis (PRD 6.6). Pure.
 *
 * Each turn the driver asks the engine for a short analysis of the position (best move, score,
 * forced mate). Once the analyses before and after a human move are known, the coach judges
 * that move: a missed mate in one ("Nyaris!"), a costly move (the mover's score dropped a lot),
 * a run of strong moves ("langkah jitu" beruntun), or a comeback from a clearly worse position.
 * Nothing is invented: a move is only judged when both analyses exist.
 *
 * Also here: what is hanging on the board right now (Santai hints) and a move as words.
 */
import {
  type Color,
  findMove,
  isAttacked,
  legalMoves,
  opposite,
  type PieceType,
  type Position,
  pseudoLegalMoves,
  sqName,
  typeOf,
} from './chess';
import type { Analysis } from './engine';
import { MATE_BOUND } from './engine';

/** A mover's score falling this far (centipawns) is a costly move. */
export const COSTLY_DROP = 250;
/** A move within this of the engine's best counts as strong ("jitu"). */
export const SHARP_DROP = 30;
/** Streak lengths that are announced. */
export const STREAK_CALLS: readonly number[] = [3, 5, 8, 12];
/** Comeback: from this far behind ... */
export const COMEBACK_LOW = -250;
/** ... back to this far ahead. */
export const COMEBACK_HIGH = 150;
/** Mates count as this many centipawns when comparing scores. */
const MATE_CP = 3_000;

export interface JudgedMove {
  ply: number;
  uci: string;
  color: Color;
  /** Players who chose it (credit and private notes). */
  by: number[];
  /** A human chose it (only human moves are judged). */
  human: boolean;
  /** The move ended the game by checkmate. */
  mated: boolean;
}

export type CoachEvent =
  | { type: 'missedMate'; color: Color; by: number[]; best: string; ply: number }
  | { type: 'costly'; color: Color; by: number[]; best: string; drop: number; ply: number }
  | { type: 'streak'; color: Color; by: number[]; count: number }
  | { type: 'comeback'; color: Color; by: number[] };

/** A score for comparisons: mates become large but finite numbers. */
export function flatScore(a: Pick<Analysis, 'score'>): number {
  if (a.score > MATE_BOUND) return MATE_CP;
  if (a.score < -MATE_BOUND) return -MATE_CP;
  return Math.max(-MATE_CP + 1, Math.min(MATE_CP - 1, a.score));
}

export class Coach {
  private readonly evals = new Map<number, Analysis>();
  private readonly moves = new Map<number, JudgedMove>();
  private readonly judged = new Set<number>();
  private readonly streak: Record<Color, number> = { w: 0, b: 0 };
  /** Was this side clearly worse since its last comeback? */
  private readonly behind: Record<Color, boolean> = { w: false, b: false };
  /** Latest known score per colour, from its own side. */
  private readonly lastScore: Record<Color, number | null> = { w: null, b: null };

  /** The analysis of the position before ply `ply` (side to move's point of view). */
  onEval(ply: number, a: Analysis, mover: Color): CoachEvent[] {
    if (this.evals.has(ply)) return [];
    this.evals.set(ply, a);
    this.lastScore[mover] = flatScore(a);
    this.lastScore[opposite(mover)] = -flatScore(a);
    return [...this.judge(ply - 1), ...this.judge(ply)];
  }

  /** Move `ply` was played. */
  onMove(m: JudgedMove): CoachEvent[] {
    this.moves.set(m.ply, m);
    return this.judge(m.ply);
  }

  analysis(ply: number): Analysis | undefined {
    return this.evals.get(ply);
  }

  /** The latest known score of `c` from its own side (centipawns, mates as ±3000), or null. */
  scoreOf(c: Color): number | null {
    return this.lastScore[c];
  }

  private judge(ply: number): CoachEvent[] {
    if (ply < 0 || this.judged.has(ply)) return [];
    const m = this.moves.get(ply);
    const pre = this.evals.get(ply);
    if (!m || !pre) return [];
    const post = this.evals.get(ply + 1);
    // A mating move needs no analysis after it; anything else waits for one.
    if (!m.mated && !post) return [];
    this.judged.add(ply);
    if (!m.human) return [];
    const events: CoachEvent[] = [];
    const before = flatScore(pre);
    const after = m.mated ? MATE_CP : post ? -flatScore(post) : before;
    const drop = before - after;
    const c = m.color;
    if (pre.mate === 1 && !m.mated) {
      events.push({ type: 'missedMate', color: c, by: m.by, best: pre.best, ply });
      this.streak[c] = 0;
    } else if (drop >= COSTLY_DROP && before > -800 && after < 600) {
      events.push({ type: 'costly', color: c, by: m.by, best: pre.best, drop, ply });
      this.streak[c] = 0;
    } else if (m.uci === pre.best || drop <= SHARP_DROP) {
      this.streak[c]++;
      if (STREAK_CALLS.includes(this.streak[c])) {
        events.push({ type: 'streak', color: c, by: m.by, count: this.streak[c] });
      }
    } else {
      this.streak[c] = 0;
    }
    if (after <= COMEBACK_LOW || before <= COMEBACK_LOW) this.behind[c] = true;
    if (this.behind[c] && after >= COMEBACK_HIGH && !m.mated) {
      this.behind[c] = false;
      events.push({ type: 'comeback', color: c, by: m.by });
    }
    return events;
  }
}

/* ------------------------------------------------------------------ hints */

const VALUE: Record<PieceType, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export interface Threat {
  piece: PieceType;
  square: string;
}

/**
 * The most valuable piece of the side to move (not the king or a pawn) that the opponent could
 * win right now: attacked and undefended, or attacked by something cheaper.
 */
export function hangingPiece(pos: Position): Threat | null {
  const own = pos.turn;
  const enemy = opposite(own);
  // The opponent's captures, as if it were their move.
  const flipped: Position = { ...pos, turn: enemy, ep: -1 };
  const cheapest = new Map<number, number>();
  for (const m of pseudoLegalMoves(flipped)) {
    if (!m.captured) continue;
    const v = VALUE[typeOf(m.piece)];
    const prev = cheapest.get(m.to);
    if (prev === undefined || v < prev) cheapest.set(m.to, v);
  }
  let best: Threat | null = null;
  let bestValue = 0;
  for (const [sq, attacker] of cheapest) {
    const p = pos.board[sq];
    if (!p) continue;
    const t = typeOf(p);
    if (t === 'k' || t === 'p') continue;
    const v = VALUE[t];
    const defended = isAttacked(pos.board, sq, own);
    if (defended && attacker >= v) continue;
    if (v > bestValue) {
      bestValue = v;
      best = { piece: t, square: sqName(sq) };
    }
  }
  return best;
}

/** A move broken into words for the phone: which piece, from where, to where, what it takes. */
export interface MoveWords {
  piece: PieceType;
  from: string;
  to: string;
  captured?: PieceType;
  promo?: PieceType;
  castle?: 'short' | 'long';
}

export function moveWords(pos: Position, text: string): MoveWords | null {
  const m = findMove(legalMoves(pos), text);
  if (!m) return null;
  const out: MoveWords = { piece: typeOf(m.piece), from: sqName(m.from), to: sqName(m.to) };
  if (m.captured) out.captured = typeOf(m.captured);
  if (m.promo) out.promo = m.promo;
  if (out.piece === 'k' && Math.abs(m.to - m.from) === 2) out.castle = m.to > m.from ? 'short' : 'long';
  return out;
}
