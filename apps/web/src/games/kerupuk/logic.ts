/**
 * Makan Kerupuk rules. Pure and deterministic: no DOM, no Phaser, no wall clock, no randomness.
 * Every method takes the current game time explicitly (ms).
 *
 * Every player has a kerupuk hanging on a string in front of their face. It swings left and
 * right on its own phase: offset(t) = sin(2 pi (t - start) / period), -1..1. A GIGIT press
 * stamped (on the phone, in synced time) while |offset| is inside the zone takes a bite; a press
 * outside it makes the player choke for a moment. Each bite speeds the swing up and narrows the
 * zone. The first player to finish the kerupuk ends the round; otherwise the time cap does and
 * whoever ate most wins it.
 *
 * Difficulty (PRD 6.6, `TUNING`): later rounds start faster with a bigger kerupuk; Seru and Gila
 * narrow the zone and choke longer; on Gila gusts of wind change the swing speed at its turning
 * points; on Seru and Gila a PAS bite makes the leading rival's kerupuk wobble (swing faster) for
 * a moment. Every swing change is a new (start, period) pair, so phones and far screens still draw
 * the kerupuk as a pure function of time; earlier swings are kept to judge late presses.
 */
import { LEVEL_DEFAULT, type Level } from '../common/level';

/* ------------------------------------------------------------------ Tuning */

/** Bites that finish one kerupuk on Santai, and the number of drawn bite stages. */
export const BITES = 7;
/** The biggest kerupuk any level serves. */
export const MAX_BITES = 10;
/** Full swing period (ms) of a whole kerupuk; each bite multiplies it by PERIOD_DECAY. */
export const BASE_PERIOD = 2200;
export const PERIOD_DECAY = 0.925;
/** Half-width of the bite zone as a fraction of the swing amplitude; shrinks per bite. */
export const BASE_ZONE = 0.38;
export const ZONE_STEP = 0.018;
/** Judged zone is this much wider than the drawn one (touch latency, fingers are not perfect). */
export const JUDGE_GRACE = 0.04;
/** Inside this fraction of the zone a bite counts as PAS (dead centre). */
export const PERFECT_FRAC = 0.4;
/** Lockout after a missed bite (Santai; see `TUNING`). */
export const CHOKE_MS = 1200;
/** No bite window (one crossing of the zone) is ever shorter than this, whatever the level. */
export const MIN_WINDOW_MS = 85;
/** A miss this close (ms of swing) to the judged zone is a near miss ("Hampir!"). */
export const NEAR_MS = 120;
/** Right after a swing change, a press is judged on the better of the old and new swing. */
export const CHANGE_GRACE_MS = 250;
/** A wobble swings the leader's kerupuk this much faster (period factor) for two turns. */
export const WOBBLE_SPEED = 0.7;
/** Gila: wind changes the swing period by one of these factors at a turning point. */
export const GUST_SPEEDS = [0.8, 0.9, 1.15, 1.3] as const;

/** Presses this soon after a bite are a double tap and are ignored. */
export const CHEW_MS = 220;
/** Press stamps older than this (relative to arrival) are clamped: a lagging or lying phone. */
export const MAX_LAG_MS = 700;
/**
 * Long-distance play (a far-away main screen is watching, see `setFarPlay`): presses from phones
 * at the far screen reach this one through the server 0.2 to 0.45 s after they were stamped, plus
 * jitter. Their stamps are trusted further back, and a round's end (time cap or the first finish)
 * waits FAR_SETTLE_MS of stamped time, so a far press made before it still counts by its stamp.
 */
export const FAR_MAX_LAG_MS = 1000;
export const FAR_SETTLE_MS = 750;
/** Earlier swings are kept this long (ms) to judge late presses. */
const KEEP_PAST_MS = FAR_MAX_LAG_MS + 600;

/** Round intro: banner, then the 3-2-1 countdown during the last COUNT_MS. */
export const INTRO_MS = 5000;
export const COUNT_MS = 3000;
/** Time cap of one round. */
export const ROUND_MS = 45_000;
/** "Ten seconds left" warning. */
export const WARN_MS = 10_000;
export const ROUND_END_MS = 5200;
export const FINALE_MS = 4200;

/** Points per round placement (1st, 2nd, ...). Nobody scores without a single bite. */
export const PLACE_POINTS = [5, 3, 2, 1] as const;

/**
 * Solo score attack (PRD 6.4): a lone player has nobody to race, so they chase a personal record
 * instead. Every bite scores, a PAS bite scores extra, and finishing the kerupuk early adds a bonus
 * for each second left on the clock (so choking costs time, and time costs points).
 */
export const SOLO_BITE = 100;
export const SOLO_PAS = 50;
export const SOLO_PER_SEC = 50;

/* ------------------------------------------------------------------ Difficulty */

/** Per-level numbers (PRD 6.6). Santai's first round is the original game. */
export interface KerupukTuning {
  /** Swing period of a whole kerupuk in the first and in the last round. */
  periodFirst: number;
  periodLast: number;
  /** Each bite multiplies the period by this, down to `periodMin`. */
  decay: number;
  periodMin: number;
  /** Drawn zone half-width of a whole kerupuk, its shrink per bite and its floor. */
  zone: number;
  zoneStep: number;
  zoneMin: number;
  /** Bites of the first and of the last round's kerupuk. */
  bitesFirst: number;
  bitesLast: number;
  chokeMs: number;
  /** Wind changes the swing speed at its turning points. */
  gusts: boolean;
  /** Multiplayer: a PAS bite wobbles the leading rival's kerupuk. */
  wobble: boolean;
}

export const TUNING: Record<Level, KerupukTuning> = {
  santai: {
    periodFirst: BASE_PERIOD,
    periodLast: 2000,
    decay: PERIOD_DECAY,
    periodMin: 1100,
    zone: BASE_ZONE,
    zoneStep: ZONE_STEP,
    zoneMin: 0.24,
    bitesFirst: BITES,
    bitesLast: BITES,
    chokeMs: CHOKE_MS,
    gusts: false,
    wobble: false,
  },
  seru: {
    periodFirst: 2000,
    periodLast: 1700,
    decay: 0.93,
    periodMin: 1000,
    zone: 0.34,
    zoneStep: 0.016,
    zoneMin: 0.22,
    bitesFirst: 7,
    bitesLast: 9,
    chokeMs: 1500,
    gusts: false,
    wobble: true,
  },
  gila: {
    periodFirst: 1800,
    periodLast: 1500,
    decay: 0.935,
    periodMin: 950,
    zone: 0.3,
    zoneStep: 0.014,
    zoneMin: 0.2,
    bitesFirst: 8,
    bitesLast: 10,
    chokeMs: 1800,
    gusts: true,
    wobble: true,
  },
};

/** The numbers of one round: later rounds start faster and serve a bigger kerupuk. */
export interface RoundSpec {
  period: number;
  decay: number;
  periodMin: number;
  zone: number;
  zoneStep: number;
  zoneMin: number;
  /** Bites that finish this round's kerupuk. */
  need: number;
  chokeMs: number;
}

export function roundSpec(level: Level, round: number, rounds: number): RoundSpec {
  const t = TUNING[level];
  const act = rounds <= 1 ? 0 : Math.max(0, Math.min(1, (round - 1) / (rounds - 1)));
  return {
    period: Math.round(t.periodFirst + (t.periodLast - t.periodFirst) * act),
    decay: t.decay,
    periodMin: t.periodMin,
    zone: t.zone,
    zoneStep: t.zoneStep,
    zoneMin: t.zoneMin,
    need: Math.min(MAX_BITES, Math.round(t.bitesFirst + (t.bitesLast - t.bitesFirst) * act)),
    chokeMs: t.chokeMs,
  };
}

/** The original game (Santai, first round): what the legacy helpers below describe. */
export const SANTAI_SPEC: RoundSpec = roundSpec('santai', 1, 1);

const clampBites = (spec: RoundSpec, bites: number) => Math.max(0, Math.min(spec.need, bites));

/** Swing period of a kerupuk with `bites` taken, at normal speed. */
export function periodFor(spec: RoundSpec, bites: number): number {
  return Math.max(spec.periodMin, spec.period * spec.decay ** clampBites(spec, bites));
}

/** Drawn zone half-width of a kerupuk with `bites` taken. */
export function zoneFor(spec: RoundSpec, bites: number): number {
  return Math.max(spec.zoneMin, spec.zone - spec.zoneStep * clampBites(spec, bites));
}

/**
 * Judged zone half-width: the drawn zone plus JUDGE_GRACE, and never a window (one crossing)
 * shorter than MIN_WINDOW_MS at this swing period.
 */
export function judgedZone(spec: RoundSpec, bites: number, period: number): number {
  const floor = Math.sin(Math.min(Math.PI / 2, (Math.PI * MIN_WINDOW_MS) / Math.max(1, period)));
  return Math.min(1, Math.max(zoneFor(spec, bites) + JUDGE_GRACE, floor));
}

export function judgeIn(offset: number, spec: RoundSpec, bites: number, period: number): Judgement {
  const a = Math.abs(offset);
  if (a <= zoneFor(spec, bites) * PERFECT_FRAC) return 'perfect';
  if (a <= judgedZone(spec, bites, period)) return 'bite';
  return 'miss';
}

/** Drawn bite stage (texture) for `bites` of a kerupuk that takes `need`. */
export function biteStage(bites: number, need: number): number {
  return Math.max(0, Math.min(BITES - 1, Math.floor((bites * BITES) / Math.max(1, need))));
}

/** Next time strictly after t when the kerupuk turns (|offset| = 1, standing still). */
export function nextTurn(s: Swing, t: number): number {
  const c = (t - s.start) / s.period;
  const k = Math.floor((c - 0.25) * 2) + 1;
  return s.start + (0.25 + k / 2) * s.period;
}

/** How far (ms of swing) a press at t was outside a zone, and whether it came early. */
export interface NearMiss {
  ms: number;
  /** The kerupuk was still on its way to the mouth: pressed too early. */
  early: boolean;
}

export function missBy(s: Swing, t: number, zone: number): NearMiss {
  const th = ((t - s.start) / s.period) * Math.PI * 2;
  const off = Math.sin(th);
  const a = Math.asin(Math.min(1, Math.abs(off)));
  const edge = Math.asin(Math.min(1, Math.max(0, zone)));
  const ms = Math.max(0, Math.round(((a - edge) / (Math.PI * 2)) * s.period));
  return { ms, early: off * Math.cos(th) < 0 };
}

/** Deterministic value in [0, 1) for a seed and three small integers. */
export function hash01(seed: number, a: number, b: number, c: number): number {
  let h = (Math.abs(Math.floor(seed)) ^ Math.imul(a + 1, 0x9e3779b1) ^ Math.imul(b + 7, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) ^ Math.imul(c + 13, 0x297a2d39);
  h = Math.imul(h ^ (h >>> 12), 0x297a2d39) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return h / 4294967296;
}

/* ------------------------------------------------------------------ Types */

export interface Swing {
  /** Game time when the phase was 0 (kerupuk centred, moving right). */
  start: number;
  period: number;
}

/** An earlier swing of a lane, in use from `from` until the next one (or the current swing). */
export interface PastSwing {
  from: number;
  swing: Swing;
}

export interface Lane {
  id: number;
  /** Slot on the main screen, left to right. */
  index: number;
  bites: number;
  swing: Swing;
  /** Game time the current swing took over. */
  swingFrom: number;
  /** Earlier swings, oldest first, kept to judge late presses. */
  past: PastSwing[];
  /** Period factor of the current swing (1 = normal; wind or a wobble change it). */
  speed: number;
  /** Next scheduled swing change (a turning point), Infinity when none. */
  changeAt: number;
  /** A rival's PAS made this kerupuk wobble; it calms down at `changeAt`. */
  wobbly: boolean;
  /** Gusts so far this round (seeds the next one). */
  gusts: number;
  /** PAS bites in a row this round. */
  combo: number;
  /** Presses handled this round (also ignored ones): lets the phone get a fresh button. */
  presses: number;
  /** Choking until this game time (only meaningful while `choking`). */
  chokeUntil: number;
  choking: boolean;
  /** Last accepted press stamp (keeps presses in order). */
  lastPressAt: number;
  /** Game time of the last bite (-Infinity before the first). */
  lastBiteAt: number;
  finishedAt: number | null;
}

export interface PlayerStats {
  id: number;
  score: number;
  /** Bites over the whole game. */
  bites: number;
  perfect: number;
  chokes: number;
  /** Rounds this player won (finished first, or ate most at the time cap). */
  wins: number;
  /** Fastest finish of a whole kerupuk (ms from the start of the round), or null. */
  bestTime: number | null;
  /** Solo time bonus summed over the finished kerupuk (see `finishBonus`). */
  timeBonus: number;
}

export interface Placement {
  id: number;
  rank: number;
  bites: number;
  points: number;
  finished: boolean;
}

export interface RoundEndInfo {
  round: number;
  reason: 'finish' | 'time';
  /** Who finished the kerupuk (reason 'finish'). */
  finisher: number | null;
  /** Ms from GIGIT to the finishing bite. */
  time: number | null;
  placements: Placement[];
  lastRound: boolean;
  /** Bites that finished this round's kerupuk. */
  need: number;
}

export type Phase = 'intro' | 'play' | 'roundEnd' | 'finale' | 'ended';

export type BiteOutcome = 'bite' | 'perfect' | 'finish' | 'choke' | 'ignored';

export type KerupukEvent =
  | { type: 'intro'; round: number }
  | { type: 'go'; round: number }
  | { type: 'bite'; id: number; bites: number; perfect: boolean; at: number }
  | { type: 'choke'; id: number; at: number; until: number; near?: NearMiss }
  | { type: 'recover'; id: number }
  /** A rival's PAS bite (`by`) made this kerupuk wobble. */
  | { type: 'wobble'; id: number; by: number }
  /** A lane's swing changed on its own (wind, a wobble calming down). */
  | { type: 'swing'; id: number }
  | { type: 'warn' }
  | { type: 'roundEnd'; info: RoundEndInfo }
  | { type: 'finale' }
  | { type: 'end' };

export interface RosterEntry {
  id: number;
  connected: boolean;
}

/* ------------------------------------------------------------------ Pure helpers */

/** Santai first-round swing period (the original game). */
export function swingPeriod(bites: number): number {
  return periodFor(SANTAI_SPEC, bites);
}

/** Drawn zone half-width for a kerupuk with `bites` taken (Santai first round). */
export function swingZone(bites: number): number {
  return zoneFor(SANTAI_SPEC, bites);
}

/** Horizontal offset of the kerupuk, -1 (left) .. 1 (right). */
export function swingOffset(s: Swing, t: number): number {
  return Math.sin(((t - s.start) / s.period) * Math.PI * 2);
}

/** Same position at time t, new period: the kerupuk keeps moving smoothly when it speeds up. */
export function rephase(s: Swing, t: number, period: number): Swing {
  const cycles = (t - s.start) / s.period;
  const frac = cycles - Math.floor(cycles);
  return { start: t - frac * period, period };
}

export type Judgement = 'perfect' | 'bite' | 'miss';

/** Santai first-round judgement (the original game). */
export function judge(offset: number, bites: number): Judgement {
  return judgeIn(offset, SANTAI_SPEC, bites, swingPeriod(bites));
}

const JUDGE_RANK: Record<Judgement, number> = { miss: 0, bite: 1, perfect: 2 };

/** Spread lanes' phases with the golden ratio so no two kerupuk swing together. */
export function phaseFraction(index: number, round: number): number {
  const v = index * 0.618034 + round * 0.293;
  return v - Math.floor(v);
}

/** Press time to judge: the phone's stamp, clamped to [now - maxLag, now]. */
export function pressTime(at: number, now: number, maxLag: number = MAX_LAG_MS): number {
  if (!Number.isFinite(at)) return now;
  return Math.min(now, Math.max(now - maxLag, at));
}

/**
 * Round ranking: finishers first (earliest), then most bites, then who reached that count first.
 * Players without a bite share the last rank and score nothing.
 */
export function placeLanes(lanes: readonly Lane[]): Placement[] {
  const rows = [...lanes].sort((a, b) => {
    const fa = a.finishedAt ?? Number.POSITIVE_INFINITY;
    const fb = b.finishedAt ?? Number.POSITIVE_INFINITY;
    if (fa !== fb) return fa - fb;
    if (a.bites !== b.bites) return b.bites - a.bites;
    if (a.lastBiteAt !== b.lastBiteAt) return a.lastBiteAt - b.lastBiteAt;
    return a.index - b.index;
  });
  const out: Placement[] = [];
  for (let k = 0; k < rows.length; k++) {
    const r = rows[k]!;
    const prev = rows[k - 1];
    const tied =
      prev !== undefined &&
      prev.finishedAt === r.finishedAt &&
      prev.bites === r.bites &&
      prev.lastBiteAt === r.lastBiteAt;
    const rank = tied ? out[k - 1]!.rank : k + 1;
    const points = r.bites > 0 ? (PLACE_POINTS[rank - 1] ?? 0) : 0;
    out.push({ id: r.id, rank, bites: r.bites, points, finished: r.finishedAt !== null });
  }
  return out;
}

/** Solo bonus for a kerupuk finished `timeMs` after GIGIT: SOLO_PER_SEC per second left. */
export function finishBonus(timeMs: number): number {
  if (!Number.isFinite(timeMs)) return 0;
  return Math.max(0, Math.round(((ROUND_MS - timeMs) / 1000) * SOLO_PER_SEC));
}

/** A lone player's score over the whole game (the value kept as their record). */
export function soloScore(s: Pick<PlayerStats, 'bites' | 'perfect' | 'timeBonus'>): number {
  return s.bites * SOLO_BITE + s.perfect * SOLO_PAS + s.timeBonus;
}

/* ------------------------------------------------------------------ Clock */

/**
 * Game time = server time minus the time spent paused. Never runs backwards. Phones stamp
 * presses in server time; `toGame` maps them into game time.
 */
export class GameClock {
  private offset = 0;
  private pausedAt: number | null = null;
  private last = Number.NEGATIVE_INFINITY;

  constructor(private readonly server: () => number) {}

  get paused(): boolean {
    return this.pausedAt !== null;
  }

  now(): number {
    const t = this.pausedAt ?? this.server() - this.offset;
    if (t < this.last) return this.last;
    this.last = t;
    return t;
  }

  pause(): void {
    if (this.pausedAt === null) this.pausedAt = this.now();
  }

  resume(): void {
    if (this.pausedAt === null) return;
    this.offset = this.server() - this.pausedAt;
    this.pausedAt = null;
  }

  toServer(t: number): number {
    return t + this.offset;
  }

  toGame(serverT: number): number {
    return serverT - this.offset;
  }
}

/* ------------------------------------------------------------------ Game */

export interface KerupukOptions {
  rounds: number;
  roster: readonly RosterEntry[];
  now: number;
  /** Difficulty (PRD 6.6); default Seru. */
  level?: Level;
  /** Seeds the wind on Gila; same seed, same gusts. */
  seed?: number;
}

export class KerupukLogic {
  readonly rounds: number;
  readonly level: Level;
  readonly tuning: KerupukTuning;
  /** The running round's numbers. */
  spec: RoundSpec;
  private readonly seed: number;
  phase: Phase = 'intro';
  round = 1;
  /** Lanes of the current round, by slot. */
  lanes: Lane[] = [];
  /** When the countdown ends and biting starts. */
  goAt = 0;
  /** Time cap of the running round. */
  roundEndsAt = 0;
  /** End of the current timed phase (intro, roundEnd, finale). */
  phaseEndsAt = 0;
  lastRoundEnd: RoundEndInfo | null = null;
  /** Everyone who has played, in join order. */
  readonly order: number[] = [];
  readonly stats = new Map<number, PlayerStats>();

  /** Oldest press stamp trusted, relative to its arrival. */
  maxLagMs = MAX_LAG_MS;
  /** Stamped time the round end waits for late presses (0 = ends at once). */
  settleMs = 0;
  /**
   * The earliest finishing bite of the running round while its end settles: presses stamped
   * before it still count, later ones are ignored. Null when nobody has finished.
   */
  finish: { id: number; at: number } | null = null;

  private readonly connected = new Set<number>();
  private warned = false;
  private events: KerupukEvent[] = [];

  constructor(opts: KerupukOptions) {
    this.rounds = Math.max(1, Math.floor(opts.rounds));
    this.level = opts.level ?? LEVEL_DEFAULT;
    this.tuning = TUNING[this.level];
    this.seed = opts.seed ?? 1;
    this.spec = roundSpec(this.level, 1, this.rounds);
    this.setRoster(opts.roster, opts.now);
    this.startRound(opts.now);
  }

  /* ---------------- queries */

  get participants(): number[] {
    return this.lanes.map((l) => l.id);
  }

  /** Bites that finish the running round's kerupuk. */
  get need(): number {
    return this.spec.need;
  }

  /** Drawn zone half-width of a lane now (the phone draws it too). */
  zoneOf(id: number): number {
    return zoneFor(this.spec, this.lane(id)?.bites ?? 0);
  }

  /** Exactly one person has played this game: score attack, no rivals (PRD 6.4). */
  get solo(): boolean {
    return this.order.length === 1;
  }

  lane(id: number): Lane | undefined {
    return this.lanes.find((l) => l.id === id);
  }

  isConnected(id: number): boolean {
    return this.connected.has(id);
  }

  /** Can this player bite right now? */
  canBite(id: number, now: number): boolean {
    const l = this.lane(id);
    return (
      this.phase === 'play' && l !== undefined && l.finishedAt === null && !(l.choking && now < l.chokeUntil)
    );
  }

  remainingMs(now: number): number {
    if (this.phase === 'play') return Math.max(0, this.roundEndsAt - now);
    if (this.phase === 'intro') return ROUND_MS;
    return 0;
  }

  drain(): KerupukEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  /* ---------------- inputs */

  /** Long-distance play on or off: widens the stamp window and lets the round end settle. */
  setFarPlay(on: boolean): void {
    this.maxLagMs = on ? FAR_MAX_LAG_MS : MAX_LAG_MS;
    this.settleMs = on ? FAR_SETTLE_MS : 0;
  }

  setRoster(roster: readonly RosterEntry[], _now: number): void {
    this.connected.clear();
    for (const r of roster) {
      if (!r.connected) continue;
      this.connected.add(r.id);
      if (!this.order.includes(r.id)) this.order.push(r.id);
      if (!this.stats.has(r.id)) {
        this.stats.set(r.id, {
          id: r.id,
          score: 0,
          bites: 0,
          perfect: 0,
          chokes: 0,
          wins: 0,
          bestTime: null,
          timeBonus: 0,
        });
      }
    }
    // Before the first bite of a round anyone new can still get a lane.
    if (this.phase === 'intro') this.buildLanes();
  }

  /**
   * A GIGIT press. `at` is the phone's press stamp in game time, `now` the arrival time.
   * The press is judged where the kerupuk was at `at` (both screens show the same synced swing).
   */
  bite(id: number, at: number, now: number): BiteOutcome {
    if (this.phase !== 'play') return 'ignored';
    const l = this.lane(id);
    if (!l || l.finishedAt !== null) return 'ignored';
    // Wind due by now first: a press is judged on the swing everyone saw at its stamp.
    this.advanceSwings(now);
    l.presses++;
    const t = pressTime(at, now, this.maxLagMs);
    if (t < this.goAt || t >= this.roundEndsAt) return 'ignored';
    if (this.finish && t >= this.finish.at) return 'ignored';
    // By stamp, not by the choking flag: a late press made during the lockout stays ignored.
    if (t < l.chokeUntil) return 'ignored';
    if (t < l.lastBiteAt + CHEW_MS || t < l.lastPressAt) return 'ignored';
    l.lastPressAt = t;
    const verdict = this.judgeAt(l, t);
    const s = this.stats.get(id)!;
    if (verdict === 'miss') {
      l.choking = true;
      l.chokeUntil = t + this.spec.chokeMs;
      l.combo = 0;
      s.chokes++;
      const near = this.nearMiss(l, t);
      this.emit(
        near
          ? { type: 'choke', id, at: t, until: l.chokeUntil, near }
          : { type: 'choke', id, at: t, until: l.chokeUntil },
      );
      return 'choke';
    }
    l.bites++;
    l.lastBiteAt = t;
    l.combo = verdict === 'perfect' ? l.combo + 1 : 0;
    s.bites++;
    if (verdict === 'perfect') s.perfect++;
    // A bite calms any wind or wobble: the kerupuk swings at the speed for its new size.
    l.speed = 1;
    l.wobbly = false;
    this.changeSwing(l, t, periodFor(this.spec, l.bites));
    l.changeAt = this.tuning.gusts ? this.gustAfter(l, t) : Number.POSITIVE_INFINITY;
    this.emit({ type: 'bite', id, bites: l.bites, perfect: verdict === 'perfect', at: t });
    if (verdict === 'perfect' && l.bites < this.need) this.wobbleLeader(l, now);
    if (l.bites >= this.need) {
      l.finishedAt = t;
      const time = t - this.goAt;
      s.bestTime = s.bestTime === null ? time : Math.min(s.bestTime, time);
      s.timeBonus += finishBonus(time);
      // An earlier stamped finish that arrived later takes the round from a provisional one.
      if (!this.finish || t < this.finish.at) this.finish = { id, at: t };
      if (now >= this.finish.at + this.settleMs) this.closeFinish(now);
      return 'finish';
    }
    return verdict === 'perfect' ? 'perfect' : 'bite';
  }

  /** Advance timers up to `now`. Safe to call as often as you like. */
  tick(now: number): void {
    for (let guard = 0; guard < 16; guard++) {
      if (!this.advance(now)) return;
    }
  }

  /* ---------------- internals */

  private emit(e: KerupukEvent): void {
    this.events.push(e);
  }

  /* ---------------- swings */

  /** The swing in use at time t, when it took over, and the one before it. */
  private segmentAt(l: Lane, t: number): { swing: Swing; from: number; prev: Swing | null } {
    if (t >= l.swingFrom) return { swing: l.swing, from: l.swingFrom, prev: l.past.at(-1)?.swing ?? null };
    for (let i = l.past.length - 1; i >= 0; i--) {
      const p = l.past[i]!;
      if (t >= p.from) return { swing: p.swing, from: p.from, prev: l.past[i - 1]?.swing ?? null };
    }
    const first = l.past[0];
    return first
      ? { swing: first.swing, from: first.from, prev: null }
      : { swing: l.swing, from: l.swingFrom, prev: null };
  }

  /** Where the kerupuk was at t decides; right after a change the better of both swings counts. */
  private judgeAt(l: Lane, t: number): Judgement {
    const seg = this.segmentAt(l, t);
    let v = judgeIn(swingOffset(seg.swing, t), this.spec, l.bites, seg.swing.period);
    if (v !== 'perfect' && seg.prev && t - seg.from < CHANGE_GRACE_MS) {
      const w = judgeIn(swingOffset(seg.prev, t), this.spec, l.bites, seg.prev.period);
      if (JUDGE_RANK[w] > JUDGE_RANK[v]) v = w;
    }
    return v;
  }

  private nearMiss(l: Lane, t: number): NearMiss | null {
    const seg = this.segmentAt(l, t);
    const m = missBy(seg.swing, t, judgedZone(this.spec, l.bites, seg.swing.period));
    return m.ms <= NEAR_MS ? m : null;
  }

  /** From time x the lane swings with `period`, continuing from where it was at x. */
  private changeSwing(l: Lane, x: number, period: number): void {
    const seg = this.segmentAt(l, x);
    l.past = l.past.filter((p) => p.from < x);
    if (l.swingFrom < x) l.past.push({ from: l.swingFrom, swing: l.swing });
    l.swing = rephase(seg.swing, x, period);
    l.swingFrom = x;
    const keep = x - KEEP_PAST_MS;
    while (l.past.length && (l.past[1]?.from ?? l.swingFrom) <= keep) l.past.shift();
  }

  /** When the wind next changes this lane's speed: two or three turning points from t. */
  private gustAfter(l: Lane, t: number): number {
    const turns = 2 + Math.floor(hash01(this.seed, this.round, l.index, 1000 + l.gusts) * 2);
    let at = t;
    for (let i = 0; i < turns; i++) at = nextTurn(l.swing, at + 1);
    return at;
  }

  /** Scheduled changes due by `now`: wind on Gila, a wobble calming down. */
  private advanceSwings(now: number): void {
    if (this.phase !== 'play') return;
    for (const l of this.lanes) {
      for (let guard = 0; guard < 16; guard++) {
        if (l.finishedAt !== null || l.changeAt > now || l.changeAt >= this.roundEndsAt) break;
        const at = l.changeAt;
        const pick = hash01(this.seed, this.round, l.index, l.gusts++);
        const speed = this.tuning.gusts ? GUST_SPEEDS[Math.floor(pick * GUST_SPEEDS.length)]! : 1;
        l.wobbly = false;
        l.speed = speed;
        this.changeSwing(l, at, periodFor(this.spec, l.bites) * speed);
        l.changeAt = this.tuning.gusts ? this.gustAfter(l, at) : Number.POSITIVE_INFINITY;
        this.emit({ type: 'swing', id: l.id });
      }
    }
  }

  /**
   * Seru/Gila multiplayer: a PAS bite makes the rival with the most bites (if they are level
   * with or ahead of the biter) swing faster until two turning points from now.
   */
  private wobbleLeader(me: Lane, now: number): void {
    if (!this.tuning.wobble || this.lanes.length < 2) return;
    let target: Lane | null = null;
    for (const l of this.lanes) {
      if (l.id === me.id || l.finishedAt !== null || !this.connected.has(l.id)) continue;
      if (
        !target ||
        l.bites > target.bites ||
        (l.bites === target.bites && l.lastBiteAt < target.lastBiteAt)
      ) {
        target = l;
      }
    }
    if (!target || target.wobbly || target.bites < me.bites) return;
    const at = Math.max(now, target.swingFrom);
    target.wobbly = true;
    target.speed = WOBBLE_SPEED;
    this.changeSwing(target, at, periodFor(this.spec, target.bites) * WOBBLE_SPEED);
    let end = at;
    for (let i = 0; i < 2; i++) end = nextTurn(target.swing, end + 1);
    target.changeAt = end;
    this.emit({ type: 'wobble', id: target.id, by: me.id });
  }

  private advance(now: number): boolean {
    switch (this.phase) {
      case 'intro':
        if (now < this.goAt) return false;
        this.phase = 'play';
        this.emit({ type: 'go', round: this.round });
        return true;
      case 'play': {
        this.advanceSwings(now);
        for (const l of this.lanes) {
          if (l.choking && now >= l.chokeUntil) {
            l.choking = false;
            this.emit({ type: 'recover', id: l.id });
          }
        }
        if (this.finish) {
          const settled = this.finish.at + this.settleMs;
          if (now < settled) return false;
          this.closeFinish(settled);
          return true;
        }
        if (!this.warned && now >= this.roundEndsAt - WARN_MS) {
          this.warned = true;
          this.emit({ type: 'warn' });
        }
        const settled = this.roundEndsAt + this.settleMs;
        if (now < settled) return false;
        this.endRound(settled, 'time', null, null);
        return true;
      }
      case 'roundEnd':
        if (now < this.phaseEndsAt) return false;
        if (this.round < this.rounds) {
          this.round++;
          this.startRound(this.phaseEndsAt);
        } else {
          this.phase = 'finale';
          this.phaseEndsAt += FINALE_MS;
          this.emit({ type: 'finale' });
        }
        return true;
      case 'finale':
        if (now < this.phaseEndsAt) return false;
        this.phase = 'ended';
        this.emit({ type: 'end' });
        return true;
      case 'ended':
        return false;
    }
  }

  /** The settled finish ends the round for its (earliest stamped) finisher. */
  private closeFinish(at: number): void {
    const f = this.finish;
    if (!f) return;
    this.endRound(at, 'finish', f.id, f.at - this.goAt);
  }

  private startRound(at: number): void {
    this.phase = 'intro';
    this.finish = null;
    this.spec = roundSpec(this.level, this.round, this.rounds);
    this.goAt = at + INTRO_MS;
    this.roundEndsAt = this.goAt + ROUND_MS;
    this.phaseEndsAt = this.goAt;
    this.warned = false;
    this.buildLanes();
    this.emit({ type: 'intro', round: this.round });
  }

  /** Lanes for everyone connected plus earlier players who drop back in, in join order. */
  private buildLanes(): void {
    const ids = this.order.filter((id) => this.connected.has(id));
    this.lanes = ids.map((id, index) => {
      const period = periodFor(this.spec, 0);
      const swing = { start: this.goAt - phaseFraction(index, this.round) * period, period };
      const lane: Lane = {
        id,
        index,
        bites: 0,
        swing,
        swingFrom: Number.NEGATIVE_INFINITY,
        past: [],
        speed: 1,
        changeAt: Number.POSITIVE_INFINITY,
        wobbly: false,
        gusts: 0,
        combo: 0,
        presses: 0,
        chokeUntil: 0,
        choking: false,
        lastPressAt: Number.NEGATIVE_INFINITY,
        lastBiteAt: Number.NEGATIVE_INFINITY,
        finishedAt: null,
      };
      if (this.tuning.gusts) lane.changeAt = this.gustAfter(lane, this.goAt);
      return lane;
    });
  }

  private endRound(
    at: number,
    reason: 'finish' | 'time',
    finisher: number | null,
    time: number | null,
  ): void {
    for (const l of this.lanes) l.choking = false;
    this.finish = null;
    const placements = placeLanes(this.lanes);
    for (const p of placements) {
      const s = this.stats.get(p.id)!;
      s.score += p.points;
      if (p.rank === 1 && p.bites > 0) s.wins++;
    }
    const info: RoundEndInfo = {
      round: this.round,
      reason,
      finisher,
      time,
      placements,
      lastRound: this.round >= this.rounds,
      need: this.need,
    };
    this.lastRoundEnd = info;
    this.phase = 'roundEnd';
    this.phaseEndsAt = at + ROUND_END_MS;
    this.emit({ type: 'roundEnd', info });
  }
}
