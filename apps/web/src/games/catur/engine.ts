/**
 * The chess engine for the computer opponent (PRD 6.4) and the coach (hints, honest feedback).
 * Pure; time comes in through `now`.
 *
 * It keeps its own compact board (0x88 numbers, make/unmake in place, Zobrist keys) so it can
 * look far ahead on a weak Smart TV: iterative deepening, alpha-beta with principal variation
 * search, a transposition table, null-move pruning, late move reductions, killer and history
 * move ordering, check extensions and a capture search at the leaves. The evaluation blends
 * middlegame and endgame terms: material, piece squares, mobility, pawn structure (doubled,
 * isolated, passed), rooks on open files and the pawn shield in front of the king.
 *
 * How strong it plays comes from a `SearchPlan` (`planFor(level, skill)`): Santai keeps the old,
 * gentle 1 to 3 ply player with human slips; Gila searches as deep as its time budget allows and
 * never slips on purpose. Every search stops at its node and time budget; iterative deepening
 * keeps the last finished depth. The driver runs searches in a worker (engine.worker.ts), off
 * the render path.
 */
import { pickWithSlips, SKILL_MAX, wobble } from '../common/cpu';
import type { Level } from '../common/level';
import { type Position, parseFen } from './chess';

export const MATE = 100_000;
/** Scores beyond this are mates. */
export const MATE_BOUND = MATE - 1_000;
const INF = 1_000_000;
const MAX_PLY = 100;
const MAX_MOVES = 256;

/* ------------------------------------------------------------------ plans */

export interface SearchPlan {
  /** Full-width plies (iterative deepening stops earlier at the budget). */
  depth: number;
  /** Plies of capture-only search at the leaves. */
  qDepth: number;
  /** Root moves within this many centipawns of the best stay candidates for a slip; 0 = best only. */
  margin: number;
  /** Time budget for one search (ms). */
  maxMs: number;
  /** Node budget for one search. */
  maxNodes: number;
  /** Skill fed to `pickWithSlips` among the candidates, or null to always play the best. */
  slips: number | null;
  /** Random centipawns added to candidates so games differ (a mate stays a mate). */
  noise: number;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/**
 * How the computer plays at a level and adaptive skill (0..1):
 *  - Santai: the old opponent, 1 to 3 plies with human slips.
 *  - Seru: 3 to 5 plies plus a full capture search, rare slips.
 *  - Gila: as deep as 0.9 to 2.5 s allow, no slips (only a little variety in the opening).
 */
export function planFor(level: Level, skill: number): SearchPlan {
  const s = clamp01(skill);
  if (level === 'santai') {
    const depth = s < 0.3 ? 1 : s < 0.65 ? 2 : 3;
    return {
      depth,
      qDepth: depth,
      margin: Math.round(350 - 310 * s),
      maxMs: 150,
      maxNodes: 40_000,
      slips: s,
      noise: Math.round(8 + 40 * (1 - s)),
    };
  }
  if (level === 'seru') {
    return {
      depth: 3 + (s >= 0.35 ? 1 : 0) + (s >= 0.75 ? 1 : 0),
      qDepth: 8,
      margin: Math.round(120 - 100 * s),
      maxMs: Math.round(300 + 500 * s),
      maxNodes: 400_000,
      slips: Math.min(SKILL_MAX, s + 0.3),
      noise: Math.round(4 + 16 * (1 - s)),
    };
  }
  return {
    depth: 40,
    qDepth: 16,
    margin: 0,
    maxMs: Math.round(900 + 1600 * s),
    maxNodes: 3_000_000,
    slips: null,
    noise: 0,
  };
}

/** The coach's quick look at a position (hints, feedback): short and exact, no slips. */
export const ANALYSIS_PLAN: SearchPlan = {
  depth: 5,
  qDepth: 8,
  margin: 0,
  maxMs: 300,
  maxNodes: 250_000,
  slips: null,
  noise: 0,
};

/** Never let a search take more than this share of the clock left (and never under 150 ms). */
export function capPlan(plan: SearchPlan, clockLeftMs: number): SearchPlan {
  if (!Number.isFinite(clockLeftMs)) return plan;
  const maxMs = Math.max(150, Math.min(plan.maxMs, Math.round(clockLeftMs / 25)));
  return maxMs === plan.maxMs ? plan : { ...plan, maxMs };
}

/* ------------------------------------------------------------------ board */

const PAWN = 1;
const KNIGHT = 2;
const BISHOP = 3;
const ROOK = 4;
const QUEEN = 5;
const KING = 6;

const CODE: Record<string, number> = {
  P: 1,
  N: 2,
  B: 3,
  R: 4,
  Q: 5,
  K: 6,
  p: -1,
  n: -2,
  b: -3,
  r: -4,
  q: -5,
  k: -6,
};
const PROMO_LETTER = ['', '', 'n', 'b', 'r', 'q'];

const N_OFF = [-33, -31, -18, -14, 14, 18, 31, 33];
const K_OFF = [-17, -16, -15, -1, 1, 15, 16, 17];
const DIAG = [-17, -15, 15, 17];
const ORTHO = [-16, -1, 1, 16];

const F_CAP = 1 << 17;
const F_EP = 1 << 18;
const F_DOUBLE = 1 << 19;
const F_CK = 1 << 20;
const F_CQ = 1 << 21;

const mFrom = (m: number) => m & 127;
const mTo = (m: number) => (m >> 7) & 127;
const mPromo = (m: number) => (m >> 14) & 7;
const encode = (from: number, to: number, promo: number, flags: number) =>
  from | (to << 7) | (promo << 14) | flags;

const onBoard = (sq: number) => (sq & 0x88) === 0;
const sqName = (sq: number) => `${'abcdefgh'[sq & 7]}${8 - (sq >> 4)}`;

/** Castling rights kept when a piece leaves or lands on a square (rook and king homes). */
const CASTLE_KEEP = new Int8Array(128).fill(15);
CASTLE_KEEP[112] = 15 & ~2;
CASTLE_KEEP[119] = 15 & ~1;
CASTLE_KEEP[116] = 15 & ~3;
CASTLE_KEEP[0] = 15 & ~8;
CASTLE_KEEP[7] = 15 & ~4;
CASTLE_KEEP[4] = 15 & ~12;

/* Zobrist keys: two 32-bit halves, from a fixed seed so every build agrees. */
const Z_LO = new Int32Array(13 * 128);
const Z_HI = new Int32Array(13 * 128);
const Z_CASTLE_LO = new Int32Array(16);
const Z_CASTLE_HI = new Int32Array(16);
const Z_EP_LO = new Int32Array(128);
const Z_EP_HI = new Int32Array(128);
let Z_SIDE_LO = 0;
let Z_SIDE_HI = 0;
{
  let s = 0x9e3779b9;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) | 0;
  };
  for (let i = 0; i < Z_LO.length; i++) {
    Z_LO[i] = next();
    Z_HI[i] = next();
  }
  for (let i = 0; i < 16; i++) {
    Z_CASTLE_LO[i] = next();
    Z_CASTLE_HI[i] = next();
  }
  for (let i = 0; i < 128; i++) {
    Z_EP_LO[i] = next();
    Z_EP_HI[i] = next();
  }
  Z_SIDE_LO = next();
  Z_SIDE_HI = next();
}
const zi = (piece: number, sq: number) => (piece + 6) * 128 + sq;

/* ------------------------------------------------------------------ evaluation tables */

const MAT_MG = [0, 100, 320, 330, 480, 950, 0];
const MAT_EG = [0, 120, 300, 320, 530, 950, 0];
const PHASE_W = [0, 0, 1, 1, 2, 4, 0];

/**
 * Square bonus for a piece type on (rank, file), seen from its own side: rank 0 is the own back
 * rank. Built from simple chess rules (centre, development, advance, king shelter).
 */
function squareBonus(t: number, rank: number, file: number, eg: boolean): number {
  const centre = 7 - (Math.abs(file - 3.5) + Math.abs(rank - 3.5));
  switch (t) {
    case PAWN: {
      const adv = rank - 1;
      if (eg) return adv * 12 + (rank === 6 ? 40 : 0);
      let v = adv * 6;
      if ((file === 3 || file === 4) && adv >= 1) v += rank <= 4 ? 20 : 12;
      if (rank === 6) v += 25;
      if (file === 0 || file === 7) v -= 5;
      return v;
    }
    case KNIGHT:
      return eg ? Math.round(centre * 6 - 20) : Math.round(centre * 8 - 26);
    case BISHOP:
      return eg ? Math.round(centre * 4 - 10) : Math.round(centre * 4 - 10) - (rank === 0 ? 10 : 0);
    case ROOK:
      return (rank === 6 ? (eg ? 15 : 20) : 0) + (!eg && (file === 3 || file === 4) ? 5 : 0);
    case QUEEN:
      return eg ? Math.round(centre * 4 - 10) : Math.round(centre * 2 - 5);
    case KING:
      if (eg) return Math.round(centre * 7 - 20);
      if (rank > 0) return Math.max(-80, -20 * rank);
      return file <= 2 || file >= 6 ? 25 : file === 4 ? 0 : -5;
    default:
      return 0;
  }
}

/** Material + square bonus, signed for white, per piece code (+6) and square. */
const PST_MG = new Int16Array(13 * 128);
const PST_EG = new Int16Array(13 * 128);
for (let t = 1; t <= 6; t++) {
  for (let sq = 0; sq < 128; sq++) {
    if (!onBoard(sq)) continue;
    const file = sq & 7;
    const row = sq >> 4;
    for (const white of [true, false]) {
      const rank = white ? 7 - row : row;
      const mg = MAT_MG[t]! + squareBonus(t, rank, file, false);
      const eg = MAT_EG[t]! + squareBonus(t, rank, file, true);
      const code = white ? t : -t;
      PST_MG[zi(code, sq)] = white ? mg : -mg;
      PST_EG[zi(code, sq)] = white ? eg : -eg;
    }
  }
}

/** Passed pawn bonus by rank from its own side (index 1..6). */
const PASSED_MG = [0, 5, 10, 18, 32, 55, 90, 0];
const PASSED_EG = [0, 10, 18, 35, 60, 100, 160, 0];

/* ------------------------------------------------------------------ engine */

class Abort extends Error {}

export interface ScoredMove {
  /** UCI, e.g. "e2e4". */
  move: string;
  score: number;
}

export interface EngineResult {
  move: string;
  /** Score of the chosen line for the side to move (centipawns, or near ±MATE). */
  score: number;
  /** Deepest finished iteration. */
  depth: number;
  nodes: number;
  /** Root candidates within the plan's margin, best first. */
  ranked: ScoredMove[];
}

export interface Analysis {
  /** Best move (UCI). */
  best: string;
  /** Centipawns for the side to move. */
  score: number;
  /** Plies to mate: positive = the side to move mates, negative = gets mated; null = none found. */
  mate: number | null;
  depth: number;
}

export interface SearchOptions {
  plan: SearchPlan;
  rnd?: () => number;
  /** Clock for the time budget (ms). */
  now?: () => number;
  /**
   * Positions already seen in this game (FEN or `positionKey` text). Returning to one counts as a
   * draw inside the search, so a winning side avoids repeating and a losing side looks for it.
   */
  seen?: Iterable<string>;
}

const TT_BITS = 18;
const TT_SIZE = 1 << TT_BITS;
const TT_MASK = TT_SIZE - 1;
const TT_EXACT = 1;
const TT_LOWER = 2;
const TT_UPPER = 3;

/**
 * One engine instance owns its board, transposition table and move-ordering memory. Reuse it
 * between searches (the worker keeps one) so the table carries over from move to move.
 */
export class Engine {
  private readonly sq = new Int8Array(128);
  private side = 1;
  private castle = 0;
  private ep = -1;
  private half = 0;
  private readonly king = new Int16Array(2);
  private lo = 0;
  private hi = 0;

  // Undo stack.
  private sp = 0;
  private readonly uCap = new Int8Array(1024);
  private readonly uCastle = new Int8Array(1024);
  private readonly uEp = new Int16Array(1024);
  private readonly uHalf = new Int16Array(1024);
  private readonly uLo = new Int32Array(1024);
  private readonly uHi = new Int32Array(1024);
  // Keys of the positions on the current search path (repetition).
  private readonly pathLo = new Int32Array(1024);
  private readonly pathHi = new Int32Array(1024);
  private pathLen = 0;
  private readonly past = new Map<number, number>();

  // Move lists per ply.
  private readonly moves = new Int32Array(MAX_PLY * MAX_MOVES);
  private readonly scores = new Int32Array(MAX_PLY * MAX_MOVES);
  private readonly killers = new Int32Array(MAX_PLY * 2);
  private readonly history = new Int32Array(13 * 128);

  // Transposition table.
  private readonly ttLo = new Int32Array(TT_SIZE);
  private readonly ttHi = new Int32Array(TT_SIZE);
  private readonly ttMove = new Int32Array(TT_SIZE);
  private readonly ttScore = new Int32Array(TT_SIZE);
  private readonly ttDepth = new Int8Array(TT_SIZE);
  private readonly ttFlag = new Int8Array(TT_SIZE);

  // Per search.
  nodes = 0;
  private maxNodes = 0;
  private deadline = 0;
  private armed = false;
  private clock: () => number = () => performance.now();
  private qDepth = 8;

  /* -------------------------------------------------------------- setup */

  /** Loads a position from the rules module. */
  load(pos: Position): void {
    this.sq.fill(0);
    for (let s = 0; s < 128; s++) {
      const p = pos.board[s];
      if (p && onBoard(s)) this.sq[s] = CODE[p] ?? 0;
    }
    this.side = pos.turn === 'w' ? 1 : -1;
    this.castle = pos.castling & 15;
    this.half = pos.halfmove;
    this.king[0] = pos.kings.w;
    this.king[1] = pos.kings.b;
    // Keep the en passant square only when a capture there is possible (like positionKey).
    this.ep = -1;
    if (pos.ep >= 0) {
      const pawn = this.side; // capturing pawn of the side to move
      const from = pos.ep + (this.side === 1 ? 16 : -16);
      for (const d of [-1, 1]) {
        const s = from + d;
        if (onBoard(s) && this.sq[s] === pawn) this.ep = pos.ep;
      }
    }
    this.rehash();
    this.sp = 0;
    this.pathLen = 0;
    this.pushPath();
  }

  private rehash(): void {
    let lo = 0;
    let hi = 0;
    for (let s = 0; s < 128; s++) {
      const p = this.sq[s]!;
      if (p) {
        lo ^= Z_LO[zi(p, s)]!;
        hi ^= Z_HI[zi(p, s)]!;
      }
    }
    lo ^= Z_CASTLE_LO[this.castle]!;
    hi ^= Z_CASTLE_HI[this.castle]!;
    if (this.ep >= 0) {
      lo ^= Z_EP_LO[this.ep]!;
      hi ^= Z_EP_HI[this.ep]!;
    }
    if (this.side === -1) {
      lo ^= Z_SIDE_LO;
      hi ^= Z_SIDE_HI;
    }
    this.lo = lo;
    this.hi = hi;
  }

  /** Zobrist key of a position: [low, high] 32-bit halves. */
  keyOf(pos: Position): [number, number] {
    this.load(pos);
    return [this.lo, this.hi];
  }

  /** The current key, recomputed from scratch (tests: must match the incremental one). */
  freshKey(): [number, number] {
    const lo = this.lo;
    const hi = this.hi;
    this.rehash();
    const out: [number, number] = [this.lo, this.hi];
    this.lo = lo;
    this.hi = hi;
    return out;
  }

  get key(): [number, number] {
    return [this.lo, this.hi];
  }

  private setPast(seen: Iterable<string> | undefined): void {
    this.past.clear();
    if (!seen) return;
    for (const text of seen) {
      try {
        const parts = text.trim().split(/\s+/);
        const fen = parts.length >= 6 ? text : `${parts.slice(0, 4).join(' ')} 0 1`;
        const [lo, hi] = this.keyOf(parseFen(fen));
        this.past.set(lo, hi);
      } catch {
        // A malformed entry only weakens repetition detection.
      }
    }
  }

  private pushPath(): void {
    this.pathLo[this.pathLen] = this.lo;
    this.pathHi[this.pathLen] = this.hi;
    this.pathLen++;
  }

  /** The current position occurred before: earlier in the game, or earlier on this path. */
  private repeated(): boolean {
    if (this.past.get(this.lo) === this.hi) return true;
    const last = this.pathLen - 1;
    const stop = Math.max(0, last - this.half);
    for (let i = last - 2; i >= stop; i -= 2) {
      if (this.pathLo[i] === this.lo && this.pathHi[i] === this.hi) return true;
    }
    return false;
  }

  /* -------------------------------------------------------------- attacks and moves */

  /** Is `s` attacked by side `by` (1 white, -1 black)? */
  attacked(s: number, by: number): boolean {
    const b = this.sq;
    // Pawns: a white pawn on s+15 / s+17 attacks s; a black pawn on s-15 / s-17.
    if (by === 1) {
      if (onBoard(s + 15) && b[s + 15] === PAWN) return true;
      if (onBoard(s + 17) && b[s + 17] === PAWN) return true;
    } else {
      if (onBoard(s - 15) && b[s - 15] === -PAWN) return true;
      if (onBoard(s - 17) && b[s - 17] === -PAWN) return true;
    }
    const kn = KNIGHT * by;
    for (let i = 0; i < 8; i++) {
      const t = s + N_OFF[i]!;
      if (onBoard(t) && b[t] === kn) return true;
    }
    const kg = KING * by;
    for (let i = 0; i < 8; i++) {
      const t = s + K_OFF[i]!;
      if (onBoard(t) && b[t] === kg) return true;
    }
    const bi = BISHOP * by;
    const ro = ROOK * by;
    const qu = QUEEN * by;
    for (let i = 0; i < 4; i++) {
      const d = DIAG[i]!;
      let t = s + d;
      while (onBoard(t)) {
        const p = b[t]!;
        if (p) {
          if (p === bi || p === qu) return true;
          break;
        }
        t += d;
      }
    }
    for (let i = 0; i < 4; i++) {
      const d = ORTHO[i]!;
      let t = s + d;
      while (onBoard(t)) {
        const p = b[t]!;
        if (p) {
          if (p === ro || p === qu) return true;
          break;
        }
        t += d;
      }
    }
    return false;
  }

  inCheck(): boolean {
    return this.attacked(this.king[this.side === 1 ? 0 : 1]!, -this.side);
  }

  /** Pseudo-legal moves into the ply's buffer; returns the count. `quiet` false = captures and queen promotions only. */
  private gen(ply: number, quiet: boolean): number {
    const b = this.sq;
    const side = this.side;
    const list = this.moves;
    const base = ply * MAX_MOVES;
    let n = 0;
    const push = (m: number) => {
      if (n < MAX_MOVES) list[base + n++] = m;
    };
    for (let from = 0; from < 128; from++) {
      if (from & 0x88) {
        from += 7;
        continue;
      }
      const p = b[from]!;
      if (p === 0 || (p > 0 ? 1 : -1) !== side) continue;
      const t = p > 0 ? p : -p;
      if (t === PAWN) {
        const dir = side === 1 ? -16 : 16;
        const startRow = side === 1 ? 6 : 1;
        const lastRow = side === 1 ? 0 : 7;
        const one = from + dir;
        if (onBoard(one) && b[one] === 0) {
          if (one >> 4 === lastRow) {
            push(encode(from, one, QUEEN, 0));
            if (quiet) {
              push(encode(from, one, ROOK, 0));
              push(encode(from, one, BISHOP, 0));
              push(encode(from, one, KNIGHT, 0));
            }
          } else if (quiet) {
            push(encode(from, one, 0, 0));
            const two = one + dir;
            if (from >> 4 === startRow && b[two] === 0) push(encode(from, two, 0, F_DOUBLE));
          }
        }
        for (const d of [dir - 1, dir + 1]) {
          const to = from + d;
          if (!onBoard(to)) continue;
          const q = b[to]!;
          if (q !== 0 && (q > 0 ? 1 : -1) !== side) {
            if (to >> 4 === lastRow) {
              push(encode(from, to, QUEEN, F_CAP));
              if (quiet) {
                push(encode(from, to, ROOK, F_CAP));
                push(encode(from, to, BISHOP, F_CAP));
                push(encode(from, to, KNIGHT, F_CAP));
              }
            } else {
              push(encode(from, to, 0, F_CAP));
            }
          } else if (to === this.ep) {
            push(encode(from, to, 0, F_CAP | F_EP));
          }
        }
        continue;
      }
      if (t === KNIGHT || t === KING) {
        const offs = t === KNIGHT ? N_OFF : K_OFF;
        for (let i = 0; i < 8; i++) {
          const to = from + offs[i]!;
          if (!onBoard(to)) continue;
          const q = b[to]!;
          if (q === 0) {
            if (quiet) push(encode(from, to, 0, 0));
          } else if ((q > 0 ? 1 : -1) !== side) {
            push(encode(from, to, 0, F_CAP));
          }
        }
        if (t === KING && quiet) this.genCastles(from, push);
        continue;
      }
      const dirs = t === BISHOP ? DIAG : t === ROOK ? ORTHO : K_OFF;
      for (let i = 0; i < dirs.length; i++) {
        const d = dirs[i]!;
        let to = from + d;
        while (onBoard(to)) {
          const q = b[to]!;
          if (q === 0) {
            if (quiet) push(encode(from, to, 0, 0));
          } else {
            if ((q > 0 ? 1 : -1) !== side) push(encode(from, to, 0, F_CAP));
            break;
          }
          to += d;
        }
      }
    }
    return n;
  }

  private genCastles(from: number, push: (m: number) => void): void {
    const b = this.sq;
    if (this.side === 1) {
      if (from !== 116) return;
      if (this.castle & 1 && b[117] === 0 && b[118] === 0 && b[119] === ROOK) {
        if (!this.attacked(116, -1) && !this.attacked(117, -1) && !this.attacked(118, -1))
          push(encode(116, 118, 0, F_CK));
      }
      if (this.castle & 2 && b[115] === 0 && b[114] === 0 && b[113] === 0 && b[112] === ROOK) {
        if (!this.attacked(116, -1) && !this.attacked(115, -1) && !this.attacked(114, -1))
          push(encode(116, 114, 0, F_CQ));
      }
    } else {
      if (from !== 4) return;
      if (this.castle & 4 && b[5] === 0 && b[6] === 0 && b[7] === -ROOK) {
        if (!this.attacked(4, 1) && !this.attacked(5, 1) && !this.attacked(6, 1)) push(encode(4, 6, 0, F_CK));
      }
      if (this.castle & 8 && b[3] === 0 && b[2] === 0 && b[1] === 0 && b[0] === -ROOK) {
        if (!this.attacked(4, 1) && !this.attacked(3, 1) && !this.attacked(2, 1)) push(encode(4, 2, 0, F_CQ));
      }
    }
  }

  private xor(piece: number, s: number): void {
    const i = zi(piece, s);
    this.lo ^= Z_LO[i]!;
    this.hi ^= Z_HI[i]!;
  }

  /** Plays `m`; returns false (and takes it back) if it leaves the own king in check. */
  make(m: number): boolean {
    const b = this.sq;
    const from = mFrom(m);
    const to = mTo(m);
    const promo = mPromo(m);
    const side = this.side;
    const piece = b[from]!;
    const capSq = m & F_EP ? to + (side === 1 ? 16 : -16) : to;
    const cap = b[capSq]!;
    const sp = this.sp++;
    this.uCap[sp] = cap;
    this.uCastle[sp] = this.castle;
    this.uEp[sp] = this.ep;
    this.uHalf[sp] = this.half;
    this.uLo[sp] = this.lo;
    this.uHi[sp] = this.hi;

    this.xor(piece, from);
    b[from] = 0;
    if (cap) {
      this.xor(cap, capSq);
      b[capSq] = 0;
    }
    const placed = promo ? promo * side : piece;
    b[to] = placed;
    this.xor(placed, to);
    if (m & F_CK) {
      const rook = b[to + 1]!;
      b[to + 1] = 0;
      b[to - 1] = rook;
      this.xor(rook, to + 1);
      this.xor(rook, to - 1);
    } else if (m & F_CQ) {
      const rook = b[to - 2]!;
      b[to - 2] = 0;
      b[to + 1] = rook;
      this.xor(rook, to - 2);
      this.xor(rook, to + 1);
    }
    if (piece === KING * side) this.king[side === 1 ? 0 : 1] = to;

    const castle = this.castle & CASTLE_KEEP[from]! & CASTLE_KEEP[to]!;
    if (castle !== this.castle) {
      this.lo ^= Z_CASTLE_LO[this.castle]! ^ Z_CASTLE_LO[castle]!;
      this.hi ^= Z_CASTLE_HI[this.castle]! ^ Z_CASTLE_HI[castle]!;
      this.castle = castle;
    }
    if (this.ep >= 0) {
      this.lo ^= Z_EP_LO[this.ep]!;
      this.hi ^= Z_EP_HI[this.ep]!;
    }
    this.ep = -1;
    if (m & F_DOUBLE) {
      // Only when an enemy pawn could actually take en passant.
      const enemy = -PAWN * side;
      if ((onBoard(to - 1) && b[to - 1] === enemy) || (onBoard(to + 1) && b[to + 1] === enemy)) {
        this.ep = (from + to) >> 1;
        this.lo ^= Z_EP_LO[this.ep]!;
        this.hi ^= Z_EP_HI[this.ep]!;
      }
    }
    this.half = piece === PAWN * side || cap ? 0 : this.half + 1;
    this.side = -side;
    this.lo ^= Z_SIDE_LO;
    this.hi ^= Z_SIDE_HI;
    this.pushPath();
    if (this.attacked(this.king[side === 1 ? 0 : 1]!, -side)) {
      this.unmake(m);
      return false;
    }
    return true;
  }

  unmake(m: number): void {
    const b = this.sq;
    const sp = --this.sp;
    this.pathLen--;
    const side = -this.side; // the mover
    this.side = side;
    const from = mFrom(m);
    const to = mTo(m);
    const placed = b[to]!;
    const piece = mPromo(m) ? PAWN * side : placed;
    b[from] = piece;
    b[to] = 0;
    const cap = this.uCap[sp]!;
    if (cap) b[m & F_EP ? to + (side === 1 ? 16 : -16) : to] = cap;
    if (m & F_CK) {
      b[to + 1] = b[to - 1]!;
      b[to - 1] = 0;
    } else if (m & F_CQ) {
      b[to - 2] = b[to + 1]!;
      b[to + 1] = 0;
    }
    if (piece === KING * side) this.king[side === 1 ? 0 : 1] = from;
    this.castle = this.uCastle[sp]!;
    this.ep = this.uEp[sp]!;
    this.half = this.uHalf[sp]!;
    this.lo = this.uLo[sp]!;
    this.hi = this.uHi[sp]!;
  }

  private makeNull(): void {
    const sp = this.sp++;
    this.uCap[sp] = 0;
    this.uCastle[sp] = this.castle;
    this.uEp[sp] = this.ep;
    this.uHalf[sp] = this.half;
    this.uLo[sp] = this.lo;
    this.uHi[sp] = this.hi;
    if (this.ep >= 0) {
      this.lo ^= Z_EP_LO[this.ep]!;
      this.hi ^= Z_EP_HI[this.ep]!;
    }
    this.ep = -1;
    this.half++;
    this.side = -this.side;
    this.lo ^= Z_SIDE_LO;
    this.hi ^= Z_SIDE_HI;
    this.pushPath();
  }

  private unmakeNull(): void {
    const sp = --this.sp;
    this.pathLen--;
    this.side = -this.side;
    this.ep = this.uEp[sp]!;
    this.half = this.uHalf[sp]!;
    this.lo = this.uLo[sp]!;
    this.hi = this.uHi[sp]!;
  }

  /** Legal moves of the loaded position, as engine codes. */
  legal(): number[] {
    const n = this.gen(0, true);
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const m = this.moves[i]!;
      if (this.make(m)) {
        out.push(m);
        this.unmake(m);
      }
    }
    return out;
  }

  /** Leaf count (tests: must match the rules module's perft). */
  perft(depth: number, ply = 1): number {
    if (depth === 0) return 1;
    const n = this.gen(ply, true);
    let total = 0;
    for (let i = 0; i < n; i++) {
      const m = this.moves[ply * MAX_MOVES + i]!;
      if (!this.make(m)) continue;
      total += this.perft(depth - 1, ply + 1);
      this.unmake(m);
    }
    return total;
  }

  uci(m: number): string {
    const promo = mPromo(m);
    return `${sqName(mFrom(m))}${sqName(mTo(m))}${promo ? PROMO_LETTER[promo] : ''}`;
  }

  /* -------------------------------------------------------------- evaluation */

  /** Static evaluation in centipawns from the side to move's point of view. */
  evaluate(): number {
    const b = this.sq;
    let mg = 0;
    let eg = 0;
    let phase = 0;
    // Pawn rows per file, as bit masks of rows (row 0 = rank 8).
    const wp = [0, 0, 0, 0, 0, 0, 0, 0];
    const bp = [0, 0, 0, 0, 0, 0, 0, 0];
    let wBishops = 0;
    let bBishops = 0;
    let wNonPawn = 0;
    let bNonPawn = 0;
    let wPawns = 0;
    let bPawns = 0;
    const rooks: number[] = [];
    for (let s = 0; s < 120; s++) {
      if (s & 0x88) {
        s += 7;
        continue;
      }
      const p = b[s]!;
      if (p === 0) continue;
      const i = zi(p, s);
      mg += PST_MG[i]!;
      eg += PST_EG[i]!;
      const t = p > 0 ? p : -p;
      const sign = p > 0 ? 1 : -1;
      phase += PHASE_W[t]!;
      if (t === PAWN) {
        if (sign > 0) {
          wp[s & 7]! |= 1 << (s >> 4);
          wPawns++;
        } else {
          bp[s & 7]! |= 1 << (s >> 4);
          bPawns++;
        }
        continue;
      }
      if (t !== KING) {
        if (sign > 0) wNonPawn += MAT_MG[t]!;
        else bNonPawn += MAT_MG[t]!;
      }
      if (t === BISHOP) {
        if (sign > 0) wBishops++;
        else bBishops++;
      }
      if (t === ROOK) rooks.push(s);
      // Mobility: squares reachable that are not own pieces.
      if (t === KNIGHT) {
        let c = 0;
        for (let k = 0; k < 8; k++) {
          const to = s + N_OFF[k]!;
          if (onBoard(to) && b[to]! * sign <= 0) c++;
        }
        mg += sign * (c - 4) * 4;
        eg += sign * (c - 4) * 4;
      } else if (t === BISHOP || t === ROOK || t === QUEEN) {
        const dirs = t === BISHOP ? DIAG : t === ROOK ? ORTHO : K_OFF;
        let c = 0;
        for (let k = 0; k < dirs.length; k++) {
          const d = dirs[k]!;
          let to = s + d;
          while (onBoard(to)) {
            const q = b[to]!;
            if (q === 0) c++;
            else {
              if (q * sign < 0) c++;
              break;
            }
            to += d;
          }
        }
        if (t === BISHOP) {
          mg += sign * (c - 6) * 5;
          eg += sign * (c - 6) * 5;
        } else if (t === ROOK) {
          mg += sign * (c - 6) * 2;
          eg += sign * (c - 6) * 4;
        } else {
          mg += sign * (c - 12);
          eg += sign * (c - 12) * 2;
        }
      }
    }
    if (wBishops >= 2) {
      mg += 30;
      eg += 50;
    }
    if (bBishops >= 2) {
      mg -= 30;
      eg -= 50;
    }
    // Pawn structure.
    for (let f = 0; f < 8; f++) {
      const wl = f > 0 ? wp[f - 1]! : 0;
      const wr = f < 7 ? wp[f + 1]! : 0;
      const bl = f > 0 ? bp[f - 1]! : 0;
      const br = f < 7 ? bp[f + 1]! : 0;
      const wn = popcount(wp[f]!);
      const bn = popcount(bp[f]!);
      if (wn > 1) {
        mg -= 12 * (wn - 1);
        eg -= 20 * (wn - 1);
      }
      if (bn > 1) {
        mg += 12 * (bn - 1);
        eg += 20 * (bn - 1);
      }
      if (wn && !wl && !wr) {
        mg -= 10 * wn;
        eg -= 15 * wn;
      }
      if (bn && !bl && !br) {
        mg += 10 * bn;
        eg += 15 * bn;
      }
      // Passed pawns: no enemy pawn ahead on this or a neighbouring file.
      const blockB = bp[f]! | bl | br;
      const blockW = wp[f]! | wl | wr;
      for (let row = 1; row < 7; row++) {
        if (wp[f]! & (1 << row) && (blockB & ((1 << row) - 1)) === 0) {
          const rank = 7 - row;
          mg += PASSED_MG[rank]!;
          eg += PASSED_EG[rank]!;
        }
        if (bp[f]! & (1 << row) && (blockW & ~((1 << (row + 1)) - 1)) === 0) {
          const rank = row;
          mg -= PASSED_MG[rank]!;
          eg -= PASSED_EG[rank]!;
        }
      }
    }
    // Rooks on open and half-open files.
    for (const s of rooks) {
      const f = s & 7;
      const white = b[s]! > 0;
      const own = white ? wp[f]! : bp[f]!;
      const their = white ? bp[f]! : wp[f]!;
      const bonus = own ? 0 : their ? 10 : 20;
      mg += white ? bonus : -bonus;
      eg += white ? bonus / 2 : -bonus / 2;
    }
    // King shelter (middlegame only): own pawns in front of a castled-side king.
    mg += this.shelter(this.king[0]!, 1, wp, bp) - this.shelter(this.king[1]!, -1, bp, wp);

    const ph = Math.min(24, phase);
    let score = (mg * ph + eg * (24 - ph)) / 24;
    // Without pawns, a small material edge rarely wins.
    if (score > 0 && wPawns === 0 && wNonPawn - bNonPawn < 400) score /= 4;
    if (score < 0 && bPawns === 0 && bNonPawn - wNonPawn < 400) score /= 4;
    score = Math.round(score);
    return this.side === 1 ? score : -score;
  }

  private shelter(k: number, side: number, own: number[], their: number[]): number {
    const row = k >> 4;
    const rank = side === 1 ? 7 - row : row;
    if (rank > 1) return -10;
    const kf = k & 7;
    let v = 0;
    for (let f = Math.max(0, kf - 1); f <= Math.min(7, kf + 1); f++) {
      const r1 = row - side;
      const r2 = row - 2 * side;
      const mask = own[f]!;
      if (r1 >= 0 && r1 < 8 && mask & (1 << r1)) v += 12;
      else if (r2 >= 0 && r2 < 8 && mask & (1 << r2)) v += 6;
      else if (!mask) v -= their[f] ? 15 : 25;
      else v -= 8;
    }
    return v;
  }

  /* -------------------------------------------------------------- search */

  private tick(): void {
    this.nodes++;
    if (!this.armed) return;
    if (this.nodes >= this.maxNodes) throw new Abort();
    if ((this.nodes & 1023) === 0 && this.clock() >= this.deadline) throw new Abort();
  }

  private hasPieces(side: number): boolean {
    const b = this.sq;
    for (let s = 0; s < 120; s++) {
      if (s & 0x88) {
        s += 7;
        continue;
      }
      const p = b[s]! * side;
      if (p > PAWN && p < KING) return true;
    }
    return false;
  }

  /** Orders the ply's moves by score: TT move, captures (MVV-LVA), promotions, killers, history. */
  private scoreMoves(ply: number, n: number, ttMove: number): void {
    const base = ply * MAX_MOVES;
    const b = this.sq;
    const k1 = this.killers[ply * 2]!;
    const k2 = this.killers[ply * 2 + 1]!;
    for (let i = 0; i < n; i++) {
      const m = this.moves[base + i]!;
      let s: number;
      if (m === ttMove) s = 2_000_000;
      else if (m & F_CAP) {
        const victim = m & F_EP ? PAWN : Math.abs(b[mTo(m)]!);
        const attacker = Math.abs(b[mFrom(m)]!);
        s = 1_000_000 + MAT_MG[victim]! * 10 - MAT_MG[attacker]! / 10 + (mPromo(m) === QUEEN ? 9000 : 0);
      } else if (mPromo(m) === QUEEN) s = 950_000;
      else if (m === k1) s = 900_000;
      else if (m === k2) s = 800_000;
      else s = Math.min(700_000, this.history[zi(b[mFrom(m)]!, mTo(m))]!);
      this.scores[base + i] = s;
    }
  }

  /** Swaps the best remaining move into slot `i` and returns it. */
  private pick(ply: number, i: number, n: number): number {
    const base = ply * MAX_MOVES;
    let best = i;
    let bs = this.scores[base + i]!;
    for (let j = i + 1; j < n; j++) {
      const s = this.scores[base + j]!;
      if (s > bs) {
        bs = s;
        best = j;
      }
    }
    if (best !== i) {
      const m = this.moves[base + i]!;
      this.moves[base + i] = this.moves[base + best]!;
      this.moves[base + best] = m;
      const s = this.scores[base + i]!;
      this.scores[base + i] = bs;
      this.scores[base + best] = s;
    }
    return this.moves[base + i]!;
  }

  private quiesce(alpha: number, beta: number, ply: number, q: number): number {
    this.tick();
    if (ply >= MAX_PLY - 1) return this.evaluate();
    const check = this.inCheck();
    if (check && q > 0) {
      const n = this.gen(ply, true);
      this.scoreMoves(ply, n, 0);
      let best = -INF;
      let legal = 0;
      for (let i = 0; i < n; i++) {
        const m = this.pick(ply, i, n);
        if (!this.make(m)) continue;
        legal++;
        const score = -this.quiesce(-beta, -alpha, ply + 1, q - 1);
        this.unmake(m);
        if (score > best) best = score;
        if (score > alpha) alpha = score;
        if (alpha >= beta) break;
      }
      return legal === 0 ? -MATE + ply : best;
    }
    const stand = this.evaluate();
    if (q <= 0 || stand >= beta) return stand;
    if (stand > alpha) alpha = stand;
    let best = stand;
    const n = this.gen(ply, false);
    this.scoreMoves(ply, n, 0);
    const b = this.sq;
    for (let i = 0; i < n; i++) {
      const m = this.pick(ply, i, n);
      // Delta pruning: even winning this piece for free would not lift the score to alpha.
      if (!mPromo(m)) {
        const victim = m & F_EP ? PAWN : Math.abs(b[mTo(m)]!);
        if (stand + MAT_EG[victim]! + 200 <= alpha) continue;
      }
      if (!this.make(m)) continue;
      const score = -this.quiesce(-beta, -alpha, ply + 1, q - 1);
      this.unmake(m);
      if (score > best) best = score;
      if (score > alpha) alpha = score;
      if (alpha >= beta) break;
    }
    return best;
  }

  private search(depth: number, alpha: number, beta: number, ply: number, nullOk: boolean): number {
    if (ply > 0) {
      if (this.half >= 100 || this.repeated()) return 0;
      // Mate distance pruning.
      alpha = Math.max(alpha, -MATE + ply);
      beta = Math.min(beta, MATE - ply - 1);
      if (alpha >= beta) return alpha;
    }
    const check = this.inCheck();
    if (check && ply < MAX_PLY - 20) depth++;
    if (depth <= 0) return this.quiesce(alpha, beta, ply, this.qDepth);
    this.tick();
    if (ply >= MAX_PLY - 10) return this.evaluate();

    const idx = this.lo & TT_MASK;
    let ttMove = 0;
    if (this.ttLo[idx] === this.lo && this.ttHi[idx] === this.hi) {
      ttMove = this.ttMove[idx]!;
      if (ply > 0 && this.ttDepth[idx]! >= depth) {
        let s = this.ttScore[idx]!;
        if (s > MATE_BOUND) s -= ply;
        else if (s < -MATE_BOUND) s += ply;
        const flag = this.ttFlag[idx];
        if (flag === TT_EXACT) return s;
        if (flag === TT_LOWER && s >= beta) return s;
        if (flag === TT_UPPER && s <= alpha) return s;
      }
    }
    const pv = beta - alpha > 1;

    // Null move: if passing still beats beta, a real move will too (not in check or bare endings).
    if (!pv && nullOk && !check && depth >= 3 && beta < MATE_BOUND && this.hasPieces(this.side)) {
      if (this.evaluate() >= beta) {
        this.makeNull();
        const score = -this.search(depth - 3, -beta, -beta + 1, ply + 1, false);
        this.unmakeNull();
        if (score >= beta) return beta;
      }
    }

    const n = this.gen(ply, true);
    this.scoreMoves(ply, n, ttMove);
    const origAlpha = alpha;
    let best = -INF;
    let bestMove = 0;
    let legal = 0;
    for (let i = 0; i < n; i++) {
      const m = this.pick(ply, i, n);
      const piece = this.sq[mFrom(m)]!;
      if (!this.make(m)) continue;
      legal++;
      const quiet = !(m & F_CAP) && !mPromo(m);
      let score: number;
      if (legal === 1) {
        score = -this.search(depth - 1, -beta, -alpha, ply + 1, true);
      } else {
        let r = 0;
        if (depth >= 3 && legal > 4 && quiet && !check && !this.inCheck()) r = legal > 12 ? 2 : 1;
        score = -this.search(depth - 1 - r, -alpha - 1, -alpha, ply + 1, true);
        if (score > alpha && (r > 0 || score < beta))
          score = -this.search(depth - 1, -beta, -alpha, ply + 1, true);
      }
      this.unmake(m);
      if (score > best) {
        best = score;
        bestMove = m;
      }
      if (score > alpha) alpha = score;
      if (alpha >= beta) {
        if (quiet) {
          if (this.killers[ply * 2] !== m) {
            this.killers[ply * 2 + 1] = this.killers[ply * 2]!;
            this.killers[ply * 2] = m;
          }
          const h = zi(piece, mTo(m));
          this.history[h] = Math.min(600_000, this.history[h]! + depth * depth);
        }
        break;
      }
    }
    if (legal === 0) return check ? -MATE + ply : 0;

    let stored = best;
    if (stored > MATE_BOUND) stored += ply;
    else if (stored < -MATE_BOUND) stored -= ply;
    this.ttLo[idx] = this.lo;
    this.ttHi[idx] = this.hi;
    this.ttMove[idx] = bestMove;
    this.ttScore[idx] = stored;
    this.ttDepth[idx] = Math.min(127, depth);
    this.ttFlag[idx] = best <= origAlpha ? TT_UPPER : best >= beta ? TT_LOWER : TT_EXACT;
    return best;
  }

  /**
   * One root iteration. With a margin, every move within `margin` of the best gets an exact score
   * (slip candidates); without, a principal variation search that only proves the best.
   */
  private root(depth: number, order: number[], margin: number): { move: number; score: number }[] {
    const out: { move: number; score: number }[] = [];
    let best = -INF;
    for (const m of order) {
      this.make(m);
      let score: number;
      if (this.repeated()) {
        score = 0;
      } else if (margin > 0) {
        const floor = best === -INF ? -INF : best - margin;
        score = -this.search(depth - 1, -INF, -floor, 1, true);
      } else if (best === -INF) {
        score = -this.search(depth - 1, -INF, INF, 1, true);
      } else {
        score = -this.search(depth - 1, -best - 1, -best, 1, true);
        if (score > best) score = -this.search(depth - 1, -INF, -best, 1, true);
      }
      this.unmake(m);
      out.push({ move: m, score });
      if (score > best) best = score;
    }
    // Without a margin only the best is exact; with one, moves that failed low only have an
    // upper bound at the floor and are not candidates.
    if (margin <= 0) return [out.find((s) => s.score === best)!];
    return out.filter((s) => s.score === best || s.score > best - margin).sort((a, b) => b.score - a.score);
  }

  /** Iterative deepening on the loaded position. Throws if there is no legal move. */
  think(
    plan: SearchPlan,
    clock: () => number,
    seen?: Iterable<string>,
  ): { ranked: { move: number; score: number }[]; depth: number } {
    const pos = this.snapshot();
    this.setPast(seen);
    this.restore(pos);
    const rootMoves = this.legal();
    if (rootMoves.length === 0) throw new Error('no legal move');
    this.clock = clock;
    this.nodes = 0;
    this.maxNodes = plan.maxNodes;
    this.qDepth = plan.qDepth;
    const start = clock();
    this.deadline = start + plan.maxMs;
    this.killers.fill(0);
    for (let i = 0; i < this.history.length; i++) this.history[i] = this.history[i]! >> 2;
    this.armed = false;
    // Depth 1 always finishes; deeper iterations stop at the budget and are thrown away.
    let ranked = this.root(1, this.orderRoot(rootMoves, []), plan.margin);
    let done = 1;
    this.armed = true;
    for (let d = 2; d <= plan.depth; d++) {
      // A mate found within this horizon will not get shorter by looking further.
      const top = ranked[0]!.score;
      if (Math.abs(top) > MATE_BOUND && MATE - Math.abs(top) < d) break;
      // Not enough time left for another, longer iteration.
      if (d > 2 && clock() - start > plan.maxMs * 0.55) break;
      const prior = ranked.map((s) => s.move);
      try {
        ranked = this.root(d, this.orderRoot(rootMoves, prior), plan.margin);
        done = d;
      } catch (e) {
        if (!(e instanceof Abort)) throw e;
        this.restore(pos);
        break;
      }
    }
    this.armed = false;
    return { ranked, depth: done };
  }

  private orderRoot(moves: number[], prior: number[]): number[] {
    const rest = moves.filter((m) => !prior.includes(m));
    const n = rest.length;
    for (let i = 0; i < n; i++) this.moves[i] = rest[i]!;
    this.scoreMoves(0, n, 0);
    const sorted: number[] = [];
    for (let i = 0; i < n; i++) sorted.push(this.pick(0, i, n));
    return [...prior.filter((m) => moves.includes(m)), ...sorted];
  }

  private snapshot(): Position {
    const board: string[] = new Array(128).fill('');
    const letters = ['k', 'q', 'r', 'b', 'n', 'p', '', 'P', 'N', 'B', 'R', 'Q', 'K'];
    for (let s = 0; s < 128; s++) if (onBoard(s) && this.sq[s]) board[s] = letters[this.sq[s]! + 6]!;
    return {
      board,
      turn: this.side === 1 ? 'w' : 'b',
      castling: this.castle,
      ep: this.ep,
      halfmove: this.half,
      fullmove: 1,
      kings: { w: this.king[0]!, b: this.king[1]! },
    };
  }

  private restore(pos: Position): void {
    this.load(pos);
  }

  /** Empties the transposition table and move-ordering memory (new game). */
  reset(): void {
    this.ttLo.fill(0);
    this.ttHi.fill(0);
    this.ttMove.fill(0);
    this.ttDepth.fill(0);
    this.history.fill(0);
  }
}

function popcount(v: number): number {
  let c = 0;
  let x = v;
  while (x) {
    x &= x - 1;
    c++;
  }
  return c;
}

/* ------------------------------------------------------------------ public API */

let sharedEngine: Engine | null = null;
/** One engine for callers that do not keep their own (its tables are several megabytes). */
function shared(): Engine {
  sharedEngine ??= new Engine();
  return sharedEngine;
}

/** Static evaluation in centipawns from the side to move's point of view. */
export function evaluate(pos: Position, engine = shared()): number {
  engine.load(pos);
  return engine.evaluate();
}

function pieceCount(pos: Position): number {
  let n = 0;
  for (const p of pos.board) if (p) n++;
  return n;
}

/** Picks the computer's move for `pos`. Throws if the position has no legal move. */
export function chooseMove(pos: Position, opts: SearchOptions, engine = shared()): EngineResult {
  const rnd = opts.rnd ?? Math.random;
  const clock = opts.now ?? (() => performance.now());
  const plan = opts.plan;
  engine.load(pos);
  // Gila keeps a little variety in the first moves: near-equal openings are all fine.
  const opening = plan.margin === 0 && plan.slips === null && pos.fullmove <= 3 && pieceCount(pos) >= 30;
  const used = opening ? { ...plan, margin: 15 } : plan;
  const { ranked, depth } = engine.think(used, clock, opts.seen);
  const nodes = engine.nodes;
  const scored = ranked.map((s) => ({ move: engine.uci(s.move), score: s.score }));
  const noisy = scored
    .map((s) => ({ ...s, n: Math.abs(s.score) > MATE_BOUND ? s.score : s.score + wobble(rnd) * used.noise }))
    .sort((a, b) => b.n - a.n)
    .map(({ move, score }) => ({ move, score }));
  const top = noisy[0]!;
  const mate = top.score > MATE_BOUND;
  let pick: ScoredMove;
  if (mate) pick = top;
  else if (used.slips !== null) pick = pickWithSlips(noisy, used.slips, rnd);
  else if (opening) pick = noisy[Math.floor(rnd() * noisy.length)] ?? top;
  else pick = top;
  return { move: pick.move, score: pick.score, depth, nodes, ranked: noisy };
}

/** The coach's look at a position: best move, score and any forced mate. */
export function analyse(pos: Position, opts: Omit<SearchOptions, 'rnd'>, engine = shared()): Analysis {
  const clock = opts.now ?? (() => performance.now());
  engine.load(pos);
  const { ranked, depth } = engine.think({ ...opts.plan, margin: 0 }, clock, opts.seen);
  const top = ranked[0]!;
  const mate = Math.abs(top.score) > MATE_BOUND ? Math.sign(top.score) * (MATE - Math.abs(top.score)) : null;
  return { best: engine.uci(top.move), score: top.score, mate, depth };
}

/* ------------------------------------------------------------------ worker protocol */

export type EngineTask = 'move' | 'analyse';

export interface EngineRequest {
  id: number;
  task: EngineTask;
  /** The position (FEN). */
  fen: string;
  /** Positions already seen in this game (see SearchOptions.seen). */
  seen: string[];
  plan: SearchPlan;
  seed: number;
  /** New game: the worker clears its tables first. */
  fresh?: boolean;
}

export type EngineReply =
  | { id: number; task: 'move'; result: EngineResult }
  | { id: number; task: 'analyse'; result: Analysis }
  | { id: number; task: EngineTask; error: string };

/** Seeded PRNG (mulberry32) for the worker's slips and noise. */
function seeded(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Runs one request (in the worker, or inline when workers are unavailable). Never throws. */
export function runTask(req: EngineRequest, engine: Engine, now?: () => number): EngineReply {
  try {
    if (req.fresh) engine.reset();
    const pos = parseFen(req.fen);
    const base = { plan: req.plan, seen: req.seen, ...(now ? { now } : {}) };
    if (req.task === 'move') {
      return {
        id: req.id,
        task: 'move',
        result: chooseMove(pos, { ...base, rnd: seeded(req.seed) }, engine),
      };
    }
    return { id: req.id, task: 'analyse', result: analyse(pos, base, engine) };
  } catch (e) {
    return { id: req.id, task: req.task, error: e instanceof Error ? e.message : 'engine' };
  }
}

/** Shape check for a worker message (it crosses a thread boundary). */
export function isEngineReply(v: unknown): v is EngineReply {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.id === 'number' && (r.task === 'move' || r.task === 'analyse') && ('result' in r || 'error' in r)
  );
}
