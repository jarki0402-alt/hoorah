/**
 * Ludo rules as a pure, deterministic state machine. Time comes in from the caller (game clock,
 * frozen while paused) and dice come from a seeded generator, so tests can replay any game.
 *
 * House rules (common in Indonesia):
 * - a 6 brings a pawn out of its base onto its start square;
 * - a 6 gives another roll, but the third 6 in a row forfeits the turn;
 * - landing on an opponent sends it back to its base, except on safe squares (start + star);
 * - the exact number is needed to reach home;
 * - the first colour with every pawn home wins.
 *
 * Every player gets their own colour. 2 to 4 players use the classic cross board; 5 to 8 players
 * a regular polygon with one side per colour (owner 2026-11-22: no teams).
 *
 * Levels (PRD 6.6): Santai plays the house rules above. Seru throws two dice and the roller picks
 * which one to use (and which pawn), doubles ("kembar") replace the 6 as the extra roll, a capture
 * earns another roll and kotak kekuatan sit on the loop (lompat: 3 squares further; perisai: the
 * pawn can't be captured until its owner's next turn). Gila is Seru with both dice used, one after
 * the other, on the same pawn or split between pawns.
 */
import type { Level } from '../common/level';

/** Squares in each colour's home column. */
export const HOME_COL = 5;
/** Progress of a pawn still in its base. */
export const BASE = -1;
/** Most colours on one board. */
export const MAX_SEATS = 8;

/**
 * The loop around a board. A pawn starts on its start square (progress 0), walks the loop to the
 * square before its start's neighbour (`lastTrack`), turns into its home column and ends at
 * `home`. The same formulas hold for every board, so only the loop itself differs.
 */
export interface BoardSpec {
  /** 4 = the classic cross, 5..8 = a regular polygon with one side per colour. */
  sides: number;
  /** Loop squares per side. */
  perSide: number;
  /** Squares on the shared loop. */
  trackLen: number;
  /** Last progress on the loop (the square before the home column). */
  lastTrack: number;
  /** Progress of a pawn that reached home (the centre). */
  home: number;
  /** Loop index of each colour's start square, by ColorId (clockwise). */
  start: readonly number[];
  /** Loop index of each colour's star square. */
  star: readonly number[];
  /** Start squares and star squares. */
  safe: ReadonlySet<number>;
}

/** Loop squares per side of the polygon boards: fewer as sides grow, so a lap stays near 52. */
const PER_SIDE: Readonly<Record<number, number>> = { 5: 11, 6: 9, 7: 7, 8: 7 };

function makeSpec(sides: number, perSide: number, start: number[], star: number[]): BoardSpec {
  const trackLen = sides * perSide;
  return {
    sides,
    perSide,
    trackLen,
    lastTrack: trackLen - 2,
    home: trackLen - 2 + HOME_COL + 1,
    start,
    star,
    safe: new Set([...start, ...star]),
  };
}

const CLASSIC = makeSpec(4, 13, [0, 13, 26, 39], [8, 21, 34, 47]);
const specs = new Map<number, BoardSpec>([[4, CLASSIC]]);

/** The board for a number of colours: classic up to 4, a polygon with one side each for 5..8. */
export function boardFor(colors: number): BoardSpec {
  const sides = colors <= 4 ? 4 : Math.min(MAX_SEATS, colors);
  let spec = specs.get(sides);
  if (!spec) {
    const L = PER_SIDE[sides]!;
    const mid = (L - 1) / 2;
    const lap = sides * L;
    const start = Array.from({ length: sides }, (_, c) => (c * L + mid + 2) % lap);
    const star = start.map((s) => (s + Math.round((8 * L) / 13)) % lap);
    spec = makeSpec(sides, L, start, star);
    specs.set(sides, spec);
  }
  return spec;
}

export const INTRO_MS = 2800;
export const ROLL_MS = 12_000;
export const PICK_MS = 12_000;
/**
 * Turn deadline for a colour with nobody connected. The main screen's computer brain plays such a
 * seat after a 1.5–3 s pause; this is only the fallback if it doesn't.
 */
export const AWAY_MS = 3400;
/** The dice tumble before the number is final. */
export const DICE_MS = 900;
export const HOP_MS = 210;
/** Extra time after a capture so the sent-home pawn can fly back. */
export const CAPTURE_MS = 750;
/** Pause after a move or a pass before the next turn. */
export const SETTLE_MS = 350;
export const PASS_MS = 1300;
export const FINALE_MS = 4200;
/** Extra squares a pawn hops after landing on a lompat square. */
export const JUMP_STEPS = 3;
/** Most moves one pick offers (the phone shows one button each). */
export const PICK_MAX = 6;

export type PowerKind = 'jump' | 'shield';

/** What a level changes in the rules. */
export interface LudoRules {
  /** Dice per roll: 1 (classic) or 2 (the roller picks which to use). */
  dice: 1 | 2;
  /** Two dice: use both, one after the other (Gila), instead of one of them (Seru). */
  both: boolean;
  /** Capturing an opponent earns another roll. */
  captureBonus: boolean;
  /** Kotak kekuatan (lompat, perisai) on the loop. */
  powers: boolean;
}

export function rulesFor(level: Level): LudoRules {
  if (level === 'santai') return { dice: 1, both: false, captureBonus: false, powers: false };
  return { dice: 2, both: level === 'gila', captureBonus: true, powers: true };
}

const NO_POWERS: ReadonlyMap<number, PowerKind> = new Map();
const powerCache = new Map<number, ReadonlyMap<number, PowerKind>>();

/**
 * Kotak kekuatan by loop index: on every side one lompat square a third of the way in and one
 * perisai square near the end, never on a start or star square.
 */
export function powerSquares(board: BoardSpec): ReadonlyMap<number, PowerKind> {
  let map = powerCache.get(board.sides);
  if (!map) {
    const m = new Map<number, PowerKind>();
    const L = board.perSide;
    for (const s of board.start) {
      m.set((s + Math.round((4 * L) / 13)) % board.trackLen, 'jump');
      m.set((s + Math.round((11 * L) / 13)) % board.trackLen, 'shield');
    }
    map = m;
    powerCache.set(board.sides, map);
  }
  return map;
}

export type ColorId = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type Phase = 'intro' | 'roll' | 'rolling' | 'pick' | 'moving' | 'pass' | 'finale' | 'ended';

export interface RosterEntry {
  id: number;
  connected: boolean;
}

/** One colour on the board and the player who rolls for it. */
export interface Seat {
  index: number;
  color: ColorId;
  player: number;
  /** Progress per pawn: BASE, 0..lastTrack on the loop, then the home column, `home` at the end. */
  pawns: number[];
  /** Pawns of this colour sent home by opponents. */
  lost: number;
  /** Per pawn: standing on a perisai until this colour's next turn (can't be captured). */
  shields: boolean[];
}

export interface PlayerStats {
  id: number;
  seat: number;
  rolls: number;
  sixes: number;
  captures: number;
  /** Pawns brought home by this player. */
  home: number;
  /** Steps walked by pawns this player moved. */
  steps: number;
}

export interface Capture {
  seat: number;
  pawn: number;
  /** Progress of the captured pawn before it went back to base. */
  from: number;
}

export interface MoveOption {
  pawn: number;
  /** The die value this move uses. */
  die: number;
  from: number;
  /** Where the pawn ends, after a lompat square's extra hops. */
  to: number;
  captures: Capture[];
  /** Opponent pawns on the landing square saved by their perisai. */
  blocked: Capture[];
  exit: boolean;
  home: boolean;
  /** Lands on a safe square. */
  safe: boolean;
  /** Took a lompat square on the way (JUMP_STEPS extra squares). */
  jump: boolean;
  /** Ends on a perisai square. */
  shield: boolean;
}

export interface MoveInfo extends MoveOption {
  seat: number;
  player: number;
  /** Progress after each hop (a pawn leaving the base makes one hop to its start square). */
  path: number[];
  auto: boolean;
}

export type PassReason = 'none' | 'triple';
/** Why the same colour rolls again. */
export type BonusWhy = 'six' | 'double' | 'capture';

export type LudoEvent =
  | { type: 'intro' }
  | { type: 'turn'; seat: number; player: number; bonus: boolean; why: BonusWhy | null }
  | { type: 'roll'; seat: number; player: number; value: number; values: number[]; auto: boolean }
  | { type: 'pick'; seat: number; player: number; options: MoveOption[] }
  | { type: 'move'; move: MoveInfo }
  | { type: 'pass'; seat: number; player: number; reason: PassReason }
  | { type: 'finish'; seat: number }
  | { type: 'end' };

export interface LudoOptions {
  /** Pawns per colour: 2 (Kilat) or 4 (Normal). */
  pawns: number;
  roster: RosterEntry[];
  now: number;
  seed?: number;
  /** Override the dice (tests). Must return 1..6. */
  dice?: () => number;
  /** Difficulty level; Santai (the classic rules) when left out. */
  level?: Level;
}

/** Small deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Loop index of a pawn, or null when it is in its base, home column or home. */
export function absOf(board: BoardSpec, color: ColorId, progress: number): number | null {
  if (progress < 0 || progress > board.lastTrack) return null;
  return (board.start[color]! + progress) % board.trackLen;
}

/** Everything a move depends on besides the mover: the board, its kotak kekuatan, every seat. */
export interface BoardCtx {
  board: BoardSpec;
  powers: ReadonlyMap<number, PowerKind>;
  seats: readonly Seat[];
}

/** One legal move for a pawn with a die value, or null. Pure (the computer looks ahead with it). */
export function moveOption(ctx: BoardCtx, t: Seat, pawn: number, value: number): MoveOption | null {
  const B = ctx.board;
  const from = t.pawns[pawn];
  if (from === undefined || from === B.home) return null;
  let to: number;
  if (from === BASE) {
    if (value !== 6) return null;
    to = 0;
  } else {
    to = from + value;
    if (to > B.home) return null;
  }
  let abs = absOf(B, t.color, to);
  let jump = false;
  if (abs !== null && ctx.powers.get(abs) === 'jump' && to + JUMP_STEPS <= B.home) {
    to += JUMP_STEPS;
    jump = true;
    abs = absOf(B, t.color, to);
  }
  const safe = abs !== null && B.safe.has(abs);
  const captures: Capture[] = [];
  const blocked: Capture[] = [];
  if (abs !== null && !safe) {
    for (const o of ctx.seats) {
      if (o === t) continue;
      o.pawns.forEach((p, i) => {
        if (absOf(B, o.color, p) !== abs) return;
        (o.shields[i] ? blocked : captures).push({ seat: o.index, pawn: i, from: p });
      });
    }
  }
  return {
    pawn,
    die: value,
    from,
    to,
    captures,
    blocked,
    exit: from === BASE,
    home: to === B.home,
    safe,
    jump,
    shield: abs !== null && ctx.powers.get(abs) === 'shield',
  };
}

/** Legal moves with one die value, one per distinct starting square (pawns sharing a square move alike). */
export function movesFor(ctx: BoardCtx, t: Seat, value: number): MoveOption[] {
  const seen = new Set<number>();
  const out: MoveOption[] = [];
  t.pawns.forEach((from, i) => {
    if (seen.has(from)) return;
    const opt = moveOption(ctx, t, i, value);
    if (!opt) return;
    seen.add(from);
    out.push(opt);
  });
  return out;
}

/** Legal moves with any of the dice left (each distinct value once), at most PICK_MAX of them. */
export function movesForDice(ctx: BoardCtx, t: Seat, dice: readonly number[]): MoveOption[] {
  const out: MoveOption[] = [];
  for (const d of new Set(dice)) out.push(...movesFor(ctx, t, d));
  if (out.length <= PICK_MAX) return out;
  // Too many buttons for a phone: drop the weakest, keep the rest in their board order.
  const keep = new Set([...out].sort((a, b) => optionScore(b) - optionScore(a)).slice(0, PICK_MAX));
  return out.filter((o) => keep.has(o));
}

/** Pick-option id on the phone: the pawn number, plus the die when two dice are in play ("2·5"). */
export function pickId(o: MoveOption, twoDice: boolean): string {
  return twoDice ? `${o.pawn + 1}·${o.die}` : String(o.pawn + 1);
}

/** A phone answer back to pawn number (1-based) and die; null when malformed. */
export function parsePickId(raw: unknown): { pawn: number; die: number | undefined } | null {
  const text = typeof raw === 'number' ? String(raw) : raw;
  if (typeof text !== 'string') return null;
  const m = /^(\d{1,2})(?:·([1-6]))?$/.exec(text);
  if (!m) return null;
  return { pawn: Number(m[1]), die: m[2] === undefined ? undefined : Number(m[2]) };
}

/** Colours for n players: on the classic board two players sit opposite each other. */
export function colorsFor(n: number): ColorId[] {
  if (n <= 1) return [0];
  if (n === 2) return [0, 2];
  if (n === 3) return [0, 1, 2];
  return Array.from({ length: Math.min(MAX_SEATS, n) }, (_, i) => i as ColorId);
}

export function clampPawns(v: unknown): number {
  const n = Number(v);
  return n >= 4 ? 4 : 2;
}

export class LudoLogic {
  readonly pawnCount: number;
  readonly board: BoardSpec;
  readonly level: Level;
  readonly rules: LudoRules;
  /** Kotak kekuatan in play (none on Santai). */
  readonly powers: ReadonlyMap<number, PowerKind>;
  readonly seats: Seat[];
  readonly stats = new Map<number, PlayerStats>();
  phase: Phase = 'intro';
  /** Seat whose turn it is. */
  current = 0;
  /** Player rolling for the current seat. */
  roller = -1;
  /** This roll's dice (one on Santai, two otherwise); empty before the throw. */
  rolled: number[] = [];
  /** Indexes into `rolled` already used by a move. */
  used: number[] = [];
  /** Lucky rolls in a row this turn (a 6 on Santai, doubles otherwise). */
  sixes = 0;
  /** This roll earns another one: a 6 on Santai, doubles with two dice. */
  lucky = false;
  /** Distinct legal moves while picking. */
  options: MoveOption[] = [];
  /** Game time when the current phase times out. */
  deadline = 0;
  /** Game time the current timed phase started. */
  since = 0;
  winner: number | null = null;
  lastPass: PassReason | null = null;
  lastMove: MoveInfo | null = null;
  /** The same player rolls again (a 6, doubles or a capture). */
  bonus = false;
  /** Why the current turn is a bonus roll. */
  bonusWhy: BonusWhy | null = null;
  /** A move was made with this roll. */
  private moved = false;
  /** This roll captured an opponent. */
  private captured = false;

  private readonly connected = new Map<number, boolean>();
  private readonly roll6: () => number;
  private events: LudoEvent[] = [];

  constructor(opts: LudoOptions) {
    this.pawnCount = clampPawns(opts.pawns);
    this.level = opts.level ?? 'santai';
    this.rules = rulesFor(this.level);
    for (const r of opts.roster) this.connected.set(r.id, r.connected);
    const live = opts.roster.filter((r) => r.connected).map((r) => r.id);
    const ids = (live.length ? live : opts.roster.map((r) => r.id)).slice(0, MAX_SEATS);
    const colors = colorsFor(ids.length);
    this.board = boardFor(colors.length);
    this.powers = this.rules.powers ? powerSquares(this.board) : NO_POWERS;
    this.seats = ids.map((player, index) => ({
      index,
      color: colors[index]!,
      player,
      pawns: Array.from({ length: this.pawnCount }, () => BASE),
      lost: 0,
      shields: Array.from({ length: this.pawnCount }, () => false),
    }));
    for (const t of this.seats)
      this.stats.set(t.player, {
        id: t.player,
        seat: t.index,
        rolls: 0,
        sixes: 0,
        captures: 0,
        home: 0,
        steps: 0,
      });
    if (opts.dice) {
      this.roll6 = opts.dice;
    } else {
      const r = rng(opts.seed ?? 1);
      this.roll6 = () => 1 + Math.floor(r() * 6);
    }
    this.since = opts.now;
    this.deadline = opts.now + INTRO_MS;
    this.emit({ type: 'intro' });
  }

  /** Every player with a seat, in join order. */
  get participants(): number[] {
    return this.seats.map((t) => t.player);
  }

  get seat(): Seat {
    return this.seats[this.current]!;
  }

  /** The first die of the roll (the only one on Santai), null before the throw. */
  get dice(): number | null {
    return this.rolled[0] ?? null;
  }

  /** Dice of this roll still to use (Seru drops the other die after one move). */
  get left(): number[] {
    if (this.moved && !this.rules.both) return [];
    return this.rolled.filter((_, i) => !this.used.includes(i));
  }

  get ctx(): BoardCtx {
    return { board: this.board, powers: this.powers, seats: this.seats };
  }

  seatOf(playerId: number): Seat | null {
    return this.seats.find((t) => t.player === playerId) ?? null;
  }

  isConnected(id: number): boolean {
    return this.connected.get(id) ?? false;
  }

  homeCount(seat: Seat): number {
    return seat.pawns.filter((p) => p === this.board.home).length;
  }

  drain(): LudoEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  /* ---------------------------------------------------------------- input */

  setRoster(roster: readonly RosterEntry[], now: number): void {
    for (const r of roster) this.connected.set(r.id, r.connected);
    if (this.phase !== 'roll' && this.phase !== 'pick') return;
    if (!this.isConnected(this.roller)) {
      // Nobody rolls for this colour any more: it plays itself.
      this.deadline = Math.min(this.deadline, now + AWAY_MS);
    } else if (this.deadline - now < 5000) {
      // The roller is back: give them time to act again.
      this.deadline = now + 5000;
    }
  }

  /** The current roller throws the dice. */
  roll(from: number, now: number): boolean {
    if (this.phase !== 'roll' || from !== this.roller) return false;
    this.doRoll(now, false);
    return true;
  }

  /**
   * The current roller picks a pawn (1-based number as shown on the board and the phone) and,
   * with two dice, the die to move it with. Without a die the best offered move of that pawn plays.
   */
  pick(from: number, pawn: number, now: number, die?: number): boolean {
    if (this.phase !== 'pick' || from !== this.roller) return false;
    const idx = pawn - 1;
    const t = this.seat;
    if (!Number.isInteger(idx) || idx < 0 || idx >= t.pawns.length) return false;
    const offered = this.options.filter(
      (o) => o.from === t.pawns[idx] && (die === undefined || o.die === die),
    );
    if (!offered.length) return false;
    const opt = this.optionFor(t, idx, bestOption(offered).die);
    if (!opt) return false;
    this.doMove(opt, now, false);
    return true;
  }

  /* ---------------------------------------------------------------- clock */

  tick(now: number): void {
    // A phase can end inside one tick; keep going until it is in a state waiting for the future.
    for (let guard = 0; guard < 16; guard++) {
      if (!this.step(now)) return;
    }
  }

  private step(now: number): boolean {
    if (now < this.deadline) return false;
    switch (this.phase) {
      case 'intro':
        this.startTurn(0, false, this.deadline);
        return true;
      case 'roll':
        this.doRoll(this.deadline, true);
        return true;
      case 'rolling':
        this.resolveRoll(this.deadline);
        return true;
      case 'pick':
        this.doMove(bestOption(this.options), this.deadline, true);
        return true;
      case 'moving':
        this.afterMove(this.deadline);
        return true;
      case 'pass':
        this.endRoll(this.deadline, this.lastPass === 'none' && this.lucky);
        return true;
      case 'finale':
        this.phase = 'ended';
        this.deadline = Number.POSITIVE_INFINITY;
        this.emit({ type: 'end' });
        return false;
      case 'ended':
        return false;
    }
  }

  /* ---------------------------------------------------------------- turn flow */

  private emit(e: LudoEvent): void {
    this.events.push(e);
  }

  private set(phase: Phase, at: number, ms: number): void {
    this.phase = phase;
    this.since = at;
    this.deadline = at + ms;
  }

  private startTurn(seatIndex: number, bonus: boolean, at: number, why: BonusWhy | null = null): void {
    const t = this.seats[seatIndex]!;
    this.current = seatIndex;
    this.bonus = bonus;
    this.bonusWhy = bonus ? why : null;
    if (!bonus) {
      this.sixes = 0;
      this.roller = t.player;
      // A perisai lasts until its colour's next turn.
      t.shields.fill(false);
    }
    this.rolled = [];
    this.used = [];
    this.lucky = false;
    this.moved = false;
    this.captured = false;
    this.options = [];
    this.lastPass = null;
    this.set('roll', at, this.isConnected(this.roller) ? ROLL_MS : AWAY_MS);
    this.emit({ type: 'turn', seat: t.index, player: this.roller, bonus, why: this.bonusWhy });
  }

  /** This roll is done: the same colour again after a lucky roll or a capture, else the next one. */
  private endRoll(at: number, lucky: boolean): void {
    const capture = this.rules.captureBonus && this.captured;
    if (lucky || capture) {
      const why: BonusWhy = capture ? 'capture' : this.rules.dice === 2 ? 'double' : 'six';
      this.startTurn(this.current, true, at, why);
    } else this.startTurn((this.current + 1) % this.seats.length, false, at);
  }

  private doRoll(at: number, auto: boolean): void {
    const die = () => Math.max(1, Math.min(6, Math.floor(this.roll6())));
    this.rolled = Array.from({ length: this.rules.dice }, die);
    this.used = [];
    const s = this.stats.get(this.roller);
    if (s) {
      s.rolls++;
      s.sixes += this.rolled.filter((v) => v === 6).length;
    }
    this.set('rolling', at, DICE_MS);
    this.emit({
      type: 'roll',
      seat: this.current,
      player: this.roller,
      value: this.rolled[0]!,
      values: [...this.rolled],
      auto,
    });
  }

  private resolveRoll(at: number): void {
    const [a = 1, b] = this.rolled;
    this.lucky = this.rules.dice === 2 ? a === b : a === 6;
    if (this.lucky) this.sixes++;
    if (this.sixes >= 3) {
      this.pass('triple', at);
      return;
    }
    this.offer(at);
  }

  /** Offer the moves the dice left allow: none ends the roll, one plays itself, more wait for a pick. */
  private offer(at: number): void {
    const t = this.seat;
    const opts = movesForDice(this.ctx, t, this.left);
    if (opts.length === 0) {
      if (this.moved) this.endRoll(at, this.lucky);
      else this.pass('none', at);
      return;
    }
    if (opts.length === 1) {
      this.doMove(opts[0]!, at, true);
      return;
    }
    this.options = opts;
    this.set('pick', at, this.isConnected(this.roller) ? PICK_MS : AWAY_MS);
    this.emit({ type: 'pick', seat: t.index, player: this.roller, options: opts });
  }

  private pass(reason: PassReason, at: number): void {
    this.lastPass = reason;
    this.set('pass', at, PASS_MS);
    this.emit({ type: 'pass', seat: this.current, player: this.roller, reason });
  }

  /** One legal move for a pawn, or null. */
  optionFor(t: Seat, pawn: number, value: number): MoveOption | null {
    return moveOption(this.ctx, t, pawn, value);
  }

  /** Legal moves, one per distinct starting square (pawns sharing a square move the same way). */
  legalMoves(t: Seat, value: number): MoveOption[] {
    return movesFor(this.ctx, t, value);
  }

  private doMove(opt: MoveOption, at: number, auto: boolean): void {
    const t = this.seat;
    const path: number[] = [];
    if (opt.exit) path.push(0);
    else for (let p = opt.from + 1; p <= opt.to; p++) path.push(p);
    t.pawns[opt.pawn] = opt.to;
    t.shields[opt.pawn] = opt.shield;
    for (const c of opt.captures) {
      const o = this.seats[c.seat]!;
      o.pawns[c.pawn] = BASE;
      o.shields[c.pawn] = false;
      o.lost++;
    }
    const di = this.rolled.findIndex((v, i) => v === opt.die && !this.used.includes(i));
    if (di >= 0) this.used.push(di);
    // Seru uses one die per roll: once moved, `left` is empty and the other die is dropped.
    this.moved = true;
    if (opt.captures.length) this.captured = true;
    const s = this.stats.get(this.roller);
    if (s) {
      s.captures += opt.captures.length;
      s.steps += opt.exit ? 1 : opt.to - opt.from;
      if (opt.home) s.home++;
    }
    const move: MoveInfo = { ...opt, seat: t.index, player: this.roller, path, auto };
    this.lastMove = move;
    this.options = [];
    const ms = path.length * HOP_MS + (opt.captures.length ? CAPTURE_MS : 0) + SETTLE_MS;
    this.set('moving', at, ms);
    this.emit({ type: 'move', move });
  }

  private afterMove(at: number): void {
    const t = this.seat;
    if (this.homeCount(t) === t.pawns.length) {
      this.winner = t.index;
      this.set('finale', at, FINALE_MS);
      this.emit({ type: 'finish', seat: t.index });
      return;
    }
    if (this.left.length) this.offer(at);
    else this.endRoll(at, this.lucky);
  }
}

/**
 * What an automatic move picks: capture, then reach home, then leave the base, then escape to a
 * safe square, then advance the pawn that is furthest along.
 */
export function bestOption(options: readonly MoveOption[]): MoveOption {
  let best = options[0]!;
  let bestScore = Number.NEGATIVE_INFINITY;
  for (const o of options) {
    const score = optionScore(o);
    if (score > bestScore) {
      best = o;
      bestScore = score;
    }
  }
  return best;
}

/** The automatic move's score (see `bestOption`); bigger dice and kotak kekuatan break ties. */
function optionScore(o: MoveOption): number {
  return (
    o.captures.length * 1000 +
    (o.home ? 500 : 0) +
    (o.exit ? 300 : 0) +
    (o.safe || o.shield ? 100 : 0) +
    (o.jump ? 60 : 0) +
    o.from +
    o.die * 0.5
  );
}

export interface Standing {
  seat: number;
  rank: number;
  home: number;
  /** Sum of all pawn progress (base counts as 0). */
  progress: number;
}

/** Winner first, then pawns home, then distance covered. Ties share a rank. */
export function standings(L: LudoLogic): Standing[] {
  const rows = L.seats.map((t) => ({
    seat: t.index,
    win: L.winner === t.index ? 1 : 0,
    home: L.homeCount(t),
    progress: t.pawns.reduce((s, p) => s + Math.max(0, p), 0),
  }));
  rows.sort((a, b) => b.win - a.win || b.home - a.home || b.progress - a.progress || a.seat - b.seat);
  const out: Standing[] = [];
  rows.forEach((r, i) => {
    const prev = rows[i - 1];
    const same = prev && prev.win === r.win && prev.home === r.home && prev.progress === r.progress;
    const rank = same ? out[i - 1]!.rank : i + 1;
    out.push({ seat: r.seat, rank, home: r.home, progress: r.progress });
  });
  return out;
}
