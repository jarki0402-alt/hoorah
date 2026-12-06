/**
 * Lantai Runtuh rules (pure, no rendering): seven rounds on one tile stage, each with its own
 * rule (Kotak acak, Angka, Warna, Simbol, Jangan diam, Gelombang, Campur, Gelap). Wrong tiles
 * crumble into the dark. Surviving a round scores 50 and the fallen come back next round. The last
 * round (Gelap) scores double. DORONG shoves the nearest player in front, then rests 3 seconds
 * (owner's decision 2026-11-22).
 *
 * Difficulty (PRD 6.6), see `LEVEL_RULES`: Santai keeps the classic lineup and numbers, and a fall
 * still keeps points for the time survived. Seru and Gila drop the luck-only opener for a combined
 * call round (Campur: colour and sum at once), shorten every countdown (more so in later rounds),
 * leave fewer safe tiles, ask harder sums, speed the continuous rounds up, and a fall forfeits
 * that round's points. Gila plays four calls per call round.
 */
import type { Fruit, Look } from '@hoorah/protocol';
import { rng, shuffle, type V3 } from '../../shared/kotak/math';
import { KotakSim } from '../../shared/kotak/sim';
import { LEVEL_DEFAULT, type Level } from '../common/level';
import {
  COLOR_IDS,
  COLS,
  type ColorId,
  colOf,
  colorLayout,
  makeSum,
  mixLayout,
  numberLayout,
  ROWS,
  randomFaces,
  rowOf,
  type Sum,
  SYMBOL_IDS,
  type SymbolId,
  spreadTiles,
  startTiles,
  symbolLayout,
  TILE,
  TILE_GAP,
  TILES,
  type TileFace,
  tileCenter,
  tileSolids,
} from './arena';

export const RULES = ['acak', 'angka', 'warna', 'simbol', 'diam', 'gelombang', 'gelap', 'campur'] as const;
export type Rule = (typeof RULES)[number];
type CallRule = 'angka' | 'warna' | 'simbol' | 'campur' | 'gelap';

/** Most rounds in a session (one per rule of the level's lineup). */
export const MAX_ROUNDS = 7;

/** One call round's plan: countdown and safe tiles per call, sum difficulty steps (Angka, Campur). */
export interface CallPlan {
  counts: readonly number[];
  safe: readonly number[];
  /** Gelap: seconds the safe tiles glow first. */
  show?: readonly number[];
  sums?: readonly number[];
}

/** The numbers a difficulty level changes. */
export interface LevelRules {
  lineup: readonly Rule[];
  calls: Readonly<Record<CallRule, CallPlan>>;
  /** Fewest safe tiles a call leaves. */
  minSafe: number;
  /** Gelap leaves at least one safe tile per this many players. */
  darkShare: number;
  /** Countdowns shrink by up to this fraction towards the last round. */
  lateSqueeze: number;
  /** A fall keeps points for the time survived (Santai) or forfeits the round (Seru, Gila). */
  fallKeeps: boolean;
  /** Decoy numbers lean on answer ± 1. */
  nearDecoys: boolean;
  /** Kotak acak: seconds between waves at the start and how much they speed up; tiles per wave; warning. */
  random: { gap: number; gapDrop: number; tiles: number; tilesAdd: number; warn: number };
  /** Jangan diam: standing longer than this cracks the tile; crack warning; random drops per 3 s. */
  still: { limit: number; warn: number; drops: number };
  /** Gelombang: seconds between waves at the start and how much they speed up; warning. */
  wave: { gap: number; gapDrop: number; warn: number };
}

export const LEVEL_RULES: Readonly<Record<Level, LevelRules>> = {
  santai: {
    lineup: ['acak', 'angka', 'warna', 'simbol', 'diam', 'gelombang', 'gelap'],
    calls: {
      angka: { counts: [7, 6, 5], safe: [6, 5, 4], sums: [0, 0, 1] },
      warna: { counts: [5, 4.5, 4], safe: [8, 6, 5] },
      simbol: { counts: [5, 4.5, 4], safe: [8, 6, 5] },
      campur: { counts: [7, 6.5, 6], safe: [5, 4, 4], sums: [0, 1, 1] },
      gelap: { counts: [2.6, 2.3, 2], show: [2.2, 1.8, 1.5], safe: [6, 5, 4] },
    },
    minSafe: 3,
    darkShare: 2,
    lateSqueeze: 0,
    fallKeeps: true,
    nearDecoys: false,
    random: { gap: 2.6, gapDrop: 1.3, tiles: 3, tilesAdd: 5, warn: 1.1 },
    still: { limit: 0.9, warn: 0.65, drops: 2 },
    wave: { gap: 3.8, gapDrop: 1.4, warn: 1.4 },
  },
  seru: {
    lineup: ['warna', 'simbol', 'angka', 'diam', 'gelombang', 'campur', 'gelap'],
    calls: {
      angka: { counts: [6.5, 6, 5.5], safe: [5, 4, 3], sums: [1, 2, 3] },
      warna: { counts: [4, 3.5, 3], safe: [6, 5, 4] },
      simbol: { counts: [4.2, 3.8, 3.2], safe: [6, 5, 4] },
      campur: { counts: [6, 5.5, 5], safe: [4, 3, 3], sums: [2, 3, 4] },
      gelap: { counts: [2.4, 2.1, 1.8], show: [1.8, 1.5, 1.2], safe: [5, 4, 3] },
    },
    minSafe: 3,
    darkShare: 3,
    lateSqueeze: 0.1,
    fallKeeps: false,
    nearDecoys: false,
    random: { gap: 2.3, gapDrop: 1.2, tiles: 4, tilesAdd: 6, warn: 0.95 },
    still: { limit: 0.8, warn: 0.55, drops: 3 },
    wave: { gap: 3.5, gapDrop: 1.4, warn: 1.3 },
  },
  gila: {
    lineup: ['warna', 'simbol', 'angka', 'diam', 'gelombang', 'campur', 'gelap'],
    calls: {
      angka: { counts: [6, 5.5, 5, 4.5], safe: [4, 3, 3, 2], sums: [3, 5, 6, 7] },
      warna: { counts: [3, 2.7, 2.4, 2.1], safe: [5, 4, 3, 3] },
      simbol: { counts: [3.2, 2.9, 2.6, 2.3], safe: [4, 4, 3, 2] },
      campur: { counts: [5.5, 5, 4.5, 4], safe: [3, 3, 2, 2], sums: [3, 4, 5, 6] },
      gelap: { counts: [2.2, 1.9, 1.7, 1.5], show: [1.4, 1.2, 1, 0.9], safe: [4, 3, 3, 2] },
    },
    minSafe: 2,
    darkShare: 3,
    lateSqueeze: 0.12,
    fallKeeps: false,
    nearDecoys: true,
    random: { gap: 2, gapDrop: 1.1, tiles: 5, tilesAdd: 7, warn: 0.8 },
    still: { limit: 0.7, warn: 0.5, drops: 4 },
    wave: { gap: 3.2, gapDrop: 1.3, warn: 1.15 },
  },
};

/**
 * The rules of a session of `n` rounds on `level`: the full lineup, or a shorter one that keeps
 * the dark final (and on Seru and Gila the combined round just before it).
 */
export function lineupFor(level: Level, n: number): Rule[] {
  const full = LEVEL_RULES[level].lineup;
  const k = Math.max(1, Math.min(full.length, Math.floor(n)));
  if (k >= full.length) return [...full];
  if (level !== 'santai' && k >= 3) return [...full.slice(0, k - 2), 'campur', 'gelap'];
  return [...full.slice(0, k - 1), 'gelap'];
}

export interface PlayerInfo {
  id: number;
  name: string;
  fruit: Fruit;
  look: Look;
  color: string;
  cpu: boolean;
}

export type Phase = 'intro' | 'play' | 'end' | 'final' | 'done';

export const TIMING = {
  intro: 4,
  end: 3.4,
  final: 7,
  /** DORONG rest (s). */
  pushCooldown: 3,
  pushReach: 1.9,
  pushSpeed: 8,
  /** A fall within this long after a shove counts for the pusher (s). */
  pushCredit: 2.5,
  /** Moved off a tile this long before it fell: a near miss (s). */
  nearMiss: 0.5,
  /** Fell this close to a safe tile's edge: "Hampir!" (m). */
  almost: 0.9,
  /** Continuous rounds last this long (s). */
  continuous: 34,
} as const;

export const SURVIVE_POINTS = 50;
/** Call rounds: how long the wrong tiles stay down, then the pause before the next call (s). */
const DROP_S = 2.2;
const REST_S = 1.1;

/** One call of a call round: a target to stand on, then the wrong tiles drop. */
export interface Call {
  /** Seconds to get there (after the show for Gelap). */
  count: number;
  /** Gelap: seconds the safe tiles glow first. */
  show: number;
  targets: number[];
  color?: ColorId;
  symbol?: SymbolId;
  sum?: Sum;
}

export type CallStage = 'show' | 'count' | 'drop' | 'rest';

export interface Stats {
  survived: number;
  falls: number;
  pushes: number;
  pushHits: number;
  /** Players who fell within a moment of this player's shove. */
  knockouts: number;
  nearMisses: number;
  /** Metres moved. */
  distance: number;
  /** Survived the final round. */
  finalSurvivor: boolean;
  /** Falls that missed a safe tile by a hair. */
  almosts: number;
  /** Longest run of rounds survived in a row. */
  bestStreak: number;
}

export interface Contestant extends PlayerInfo {
  /** Points per round so far. */
  rounds: number[];
  total: number;
  /** Fell in the current round. */
  out: boolean;
  /** Sim time when the last push happened (cooldown), -Infinity = never. */
  pushedAt: number;
  stats: Stats;
  /** Rounds survived in a row (0 after a fall). */
  streak: number;
  /** The last fall missed a safe tile by this many seconds of running, or null (not close, shoved). */
  almost: number | null;
}

export type RuntuhEvent =
  | { k: 'round'; no: number; rule: Rule }
  | { k: 'play' }
  | { k: 'call'; index: number; call: Call }
  | { k: 'reveal' }
  | { k: 'drop'; tiles: number[] }
  | { k: 'restore' }
  | { k: 'wave'; tiles: number[] }
  | { k: 'crack'; tile: number }
  | { k: 'vanish'; tile: number }
  | { k: 'second'; left: number }
  | { k: 'fall'; id: number; at: V3; by: number | null }
  | { k: 'push'; id: number; target: number | null }
  | { k: 'nearMiss'; id: number; gap: number }
  /** Fell this many seconds of running short of a safe tile. */
  | { k: 'almost'; id: number; late: number }
  /** The last call of a call round (Seru and Gila announce it). */
  | { k: 'lastCall' }
  | { k: 'roundEnd'; no: number; points: Map<number, number> }
  | { k: 'final' }
  | { k: 'done' };

export interface Pilot {
  think(m: RuntuhMatch, id: number, dt: number): { x: number; z: number; push: boolean };
}

const newStats = (): Stats => ({
  survived: 0,
  falls: 0,
  pushes: 0,
  pushHits: 0,
  knockouts: 0,
  nearMisses: 0,
  distance: 0,
  finalSurvivor: false,
  almosts: 0,
  bestStreak: 0,
});

export interface MatchOptions {
  players: PlayerInfo[];
  rounds?: number;
  seed: number;
  /** Difficulty picked on the main screen (default Seru). */
  level?: Level;
}

export class RuntuhMatch {
  readonly players: Contestant[];
  readonly rules: Rule[];
  readonly level: Level;
  readonly tuning: LevelRules;
  readonly sim: KotakSim;
  readonly rnd: () => number;
  round = 0;
  phase: Phase = 'intro';
  phaseT = 0;
  /** Faces of every tile; `faceVersion` changes whenever they do (renderer). */
  faces: TileFace[];
  faceVersion = 0;
  /** Call rounds: the current call and its stage. */
  calls: Call[] = [];
  callIndex = -1;
  callStage: CallStage = 'rest';
  callT = 0;
  /** Gelap: lights are down. */
  dark = false;
  /** Tiles glowing as safe right now (Gelap show, and every call's targets while counting). */
  glow = new Set<number>();
  /** Round length (continuous rounds) or the sum of the calls (s). */
  roundLength = 0;
  /** Interpolation factor of the last simulation advance (renderer). */
  alpha = 0;
  private readonly pilots = new Map<number, Pilot>();
  private events: RuntuhEvent[] = [];
  private nextWave = 0;
  private lastSecond = -1;
  private readonly onTile = new Map<
    number,
    { tile: number; since: number; last: number; leftAt: number; x: number; z: number }
  >();
  private readonly shovedBy = new Map<number, { by: number; t: number }>();
  private readonly fellAt = new Map<number, number>();

  constructor(opts: MatchOptions) {
    this.rnd = rng(opts.seed);
    this.level = opts.level ?? LEVEL_DEFAULT;
    this.tuning = LEVEL_RULES[this.level];
    this.rules = lineupFor(this.level, opts.rounds ?? MAX_ROUNDS);
    this.players = opts.players.map((p) => this.makeContestant(p));
    this.sim = new KotakSim({ speed: 5.4, killY: -3, crowd: 1, stun: 0.55 });
    for (const def of tileSolids()) this.sim.addSolid(def);
    this.faces = randomFaces(this.rnd);
    const spots = startTiles(this.players.length);
    this.players.forEach((p, i) => {
      const c = tileCenter(spots[i] ?? i);
      this.sim.addBody({ id: p.id, pos: { x: c.x, y: 0, z: c.z } });
    });
    this.startRound(0);
  }

  private makeContestant(p: PlayerInfo): Contestant {
    return {
      ...p,
      rounds: [],
      total: 0,
      out: false,
      pushedAt: -Infinity,
      stats: newStats(),
      streak: 0,
      almost: null,
    };
  }

  get rule(): Rule {
    return this.rules[this.round]!;
  }

  get isFinal(): boolean {
    return this.round === this.rules.length - 1;
  }

  get multiplier(): number {
    return this.isFinal ? 2 : 1;
  }

  player(id: number): Contestant | undefined {
    return this.players.find((p) => p.id === id);
  }

  setPilot(id: number, pilot: Pilot | null): void {
    if (pilot) this.pilots.set(id, pilot);
    else {
      this.pilots.delete(id);
      this.sim.setMove(id, 0, 0);
    }
  }

  drainEvents(): RuntuhEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  /* ------------------------------------------------------------------ lineup */

  addPlayer(info: PlayerInfo): void {
    if (this.player(info.id)) return;
    const p = this.makeContestant(info);
    p.rounds = this.players[0]?.rounds.map(() => 0) ?? [];
    // Joins at the next round, watching until then.
    p.out = this.phase !== 'intro';
    this.players.push(p);
    const c = tileCenter(startTiles(8)[(this.players.length - 1) % 8] ?? 0);
    const b = this.sim.addBody({ id: p.id, pos: { x: c.x, y: 0, z: c.z } });
    if (p.out) b.active = false;
    else this.sim.place(p.id, { x: c.x, y: 0, z: c.z }, 0, 99);
  }

  removePlayer(id: number): void {
    const i = this.players.findIndex((p) => p.id === id);
    if (i < 0) return;
    this.players.splice(i, 1);
    this.pilots.delete(id);
    this.sim.removeBody(id);
  }

  restyle(id: number, look: Partial<Pick<PlayerInfo, 'name' | 'fruit' | 'look' | 'color'>>): void {
    const p = this.player(id);
    if (p) Object.assign(p, look);
  }

  /* ------------------------------------------------------------------ input */

  steer(id: number, x: number, y: number): void {
    if (this.pilots.has(id)) return;
    this.sim.setMove(id, this.phase === 'play' ? x : 0, this.phase === 'play' ? y : 0);
  }

  /** DORONG: shove the nearest player in front. Returns false while resting or not allowed. */
  push(id: number): boolean {
    const p = this.player(id);
    const b = this.sim.body(id);
    if (!p || !b || p.out || this.phase !== 'play' || !b.active || b.frozenLeft > 0) return false;
    if (this.sim.t - p.pushedAt < TIMING.pushCooldown) return false;
    p.pushedAt = this.sim.t;
    p.stats.pushes++;
    const fx = Math.sin(b.yaw);
    const fz = Math.cos(b.yaw);
    let best: number | null = null;
    let bestScore = Infinity;
    for (const o of this.sim.bodies) {
      if (o.id === id || !o.active || o.fallen) continue;
      const dx = o.pos.x - b.pos.x;
      const dz = o.pos.z - b.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > TIMING.pushReach || Math.abs(o.pos.y - b.pos.y) > 1) continue;
      const facing = d > 0.01 ? (dx * fx + dz * fz) / d : 1;
      // In front (within about 75 degrees), or very close in any direction.
      if (facing < 0.26 && d > 1.1) continue;
      const score = d - facing * 0.6;
      if (score < bestScore) {
        bestScore = score;
        best = o.id;
      }
    }
    if (best !== null) {
      const o = this.sim.body(best)!;
      const dx = o.pos.x - b.pos.x;
      const dz = o.pos.z - b.pos.z;
      const len = Math.hypot(dx, dz);
      this.sim.shove(best, len > 0.01 ? dx : fx, len > 0.01 ? dz : fz, TIMING.pushSpeed, id);
      this.shovedBy.set(best, { by: id, t: this.sim.t });
      p.stats.pushHits++;
    }
    this.events.push({ k: 'push', id, target: best });
    return true;
  }

  /** Seconds until DORONG is ready again (0 = ready). */
  pushRest(id: number): number {
    const p = this.player(id);
    if (!p) return 0;
    return Math.max(0, TIMING.pushCooldown - (this.sim.t - p.pushedAt));
  }

  /* ------------------------------------------------------------------ rounds */

  private startRound(no: number): void {
    this.round = no;
    this.phase = 'intro';
    this.phaseT = 0;
    this.callIndex = -1;
    this.callStage = 'rest';
    this.calls = [];
    this.dark = false;
    this.glow = new Set();
    this.nextWave = 0;
    this.lastSecond = -1;
    this.onTile.clear();
    this.shovedBy.clear();
    this.fellAt.clear();
    for (const s of this.sim.solids) this.sim.restore(s.id);
    this.faces = randomFaces(this.rnd);
    this.faceVersion++;
    const spots = shuffle(startTiles(this.players.length), this.rnd);
    this.players.forEach((p, i) => {
      p.out = false;
      p.almost = null;
      const c = tileCenter(spots[i % spots.length] ?? 0);
      this.sim.place(p.id, { x: c.x, y: 0, z: c.z }, 0, 999);
    });
    this.calls = this.planCalls();
    this.roundLength =
      this.calls.length > 0
        ? this.calls.reduce((s, c) => s + c.show + c.count + DROP_S + REST_S, 0)
        : TIMING.continuous;
    this.sim.drainEvents();
    this.events.push({ k: 'round', no, rule: this.rule });
  }

  /** Countdowns shrink towards the last round on Seru and Gila (three-act curve). */
  get squeeze(): number {
    const late = this.rules.length > 1 ? this.round / (this.rules.length - 1) : 1;
    return 1 - this.tuning.lateSqueeze * late;
  }

  private planCalls(): Call[] {
    const rule = this.rule;
    if (rule !== 'angka' && rule !== 'warna' && rule !== 'simbol' && rule !== 'campur' && rule !== 'gelap')
      return [];
    const plan = this.tuning.calls[rule];
    const n = this.players.length;
    const floor = rule === 'gelap' ? Math.ceil(n / this.tuning.darkShare) : 0;
    const safe = (k: number) => Math.max(this.tuning.minSafe, floor, Math.min(k, TILES - 4));
    const pick = <T>(list: readonly T[]) => list[Math.floor(this.rnd() * list.length)]!;
    return plan.counts.map((count, i) => {
      const call: Call = {
        count: rule === 'gelap' ? count : Math.round(count * this.squeeze * 10) / 10,
        show: plan.show?.[i] ?? 0,
        targets: spreadTiles(safe(plan.safe[i]!), this.rnd),
      };
      if (rule === 'warna' || rule === 'campur') call.color = pick(COLOR_IDS);
      if (rule === 'simbol') call.symbol = pick(SYMBOL_IDS);
      if (rule === 'angka' || rule === 'campur') call.sum = makeSum(plan.sums?.[i] ?? 0, this.rnd);
      return call;
    });
  }

  /** The call being played, if any. */
  get call(): Call | null {
    return this.calls[this.callIndex] ?? null;
  }

  /** Seconds left of the current call's countdown, or of a continuous round. */
  get secondsLeft(): number {
    if (this.phase !== 'play') return 0;
    const c = this.call;
    if (c) {
      if (this.callStage === 'show') return c.show - this.callT + c.count;
      if (this.callStage === 'count') return c.count - this.callT;
      return 0;
    }
    return this.calls.length > 0 ? 0 : Math.max(0, TIMING.continuous - this.phaseT);
  }

  alive(): Contestant[] {
    return this.players.filter((p) => !p.out);
  }

  /** Total order (ties: more rounds survived). */
  standings(): Contestant[] {
    return [...this.players].sort((a, b) => b.total - a.total || b.stats.survived - a.stats.survived);
  }

  /* ------------------------------------------------------------------ tick */

  tick(dt: number): void {
    if (this.phase === 'done') return;
    this.phaseT += dt;
    switch (this.phase) {
      case 'intro':
        this.alpha = this.sim.advance(dt);
        this.sim.drainEvents();
        if (this.phaseT >= TIMING.intro) {
          this.phase = 'play';
          this.phaseT = 0;
          for (const p of this.players) {
            const b = this.sim.body(p.id);
            if (b) b.frozenLeft = 0;
          }
          this.events.push({ k: 'play' });
          if (this.calls.length > 0) this.nextCall();
        }
        break;
      case 'play':
        this.play(dt);
        break;
      case 'end':
        this.alpha = this.sim.advance(dt);
        this.sim.drainEvents();
        if (this.phaseT >= TIMING.end) {
          if (this.round + 1 < this.rules.length) this.startRound(this.round + 1);
          else {
            this.phase = 'final';
            this.phaseT = 0;
            this.events.push({ k: 'final' });
          }
        }
        break;
      case 'final':
        if (this.phaseT >= TIMING.final) {
          this.phase = 'done';
          this.events.push({ k: 'done' });
        }
        break;
    }
  }

  private play(dt: number): void {
    for (const [id, pilot] of this.pilots) {
      const p = this.player(id);
      if (!p || p.out) continue;
      const out = pilot.think(this, id, dt);
      this.sim.setMove(id, out.x, out.z);
      if (out.push) this.push(id);
    }
    const before = new Map(this.sim.bodies.map((b) => [b.id, { x: b.pos.x, z: b.pos.z }]));
    this.alpha = this.sim.advance(dt);
    for (const b of this.sim.bodies) {
      const p = this.player(b.id);
      const was = before.get(b.id);
      if (p && was && !p.out) p.stats.distance += Math.hypot(b.pos.x - was.x, b.pos.z - was.z);
    }
    this.trackTiles();
    switch (this.rule) {
      case 'acak':
        this.ruleRandom();
        break;
      case 'diam':
        this.ruleStill();
        break;
      case 'gelombang':
        this.ruleWave();
        break;
      default:
        this.ruleCalls(dt);
        break;
    }
    this.drainSim();
    const left = this.secondsLeft;
    if (left > 0 && left <= 5 && (this.calls.length === 0 || this.callStage === 'count')) {
      const sec = Math.ceil(left);
      if (sec !== this.lastSecond) {
        this.lastSecond = sec;
        this.events.push({ k: 'second', left: sec });
      }
    }
    const over =
      this.calls.length > 0 ? this.callIndex >= this.calls.length : this.phaseT >= TIMING.continuous;
    if (over || this.alive().length === 0) this.endRound();
  }

  /** Who stands on which tile, for "Jangan diam" and near misses. */
  private trackTiles(): void {
    const t = this.sim.t;
    for (const b of this.sim.bodies) {
      if (!b.active) continue;
      const tile = b.ground >= 0 ? (this.sim.solids[b.ground]?.def.tag ?? -1) : -1;
      const cur = this.onTile.get(b.id);
      if (!cur) {
        this.onTile.set(b.id, { tile, since: t, last: -1, leftAt: -Infinity, x: b.pos.x, z: b.pos.z });
        continue;
      }
      if (b.ground >= 0) {
        // Last spot with ground underfoot ("Hampir!" measures from here).
        cur.x = b.pos.x;
        cur.z = b.pos.z;
      }
      if (tile !== cur.tile && tile >= 0) {
        if (cur.tile >= 0) {
          cur.last = cur.tile;
          cur.leftAt = t;
        }
        cur.tile = tile;
        cur.since = t;
      }
    }
  }

  /* ------------------------------------------------------------------ rules */

  private dropTiles(tiles: number[], warn: number, gone: number): void {
    for (const i of tiles) this.sim.crumble(i, warn, gone);
  }

  private solidTiles(): number[] {
    return this.sim.solids.filter((s) => s.state === 'solid').map((s) => s.id);
  }

  /** Kotak acak: waves of random tiles blink white and fall, faster and more as time goes. */
  private ruleRandom(): void {
    const k = Math.min(1, this.phaseT / TIMING.continuous);
    if (this.phaseT < this.nextWave) return;
    const r = this.tuning.random;
    this.nextWave = this.phaseT + r.gap - r.gapDrop * k;
    const n = Math.round(r.tiles + r.tilesAdd * k);
    const pick = shuffle(this.solidTiles(), this.rnd).slice(0, n);
    this.dropTiles(pick, r.warn - 0.25 * k, 2.6);
    this.events.push({ k: 'wave', tiles: pick });
  }

  /** Jangan diam: a tile you stand on too long cracks; a few random tiles fall too. */
  private ruleStill(): void {
    const t = this.sim.t;
    const still = this.tuning.still;
    for (const [id, s] of this.onTile) {
      if (s.tile < 0 || this.player(id)?.out !== false) continue;
      const solid = this.sim.solids[s.tile];
      if (solid?.state === 'solid' && t - s.since > still.limit) this.sim.crumble(s.tile, still.warn, 3.5);
    }
    if (this.phaseT >= this.nextWave) {
      this.nextWave = this.phaseT + 3;
      if (this.phaseT > 1) this.dropTiles(shuffle(this.solidTiles(), this.rnd).slice(0, still.drops), 0.9, 3);
    }
  }

  /** Gelombang: a side of the stage sweeps down column by column (or row by row), then rises. */
  private ruleWave(): void {
    if (this.phaseT < this.nextWave) return;
    const k = Math.min(1, this.phaseT / TIMING.continuous);
    const w = this.tuning.wave;
    this.nextWave = this.phaseT + w.gap - w.gapDrop * k;
    const side = Math.floor(this.rnd() * 4);
    const horizontal = side < 2;
    const lines = horizontal ? COLS : ROWS;
    const depth = horizontal ? 3 + (k > 0.5 ? 1 : 0) : 2 + (k > 0.6 ? 1 : 0);
    const warn = w.warn - 0.4 * k;
    const tiles: number[] = [];
    for (let i = 0; i < TILES; i++) {
      const line = horizontal ? colOf(i) : rowOf(i);
      const fromEdge = side % 2 === 0 ? line : lines - 1 - line;
      if (fromEdge >= depth) continue;
      tiles.push(i);
      // The wave rolls in from the edge: inner lines fall a little later.
      this.sim.crumble(i, warn + fromEdge * 0.16, 1.5);
    }
    this.events.push({ k: 'wave', tiles });
  }

  private nextCall(): void {
    this.callIndex++;
    this.callT = 0;
    const c = this.call;
    if (!c) {
      this.glow = new Set();
      return;
    }
    // Lay the stage out so exactly the targets answer the call.
    if (c.color && c.sum) this.faces = mixLayout(this.faces, c.color, c.sum.answer, c.targets, this.rnd);
    else if (c.color) this.faces = colorLayout(this.faces, c.color, c.targets, this.rnd);
    else if (c.symbol) this.faces = symbolLayout(this.faces, c.symbol, c.targets, this.rnd);
    else if (c.sum)
      this.faces = numberLayout(this.faces, c.sum.answer, c.targets, this.rnd, this.tuning.nearDecoys);
    this.faceVersion++;
    if (this.rule === 'gelap') {
      this.dark = true;
      this.callStage = 'show';
      this.glow = new Set(c.targets);
    } else {
      this.callStage = 'count';
      this.glow = new Set();
    }
    this.lastSecond = -1;
    this.events.push({ k: 'call', index: this.callIndex, call: c });
    if (this.level !== 'santai' && this.calls.length > 1 && this.callIndex === this.calls.length - 1)
      this.events.push({ k: 'lastCall' });
  }

  private ruleCalls(dt: number): void {
    const c = this.call;
    if (!c) return;
    this.callT += dt;
    switch (this.callStage) {
      case 'show':
        if (this.callT >= c.show) {
          this.callStage = 'count';
          this.callT = 0;
          this.glow = new Set();
        }
        break;
      case 'count':
        if (this.callT >= c.count) {
          this.callStage = 'drop';
          this.callT = 0;
          const keep = new Set(c.targets);
          const drop = Array.from({ length: TILES }, (_, i) => i).filter((i) => !keep.has(i));
          this.dropTiles(drop, 0.45, Infinity);
          this.glow = keep;
          if (this.rule === 'gelap') this.events.push({ k: 'reveal' });
          this.events.push({ k: 'drop', tiles: drop });
        }
        break;
      case 'drop':
        if (this.callT >= DROP_S) {
          this.callStage = 'rest';
          this.callT = 0;
          for (const s of this.sim.solids) this.sim.restore(s.id);
          this.glow = new Set();
          this.events.push({ k: 'restore' });
        }
        break;
      case 'rest':
        if (this.callT >= REST_S) this.nextCall();
        break;
    }
  }

  /* ------------------------------------------------------------------ physics events */

  private drainSim(): void {
    const t = this.sim.t;
    for (const e of this.sim.drainEvents()) {
      if (e.k === 'crack') this.events.push({ k: 'crack', tile: e.solid });
      else if (e.k === 'vanish') {
        this.events.push({ k: 'vanish', tile: e.solid });
        // Near miss: someone stepped off this tile a moment ago.
        for (const [id, s] of this.onTile) {
          const p = this.player(id);
          if (!p || p.out || s.last !== e.solid || s.tile === e.solid) continue;
          const gap = t - s.leftAt;
          if (gap >= 0 && gap < TIMING.nearMiss) {
            p.stats.nearMisses++;
            s.last = -1;
            this.events.push({ k: 'nearMiss', id, gap });
          }
        }
      } else if (e.k === 'fall') this.fall(e.id);
    }
  }

  private fall(id: number): void {
    const p = this.player(id);
    const b = this.sim.body(id);
    if (!p || !b || p.out || this.phase !== 'play') return;
    p.out = true;
    p.stats.falls++;
    b.active = false;
    this.fellAt.set(id, this.phaseT);
    const shove = this.shovedBy.get(id);
    const by = shove && this.sim.t - shove.t < TIMING.pushCredit ? shove.by : null;
    if (by !== null) {
      const pusher = this.player(by);
      if (pusher) pusher.stats.knockouts++;
    }
    this.events.push({ k: 'fall', id, at: { ...b.pos }, by });
    // "Hampir!": not shoved, and the last spot with ground underfoot was a hair from a safe tile.
    const spot = this.onTile.get(id);
    const gap = by === null && spot ? this.gapToSafe(spot.x, spot.z) : Infinity;
    if (gap > 0 && gap <= TIMING.almost) {
      const late = gap / this.sim.tuning.speed;
      p.almost = late;
      p.stats.almosts++;
      this.events.push({ k: 'almost', id, late });
    }
  }

  /** Metres from (x, z) to the nearest tile that is safe right now (0 = on one, Infinity = none). */
  gapToSafe(x: number, z: number): number {
    const c = this.call;
    const inCall = c && this.callStage === 'drop';
    const safe = inCall ? c.targets : this.solidTiles();
    const half = TILE / 2 - TILE_GAP / 2;
    let best = Infinity;
    for (const i of safe) {
      if (this.sim.solids[i]?.state === 'gone') continue;
      const t = tileCenter(i);
      const dx = Math.max(0, Math.abs(x - t.x) - half);
      const dz = Math.max(0, Math.abs(z - t.z) - half);
      best = Math.min(best, Math.hypot(dx, dz));
    }
    return best;
  }

  /** Points a player has so far this round (standing: survival points; fallen: Santai keeps some). */
  roundPoints(p: Contestant): number {
    const m = this.multiplier;
    if (!p.out) return SURVIVE_POINTS * m;
    const at = this.fellAt.get(p.id);
    if (at === undefined || !this.tuning.fallKeeps) return 0;
    const k = Math.max(0, Math.min(1, at / Math.max(1, this.roundLength)));
    return (10 + Math.round((30 * k) / 5) * 5) * m;
  }

  private endRound(): void {
    const points = new Map<number, number>();
    for (const p of this.players) {
      const late = p.out && !this.fellAt.has(p.id);
      const pts = late ? 0 : this.roundPoints(p);
      p.rounds.push(pts);
      p.total += pts;
      points.set(p.id, pts);
      if (!p.out) {
        p.stats.survived++;
        p.streak++;
        p.stats.bestStreak = Math.max(p.stats.bestStreak, p.streak);
        if (this.isFinal) p.stats.finalSurvivor = true;
      } else if (!late) p.streak = 0;
    }
    for (const p of this.players) this.sim.setMove(p.id, 0, 0);
    this.dark = false;
    this.glow = new Set();
    this.phase = 'end';
    this.phaseT = 0;
    this.events.push({ k: 'roundEnd', no: this.round, points });
  }

  /* ------------------------------------------------------------------ helpers for brains and views */

  /** Tiles a careful player would stand on right now. */
  safeTiles(): number[] {
    const c = this.call;
    if (c && (this.callStage === 'count' || this.callStage === 'show' || this.callStage === 'drop'))
      return c.targets;
    return this.sim.solids.filter((s) => s.state === 'solid').map((s) => s.id);
  }

  /** The tile a player stands on (-1 in the air). */
  tileOf(id: number): number {
    return this.onTile.get(id)?.tile ?? -1;
  }

  /** How long a player has stood on their tile (s). */
  stillFor(id: number): number {
    const s = this.onTile.get(id);
    return s ? this.sim.t - s.since : 0;
  }
}
