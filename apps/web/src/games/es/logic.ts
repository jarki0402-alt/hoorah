/**
 * Seluncur Es rules (pure, no DOM/three): a round ice floe on a cold sea. Every shot all skaters
 * aim at once (slingshot on the phone, about 5 seconds), then launch together and slide with
 * friction; circles bump elastically, whoever's centre leaves the ice falls in. After every shot
 * the cracked rim breaks off, so the floe shrinks. The last one standing wins the round; the last
 * round scores double. Whoever fell waits for the next round (cheering from the phone).
 *
 * Every round has its own floe (`Layout`): open ice, rocks to bank off, a hole in the middle,
 * wind that bends every slide on slicker ice, and in the final round a storm (rocks and wind).
 * Later rounds start on a smaller floe. The level (`EsConfig`) sets the aiming time, how fast the
 * floe shrinks, the size of the hole and the wind; on Gila nobody sees the others' aims before the
 * launch and only a locked aim launches (blind commit).
 *
 * Plane coordinates: x right, y down on the main screen's top view (the phone's aim uses the same
 * axes), metres, origin at the centre of the floe. Time in seconds of game time (pause-aware).
 */
import type { Fruit, Look, SlingAim } from '@hoorah/protocol';
import { SLING_MIN_POWER } from '@hoorah/protocol';
import { byLevel, LEVEL_DEFAULT, type Level } from '../common/level';
import { planShot, type ShotPlan } from './brain';

export type Phase = 'intro' | 'aim' | 'slide' | 'settle' | 'end' | 'final' | 'done';

export const TIMING = {
  intro: 3,
  /** Locks that left the phone in time but arrive a little late are still taken. */
  grace: 0.35,
  slideMax: 7,
  /** After the slide: near misses, then the rim cracks off. */
  settle: 1.9,
  /** When the rim breaks during the settle phase. */
  crackAt: 0.7,
  end: 4.5,
  final: 9,
};

export const PHYS = {
  radius: 0.55,
  /** Launch speed at full power (m/s). */
  vmax: 8.7,
  /** Constant ice friction (m/s²): a full-power slide goes vmax² / (2·decel) ≈ 9 m. */
  decel: 4.2,
  restitution: 0.94,
  step: 1 / 120,
  stopSpeed: 0.06,
  /** Bumps slower than this make no "DUK!". */
  hitSpeed: 1.2,
  /** A fall is credited to the last skater who bumped the one falling within this many seconds. */
  creditWindow: 3,
  /** Seconds a falling skater keeps sliding before it splashes. */
  fallTime: 0.55,
  /** Stopping this close to the edge is a near miss. */
  nearGap: 0.5,
  minEdge: 2.4,
  maxShots: 9,
  /** Rocks: bounce factor, and bumps slower than this make no "DUK!". */
  rockBounce: 0.8,
  rockRadius: 0.62,
};

/** What the floe of a round looks like. */
export type ArenaKind = 'open' | 'rocks' | 'hole' | 'wind' | 'storm';

export interface Disc {
  x: number;
  y: number;
  r: number;
}

export interface Layout {
  kind: ArenaKind;
  /** Rocks frozen into the floe: skaters bank off them. */
  rocks: Disc[];
  /** A hole in the ice: a skater whose centre ends in it falls in. */
  hole: Disc | null;
  /** Wind (m/s²) pushing every moving skater; zero when calm. */
  wind: Vec;
  /** Friction factor (1 = normal ice, lower = slicker). */
  slick: number;
}

/** The numbers a level changes (Santai ≈ the original forgiving game). */
export interface EsConfig {
  level: Level;
  /** Aiming time shown on the phones (s). */
  aim: number;
  /** Gila: nobody sees the others' aims before the launch. */
  hideAims: boolean;
  /** An aim still held (not released) when time is up launches too. */
  liveLaunch: boolean;
  /** The floe after each shot: radius × shrink − 0.1. */
  shrink: number;
  /** Start radius factor of the first and of the final round (rounds between slide evenly). */
  startScale: readonly [number, number];
  holeRadius: number;
  rockCount: number;
  /** Wind strength (m/s²) and slicker ice on windy rounds; on Gila the wind turns every shot. */
  wind: number;
  windTurns: boolean;
  slick: number;
  /** The hole joins the open rounds' line-up (Seru and Gila). */
  holes: boolean;
}

export function esConfig(level: Level): EsConfig {
  return byLevel<EsConfig>(level, {
    santai: {
      level,
      aim: 6,
      hideAims: false,
      liveLaunch: true,
      shrink: 0.86,
      startScale: [1, 0.95],
      holeRadius: 0.8,
      rockCount: 3,
      wind: 0.9,
      windTurns: false,
      slick: 0.9,
      holes: false,
    },
    seru: {
      level,
      aim: 4.5,
      hideAims: false,
      liveLaunch: true,
      shrink: 0.81,
      startScale: [1, 0.86],
      holeRadius: 1,
      rockCount: 3,
      wind: 1.5,
      windTurns: false,
      slick: 0.8,
      holes: true,
    },
    gila: {
      level,
      aim: 3.5,
      hideAims: true,
      liveLaunch: false,
      shrink: 0.77,
      startScale: [0.94, 0.8],
      holeRadius: 1.2,
      rockCount: 4,
      wind: 1.9,
      windTurns: true,
      slick: 0.72,
      holes: true,
    },
  });
}

/** Which floe a round gets: open first, then rocks, wind and a hole in turn, a storm to finish. */
export function arenaKind(round: number, rounds: number, cfg: EsConfig): ArenaKind {
  if (round === 0) return 'open';
  if (round === rounds - 1) return cfg.holes ? 'storm' : 'rocks';
  const cycle: readonly ArenaKind[] = cfg.holes ? ['rocks', 'wind', 'hole'] : ['rocks', 'wind', 'open'];
  return cycle[(round - 1) % cycle.length]!;
}

export const CALM: Layout = { kind: 'open', rocks: [], hole: null, wind: { x: 0, y: 0 }, slick: 1 };

/** How far a full-power launch slides on open ice. */
export const REACH = (PHYS.vmax * PHYS.vmax) / (2 * PHYS.decel);

/** Bonus for the last one standing ("Juara Kutub"). */
export const WIN_BONUS = 3;

export interface Vec {
  x: number;
  y: number;
}

export interface PlayerInfo {
  id: number;
  name: string;
  fruit: Fruit;
  look: Look;
  color: string;
  cpu: boolean;
}

export interface SkaterStats {
  knockouts: number;
  wins: number;
  survivedShots: number;
  falls: number;
  hits: number;
  nearMisses: number;
  /** Strongest bump given (m/s of closing speed). */
  biggestHit: number;
  /** Metres slid in total. */
  distance: number;
  /** Shots this skater launched at full power (90%+). */
  bold: number;
  /** Bounces off a rock. */
  banks: number;
  /** Rounds won in a row, and the best run. */
  winStreak: number;
  bestWinStreak: number;
}

/** Why a skater fell in: bumped off, slid off alone, broke off with the rim, or into the hole. */
export type FallCause = 'push' | 'self' | 'crack' | 'hole';

export interface Skater extends PlayerInfo {
  total: number;
  /** Points of every round played so far (index = round). */
  rounds: number[];
  /** Taking part in the current round (false = joined mid-round, waits). */
  inRound: boolean;
  out: boolean;
  /** Sliding off the edge right now (seconds since it left the ice), null when not. */
  falling: number | null;
  /** How many skaters had already fallen when this one fell (its round points). */
  outlasted: number;
  pos: Vec;
  vel: Vec;
  /** Locked aim of this shot. */
  aim: SlingAim | null;
  /** Live aim streamed while the finger is down (shown faded on the main screen). */
  live: SlingAim | null;
  lastHit: { by: number; t: number } | null;
  /** Seconds since the last bump (avatar wobble). */
  bumped: number;
  /** How this round ended for a skater who fell (null while on the ice), and who bumped them. */
  fell: { cause: FallCause; by: number | null } | null;
  stats: SkaterStats;
}

export type EsEvent =
  | { k: 'round'; no: number; kind: ArenaKind }
  | { k: 'aim'; shot: number }
  | { k: 'second'; left: number }
  | { k: 'timeUp' }
  | { k: 'lock'; id: number; again: boolean }
  | { k: 'launch' }
  | { k: 'hit'; a: number; b: number; speed: number; at: Vec }
  | { k: 'fall'; id: number; by: number | null; at: Vec; crack: boolean; hole: boolean }
  | { k: 'bank'; id: number; at: Vec; speed: number }
  | { k: 'nearMiss'; id: number; gap: number }
  | { k: 'crack'; from: number; to: number }
  | { k: 'roundEnd'; points: Map<number, number>; winner: number | null }
  | { k: 'final' }
  | { k: 'done' };

export interface MatchOptions {
  players: PlayerInfo[];
  rounds: number;
  seed: number;
  /** Computer skill 0..1 (PRD 6.4, adapts between games). */
  skill?: number;
  /** Difficulty (default Seru). */
  level?: Level;
}

/** Small deterministic PRNG (mulberry32) so tests and replays are stable. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const len = (v: Vec) => Math.hypot(v.x, v.y);

/** Starting floe radius for a lineup: a little more room for every skater. */
export function startEdge(n: number): number {
  return 5.4 + 0.32 * Math.max(2, Math.min(8, n));
}

/** The floe after one more shot (`shrink` from the level). */
export function shrinkEdge(edge: number, shrink = esConfig(LEVEL_DEFAULT).shrink): number {
  return Math.max(PHYS.minEdge, edge * shrink - 0.1);
}

/**
 * A disc that hit a fixed rock, in place: pushed out and bounced. Returns the speed it came in
 * with along the normal (0 when it did not touch or was moving away).
 */
export function bounceOff(p: { pos: Vec; vel: Vec }, rock: Disc, r: number, e: number): number {
  const dx = p.pos.x - rock.x;
  const dy = p.pos.y - rock.y;
  const d = Math.hypot(dx, dy);
  const min = r + rock.r;
  if (d >= min) return 0;
  const nx = d > 1e-6 ? dx / d : 1;
  const ny = d > 1e-6 ? dy / d : 0;
  p.pos.x = rock.x + nx * min;
  p.pos.y = rock.y + ny * min;
  const into = -(p.vel.x * nx + p.vel.y * ny);
  if (into <= 0) return 0;
  p.vel.x += (1 + e) * into * nx;
  p.vel.y += (1 + e) * into * ny;
  return into;
}

/** Launch velocity of an aim (null or too weak = stay). */
export function launchVelocity(aim: SlingAim | null): Vec {
  if (!aim) return { x: 0, y: 0 };
  const p = Math.min(1, Math.hypot(aim.x, aim.y));
  if (p < SLING_MIN_POWER) return { x: 0, y: 0 };
  return { x: aim.x * PHYS.vmax, y: aim.y * PHYS.vmax };
}

/**
 * Elastic bump of two equal discs, in place. Returns the closing speed along the normal (0 when
 * they were not approaching). Overlap is pushed apart evenly.
 */
export function collide(a: { pos: Vec; vel: Vec }, b: { pos: Vec; vel: Vec }, r: number, e: number): number {
  const dx = b.pos.x - a.pos.x;
  const dy = b.pos.y - a.pos.y;
  let d = Math.hypot(dx, dy);
  if (d >= r * 2) return 0;
  let nx = 1;
  let ny = 0;
  if (d > 1e-6) {
    nx = dx / d;
    ny = dy / d;
  } else d = 0;
  const overlap = r * 2 - d;
  a.pos.x -= nx * overlap * 0.5;
  a.pos.y -= ny * overlap * 0.5;
  b.pos.x += nx * overlap * 0.5;
  b.pos.y += ny * overlap * 0.5;
  const closing = (a.vel.x - b.vel.x) * nx + (a.vel.y - b.vel.y) * ny;
  if (closing <= 0) return 0;
  const j = ((1 + e) * closing) / 2;
  a.vel.x -= j * nx;
  a.vel.y -= j * ny;
  b.vel.x += j * nx;
  b.vel.y += j * ny;
  return closing;
}

/** Friction on one disc for `dt`: constant deceleration, never reversing. */
export function slow(v: Vec, dt: number, decel: number): void {
  const s = len(v);
  if (s <= 0) return;
  const next = Math.max(0, s - decel * dt);
  v.x *= next / s;
  v.y *= next / s;
}

export class EsMatch {
  readonly players: Skater[] = [];
  readonly roundCount: number;
  readonly cfg: EsConfig;
  /** This round's floe (a far-away screen sets it from the Host's state). */
  layout: Layout = CALM;
  phase: Phase = 'intro';
  phaseT = 0;
  /** Round index (0-based). */
  round = 0;
  /** Shot number in the round (1-based). */
  shot = 0;
  edge: number;
  nextEdge: number;
  /** Seconds since the slide started (credit window). */
  slideT = 0;
  /**
   * Long-distance play: extra seconds the launch waits after the grace for locks still on their way
   * from far-away phones (0 when no far-away screen watches). Only locks sent in time count then.
   */
  lateWait = 0;
  private fallen = 0;
  private cracked = false;
  private lastLeft = -1;
  private acc = 0;
  private readonly rnd: () => number;
  private readonly skill: number;
  private readonly plans = new Map<number, ShotPlan>();
  /** Seats whose phone dropped: a computer brain aims for them until it comes back. */
  private readonly auto = new Set<number>();
  private readonly hitPairs = new Map<string, number>();
  private events: EsEvent[] = [];

  constructor(opts: MatchOptions) {
    this.roundCount = Math.max(1, Math.min(9, Math.floor(opts.rounds)));
    this.cfg = esConfig(opts.level ?? LEVEL_DEFAULT);
    this.rnd = rng(opts.seed);
    this.skill = Math.max(0, Math.min(1, opts.skill ?? 0.45));
    for (const p of opts.players.slice(0, 8)) this.players.push(this.makeSkater(p, true));
    this.edge = startEdge(this.players.length);
    this.nextEdge = this.edge;
    this.startRound(0);
  }

  private makeSkater(p: PlayerInfo, inRound: boolean): Skater {
    return {
      ...p,
      total: 0,
      rounds: [],
      inRound,
      out: !inRound,
      falling: null,
      outlasted: 0,
      pos: { x: 0, y: 0 },
      vel: { x: 0, y: 0 },
      aim: null,
      live: null,
      lastHit: null,
      bumped: 99,
      fell: null,
      stats: {
        knockouts: 0,
        wins: 0,
        survivedShots: 0,
        falls: 0,
        hits: 0,
        nearMisses: 0,
        biggestHit: 0,
        distance: 0,
        bold: 0,
        banks: 0,
        winStreak: 0,
        bestWinStreak: 0,
      },
    };
  }

  /* ------------------------------------------------------------------ queries */

  player(id: number): Skater | undefined {
    return this.players.find((p) => p.id === id);
  }

  get isFinal(): boolean {
    return this.round === this.roundCount - 1;
  }

  /** Skaters still on the ice this round. */
  standing(): Skater[] {
    return this.players.filter((p) => p.inRound && !p.out && p.falling === null);
  }

  /** Skaters taking part in this round. */
  contestants(): Skater[] {
    return this.players.filter((p) => p.inRound);
  }

  locks(): number {
    return this.standing().filter((p) => p.aim !== null).length;
  }

  /** Whole seconds left to aim (display), 0 once time is up. */
  get aimLeft(): number {
    if (this.phase !== 'aim') return 0;
    return Math.max(0, Math.ceil(this.cfg.aim - this.phaseT - 1e-6));
  }

  /** Seconds left to aim, unrounded (phone deadlines). */
  get aimRemaining(): number {
    return this.phase === 'aim' ? Math.max(0, this.cfg.aim - this.phaseT) : 0;
  }

  /** Start radius of round `no` for this lineup: later rounds start smaller. */
  roundEdge(no: number, n = this.players.length): number {
    const [a, b] = this.cfg.startScale;
    const t = this.roundCount > 1 ? Math.max(0, Math.min(1, no / (this.roundCount - 1))) : 0;
    return Math.max(PHYS.minEdge + 1, startEdge(n) * (a + (b - a) * t));
  }

  /** How close a stopped skater is to falling (m): to the rim, or to the rim of the hole. */
  gapOf(p: { pos: Vec }, edge = this.edge): number {
    let gap = edge - len(p.pos);
    const h = this.layout.hole;
    if (h) gap = Math.min(gap, Math.hypot(p.pos.x - h.x, p.pos.y - h.y) - h.r);
    return gap;
  }

  standings(): Skater[] {
    return [...this.players].sort((a, b) => b.total - a.total || a.stats.falls - b.stats.falls);
  }

  drainEvents(): EsEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  /* ------------------------------------------------------------------ lineup */

  addPlayer(p: PlayerInfo): void {
    if (this.player(p.id) || this.players.length >= 8) return;
    // Joins at once only before the first aim of the round; otherwise waits for the next round.
    const now = this.phase === 'intro';
    const s = this.makeSkater(p, now);
    this.players.push(s);
    if (now) this.placeRing();
  }

  removePlayer(id: number): void {
    const i = this.players.findIndex((p) => p.id === id);
    if (i < 0) return;
    this.players.splice(i, 1);
    this.plans.delete(id);
    this.auto.delete(id);
    if (
      (this.phase === 'aim' || this.phase === 'slide' || this.phase === 'settle') &&
      this.standing().length <= 1
    )
      this.endRound();
  }

  restyle(id: number, look: Pick<PlayerInfo, 'name' | 'color' | 'fruit' | 'look'>): void {
    const p = this.player(id);
    if (p) Object.assign(p, look);
  }

  /** A dropped phone: the computer aims for this seat until `on` is false again. */
  setAuto(id: number, on: boolean): void {
    if (on) {
      this.auto.add(id);
      if (this.phase === 'aim') this.planFor(id);
    } else {
      this.auto.delete(id);
      this.plans.delete(id);
    }
  }

  /* ------------------------------------------------------------------ input */

  /** Live aim while the finger is down (shown faded); zero = finger lifted. */
  stream(id: number, aim: SlingAim): void {
    const p = this.player(id);
    if (!p || this.phase !== 'aim' || !this.isStanding(p) || this.plans.has(id)) return;
    p.live = Math.hypot(aim.x, aim.y) >= SLING_MIN_POWER ? { x: aim.x, y: aim.y } : null;
  }

  /**
   * Locked aim from the phone. Re-aiming replaces it until time is up (plus grace). `sentT` is the
   * phase time the phone sent it (from its stamp; arrival when unknown): a lock that arrives during
   * `lateWait` counts only if it left the phone within the grace.
   */
  lock(id: number, aim: SlingAim, sentT = this.phaseT): boolean {
    const p = this.player(id);
    if (!p || this.phase !== 'aim' || !this.isStanding(p) || this.plans.has(id)) return false;
    if (Math.min(sentT, this.phaseT) > this.cfg.aim + TIMING.grace) return false;
    if (Math.hypot(aim.x, aim.y) < SLING_MIN_POWER) return false;
    const again = p.aim !== null;
    p.aim = { x: aim.x, y: aim.y };
    p.live = null;
    this.events.push({ k: 'lock', id, again });
    return true;
  }

  private isStanding(p: Skater): boolean {
    return p.inRound && !p.out && p.falling === null;
  }

  /* ------------------------------------------------------------------ flow */

  private setPhase(phase: Phase): void {
    this.phase = phase;
    this.phaseT = 0;
  }

  private startRound(no: number): void {
    this.round = no;
    this.shot = 0;
    this.fallen = 0;
    for (const p of this.players) {
      p.inRound = true;
      p.out = false;
      p.falling = null;
      p.outlasted = 0;
      p.vel = { x: 0, y: 0 };
      p.aim = null;
      p.live = null;
      p.lastHit = null;
      p.fell = null;
    }
    this.edge = this.roundEdge(no);
    this.nextEdge = this.edge;
    this.layout = this.makeLayout(arenaKind(no, this.roundCount, this.cfg));
    this.placeRing();
    this.events.push({ k: 'round', no, kind: this.layout.kind });
    this.setPhase('intro');
  }

  private makeLayout(kind: ArenaKind): Layout {
    const c = this.cfg;
    const windy = kind === 'wind' || kind === 'storm';
    const rocky = kind === 'rocks' || kind === 'storm';
    const hole = kind === 'hole' ? { x: 0, y: 0, r: c.holeRadius } : null;
    const rocks: Disc[] = [];
    if (rocky) {
      const turn = this.rnd() * Math.PI * 2;
      const ring = this.edge * 0.36;
      for (let i = 0; i < c.rockCount; i++) {
        const a = turn + (i / c.rockCount) * Math.PI * 2;
        rocks.push({ x: Math.cos(a) * ring, y: Math.sin(a) * ring, r: PHYS.rockRadius });
      }
    }
    return {
      kind,
      rocks,
      hole,
      wind: windy ? this.randomWind() : { x: 0, y: 0 },
      slick: windy ? c.slick : 1,
    };
  }

  private randomWind(): Vec {
    // One of eight readable directions (kanan, kiri atas...).
    const a = (Math.floor(this.rnd() * 8) / 8) * Math.PI * 2;
    return { x: Math.cos(a) * this.cfg.wind, y: Math.sin(a) * this.cfg.wind };
  }

  /** Friction on this floe (slicker on windy rounds). */
  get decel(): number {
    return PHYS.decel * this.layout.slick;
  }

  /** Everyone evenly on a ring, a random turn each round. */
  private placeRing(): void {
    const list = this.contestants();
    const n = list.length;
    const r = this.edge * (n <= 2 ? 0.45 : 0.6);
    const turn = this.rnd() * Math.PI * 2;
    list.forEach((p, i) => {
      const a = turn + (i / Math.max(1, n)) * Math.PI * 2;
      p.pos = { x: Math.cos(a) * r, y: Math.sin(a) * r };
      // Never start inside a rock or the hole: step outwards until clear.
      for (let k = 0; k < 12 && this.blocked(p.pos); k++) {
        p.pos = { x: p.pos.x * 1.06, y: p.pos.y * 1.06 };
        if (len(p.pos) > this.edge - PHYS.radius - 0.3) {
          const b = turn + ((i + 0.5) / Math.max(1, n)) * Math.PI * 2;
          p.pos = { x: Math.cos(b) * r, y: Math.sin(b) * r };
        }
      }
    });
  }

  private blocked(pos: Vec): boolean {
    const L = this.layout;
    if (L.hole && Math.hypot(pos.x - L.hole.x, pos.y - L.hole.y) < L.hole.r + PHYS.radius + 0.2) return true;
    return L.rocks.some((k) => Math.hypot(pos.x - k.x, pos.y - k.y) < k.r + PHYS.radius + 0.15);
  }

  private startAim(): void {
    this.shot++;
    this.nextEdge = shrinkEdge(this.edge, this.cfg.shrink);
    // Gila: the wind turns every shot (shown while aiming).
    if (this.cfg.windTurns && this.shot > 1 && (this.layout.wind.x !== 0 || this.layout.wind.y !== 0))
      this.layout = { ...this.layout, wind: this.randomWind() };
    this.lastLeft = -1;
    this.plans.clear();
    for (const p of this.players) {
      p.aim = null;
      p.live = null;
      p.vel = { x: 0, y: 0 };
    }
    this.setPhase('aim');
    for (const p of this.standing()) if (p.cpu || this.auto.has(p.id)) this.planFor(p.id);
    this.events.push({ k: 'aim', shot: this.shot });
  }

  private planFor(id: number): void {
    const p = this.player(id);
    if (!p || !this.isStanding(p)) return;
    const others = this.standing()
      .filter((o) => o.id !== id)
      .map((o) => ({ id: o.id, x: o.pos.x, y: o.pos.y }));
    const skill = p.cpu ? this.skill : 0.35;
    const L = this.layout;
    this.plans.set(
      id,
      planShot(
        {
          me: p.pos,
          others,
          edge: this.edge,
          next: this.nextEdge,
          skill,
          aimTime: this.cfg.aim,
          hole: L.hole,
          wind: L.wind,
          decel: this.decel,
        },
        this.rnd,
      ),
    );
  }

  private runPlans(): void {
    for (const [id, plan] of this.plans) {
      const p = this.player(id);
      if (!p || !this.isStanding(p)) continue;
      if (p.aim) continue;
      if (this.phaseT >= plan.lockAt) {
        p.aim = plan.aim;
        p.live = null;
        this.events.push({ k: 'lock', id, again: false });
      } else if (this.phaseT >= plan.previewAt) {
        // Searching around the final aim, like a thumb settling.
        const w = Math.sin(this.phaseT * 5 + id) * (plan.lockAt - this.phaseT) * 0.12;
        const c = Math.cos(w);
        const s = Math.sin(w);
        p.live = { x: plan.aim.x * c - plan.aim.y * s, y: plan.aim.x * s + plan.aim.y * c };
      }
    }
  }

  private launch(): void {
    for (const p of this.standing()) {
      // Gila: only a released (locked) aim launches; a thumb still searching stays put.
      const aim = p.aim ?? (this.cfg.liveLaunch ? p.live : null);
      p.vel = launchVelocity(aim);
      if (aim && Math.hypot(aim.x, aim.y) >= 0.9) p.stats.bold++;
      p.lastHit = null;
    }
    this.slideT = 0;
    this.cracked = false;
    this.hitPairs.clear();
    this.setPhase('slide');
    this.events.push({ k: 'launch' });
  }

  tick(dt: number): void {
    if (this.phase === 'done' || dt <= 0) return;
    this.phaseT += dt;
    for (const p of this.players) p.bumped += dt;
    switch (this.phase) {
      case 'intro':
        if (this.phaseT >= TIMING.intro) this.startAim();
        break;
      case 'aim': {
        this.runPlans();
        const left = this.aimLeft;
        if (left !== this.lastLeft) {
          if (this.lastLeft !== -1) {
            if (left > 0) this.events.push({ k: 'second', left });
            else this.events.push({ k: 'timeUp' });
          }
          this.lastLeft = left;
        }
        if (this.phaseT >= this.cfg.aim + TIMING.grace + Math.max(0, this.lateWait)) this.launch();
        break;
      }
      case 'slide':
        this.acc += dt;
        while (this.acc >= PHYS.step && this.phase === 'slide') {
          this.acc -= PHYS.step;
          this.stepSlide(PHYS.step);
        }
        break;
      case 'settle':
        if (!this.cracked && this.phaseT >= TIMING.crackAt) this.crack();
        this.advanceFalls(dt);
        if (this.phaseT >= TIMING.settle && this.players.every((p) => p.falling === null)) this.afterShot();
        break;
      case 'end':
        if (this.phaseT >= TIMING.end) {
          if (this.round + 1 < this.roundCount) this.startRound(this.round + 1);
          else {
            this.setPhase('final');
            this.events.push({ k: 'final' });
          }
        }
        break;
      case 'final':
        if (this.phaseT >= TIMING.final) {
          this.setPhase('done');
          this.events.push({ k: 'done' });
        }
        break;
    }
  }

  /** Sliding off the edge: keep going outwards a moment, then splash. */
  private advanceFalls(dt: number): void {
    for (const p of this.players) {
      if (p.falling === null) continue;
      p.falling += dt;
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      if (p.falling >= PHYS.fallTime) {
        p.falling = null;
        p.out = true;
        p.vel = { x: 0, y: 0 };
      }
    }
  }

  private stepSlide(dt: number): void {
    this.slideT += dt;
    const on = this.standing();
    const L = this.layout;
    const decel = this.decel;
    for (const p of on) {
      // Wind only bends a skater that is already sliding (standing still, the ice holds).
      if (len(p.vel) > PHYS.stopSpeed) {
        p.vel.x += L.wind.x * dt;
        p.vel.y += L.wind.y * dt;
      }
      p.pos.x += p.vel.x * dt;
      p.pos.y += p.vel.y * dt;
      p.stats.distance += len(p.vel) * dt;
      slow(p.vel, dt, decel);
      for (const rock of L.rocks) {
        const speed = bounceOff(p, rock, PHYS.radius, PHYS.rockBounce);
        if (speed >= PHYS.hitSpeed) {
          p.stats.banks++;
          p.bumped = 0;
          this.events.push({ k: 'bank', id: p.id, at: { x: p.pos.x, y: p.pos.y }, speed });
        }
      }
    }
    for (let i = 0; i < on.length; i++) {
      for (let j = i + 1; j < on.length; j++) {
        const a = on[i]!;
        const b = on[j]!;
        const closing = collide(a, b, PHYS.radius, PHYS.restitution);
        if (closing <= 0) continue;
        a.lastHit = { by: b.id, t: this.slideT };
        b.lastHit = { by: a.id, t: this.slideT };
        a.bumped = 0;
        b.bumped = 0;
        const key = a.id < b.id ? `${a.id}:${b.id}` : `${b.id}:${a.id}`;
        const last = this.hitPairs.get(key) ?? -1;
        if (closing >= PHYS.hitSpeed && this.slideT - last > 0.25) {
          this.hitPairs.set(key, this.slideT);
          // The faster one gave the bump.
          const giver = len(a.vel) < len(b.vel) ? a : b;
          giver.stats.hits++;
          giver.stats.biggestHit = Math.max(giver.stats.biggestHit, closing);
          this.events.push({
            k: 'hit',
            a: a.id,
            b: b.id,
            speed: closing,
            at: { x: (a.pos.x + b.pos.x) / 2, y: (a.pos.y + b.pos.y) / 2 },
          });
        }
      }
    }
    // Off the edge or into the hole: falls in the same step share their place.
    const h = L.hole;
    const inHole = (p: Skater) => !!h && Math.hypot(p.pos.x - h.x, p.pos.y - h.y) < h.r;
    const off = on.filter((p) => len(p.pos) > this.edge || inHole(p));
    for (const p of off) this.startFall(p, inHole(p) ? 'hole' : 'edge');
    this.fallen += off.length;
    this.advanceFalls(dt);
    const moving = this.standing().some((p) => len(p.vel) > PHYS.stopSpeed);
    const falling = this.players.some((p) => p.falling !== null);
    if ((!moving && !falling) || this.slideT >= TIMING.slideMax) {
      for (const p of this.standing()) p.vel = { x: 0, y: 0 };
      this.endSlide();
    }
  }

  private startFall(p: Skater, where: 'edge' | 'crack' | 'hole'): void {
    const crack = where === 'crack';
    p.falling = 0;
    p.outlasted = this.fallen;
    p.stats.falls++;
    const h = this.layout.hole;
    if (where === 'hole' && h) {
      // Slips down into the hole.
      const dx = h.x - p.pos.x;
      const dy = h.y - p.pos.y;
      const d = Math.max(1e-6, Math.hypot(dx, dy));
      p.vel = { x: (dx / d) * 0.6, y: (dy / d) * 0.6 };
    } else if (crack) {
      // Drifts off with the broken rim.
      const l = Math.max(1e-6, len(p.pos));
      p.vel = { x: (p.pos.x / l) * 1.2, y: (p.pos.y / l) * 1.2 };
    } else {
      // Keep sliding outwards at least a little so the fall reads clearly.
      const l = Math.max(1e-6, len(p.pos));
      const out = (p.vel.x * p.pos.x + p.vel.y * p.pos.y) / l;
      if (out < 1.5) {
        p.vel.x += (p.pos.x / l) * (1.5 - out);
        p.vel.y += (p.pos.y / l) * (1.5 - out);
      }
    }
    let by: number | null = null;
    if (!crack && p.lastHit && this.slideT - p.lastHit.t <= PHYS.creditWindow) {
      const giver = this.player(p.lastHit.by);
      if (giver) {
        by = giver.id;
        giver.stats.knockouts++;
      }
    }
    const cause: FallCause = by !== null ? 'push' : crack ? 'crack' : where === 'hole' ? 'hole' : 'self';
    p.fell = { cause, by };
    this.events.push({
      k: 'fall',
      id: p.id,
      by,
      at: { x: p.pos.x, y: p.pos.y },
      crack,
      hole: where === 'hole',
    });
  }

  private endSlide(): void {
    this.setPhase('settle');
    // Everyone who stopped right at the rim (or the hole) and stays on: "Nyaris jatuh!". Not
    // whoever is about to break off with the rim.
    for (const p of this.standing()) {
      if (len(p.pos) > this.nextEdge) continue;
      const gap = this.gapOf(p, this.nextEdge);
      if (gap >= PHYS.nearGap) continue;
      p.stats.nearMisses++;
      this.events.push({ k: 'nearMiss', id: p.id, gap: Math.max(0, gap) });
    }
  }

  private crack(): void {
    this.cracked = true;
    const from = this.edge;
    const to = this.nextEdge;
    if (to >= from) return;
    this.edge = to;
    this.events.push({ k: 'crack', from, to });
    const off = this.standing().filter((p) => len(p.pos) > to);
    for (const p of off) this.startFall(p, 'crack');
    this.fallen += off.length;
  }

  private afterShot(): void {
    const left = this.standing();
    for (const p of left) p.stats.survivedShots++;
    if (left.length <= 1 || this.shot >= PHYS.maxShots) this.endRound();
    else this.startAim();
  }

  private endRound(): void {
    if (this.phase === 'end' || this.phase === 'final' || this.phase === 'done') return;
    const list = this.contestants();
    const n = list.length;
    const left = list.filter((p) => !p.out && p.falling === null);
    const mult = this.isFinal ? 2 : 1;
    const points = new Map<number, number>();
    let winner: number | null = null;
    for (const p of list) {
      let pts = p.outlasted;
      if (!p.out && p.falling === null) {
        if (left.length === 1) {
          pts = n - 1 + WIN_BONUS;
          winner = p.id;
          p.stats.wins++;
        } else pts = this.fallen + 1;
      }
      pts *= mult;
      points.set(p.id, pts);
      p.total += pts;
    }
    for (const p of this.players) {
      while (p.rounds.length < this.round) p.rounds.push(0);
      p.rounds[this.round] = points.get(p.id) ?? 0;
    }
    for (const p of this.players) {
      p.vel = { x: 0, y: 0 };
      p.falling = null;
      if (p.id === winner) {
        p.stats.winStreak++;
        p.stats.bestWinStreak = Math.max(p.stats.bestWinStreak, p.stats.winStreak);
      } else if (p.inRound) p.stats.winStreak = 0;
    }
    this.setPhase('end');
    this.events.push({ k: 'roundEnd', points, winner });
  }

  /** Total shown on the scoreboard: banked points plus what this round would give now. */
  liveTotal(p: Skater): number {
    const active = this.phase === 'aim' || this.phase === 'slide' || this.phase === 'settle';
    return p.total + (active ? this.roundPoints(p) : 0);
  }

  /** Points this skater would score if the round ended now (live scoreboard). */
  roundPoints(p: Skater): number {
    if (!p.inRound) return 0;
    const mult = this.isFinal ? 2 : 1;
    if (p.out || p.falling !== null) return p.outlasted * mult;
    return this.fallen * mult;
  }
}
