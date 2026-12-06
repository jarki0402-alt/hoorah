/**
 * Langkah Maut rules (pure, no DOM/three): everyone walks the same deadly path in step. The main
 * screen shows arrows (cues); each one must be pressed on the phone before its window closes.
 * The wrong arrow, pressing too late, or (in Lorong Laser) jumping too early = falling into the
 * abyss. Whoever fell joins again in the next babak. Eight babak types, each with its own hazard
 * and rhythm; the tempo climbs inside a babak. The last babak scores double.
 *
 * Fairness: presses carry the time they happened on the phone (server clock), so the game judges
 * the moment of the press, not its arrival. A cue only counts as missed once a short network grace
 * has passed after its window.
 *
 * Match level (Santai, Seru, Gila; `LEVEL_RULES`): Santai is the original game, where a press
 * counts from the moment the arrow shows. On Seru and Gila the tempo starts faster and climbs every
 * babak, a press only counts close to the beat (too early = falling), and special cues join in:
 * "JANGAN!" (do not press, hold still) and on Gila reversed arrows (press the opposite way).
 *
 * Time is babak time in seconds (pause-aware, starts at 0 when a babak's play begins).
 */
import type { Fruit, Look } from '@hoorah/protocol';
import { LEVEL_DEFAULT, type Level } from '../common/level';

export type Dir = 'up' | 'down' | 'left' | 'right';
export const DIRS: readonly Dir[] = ['up', 'right', 'down', 'left'];
export const OPPOSITE: Readonly<Record<Dir, Dir>> = { up: 'down', down: 'up', left: 'right', right: 'left' };

/** step: press the shown arrow. stop: "JANGAN!", press nothing. flip: press the opposite arrow. */
export type CueKind = 'step' | 'stop' | 'flip';
export const CUE_KINDS: readonly CueKind[] = ['step', 'stop', 'flip'];

export type Stage = 'eskalator' | 'titian' | 'tangga' | 'laser' | 'batu' | 'gua' | 'ingat' | 'lift';
export const STAGES: readonly Stage[] = [
  'eskalator',
  'titian',
  'tangga',
  'laser',
  'batu',
  'gua',
  'ingat',
  'lift',
];

export type Choice = 'acak' | Stage;

export function isChoice(v: unknown): v is Choice {
  return v === 'acak' || (typeof v === 'string' && (STAGES as readonly string[]).includes(v));
}

/** How tense a babak feels: Acak plays its picks from calm to scary. */
const TENSION: Record<Stage, number> = {
  eskalator: 1,
  titian: 2,
  batu: 3,
  tangga: 4,
  ingat: 5,
  laser: 6,
  lift: 7,
  gua: 8,
};

export type Phase = 'setup' | 'intro' | 'play' | 'end' | 'final' | 'done';
export type Judge = 'pas' | 'ok';
/** trap: pressed on a "JANGAN!" cue. */
export type FallWhy = 'wrong' | 'late' | 'early' | 'trap';

export const TIMING = {
  intro: 3.5,
  /** The opening cues are built this long before the intro card ends (see `buildCues`). */
  prebuild: 1.5,
  /** A babak ends after this long even if people are still standing. */
  babak: 60,
  /** No new cue starts this close to the end. */
  lastCue: 2.5,
  /** Late frames may still arrive this long after a window closes. */
  grace: 0.25,
  /** Everybody fell: the babak closes after this pause. */
  allDown: 1.6,
  end: 5,
  final: 9,
  /** Two presses of the same arrow this close together are one bouncy finger. */
  debounce: 0.09,
  /** A press may claim at most this much network delay (clamped by the director). */
  maxLag: 0.5,
  /**
   * While a far-away main screen watches, its players' presses travel phone, server, Host screen
   * (about 0.2 to 0.45 s plus jitter): a missed cue is only called after this longer grace, so
   * their presses are judged by their stamp before the walker is dropped.
   */
  mirrorGrace: 0.6,
  /** The delay a press may claim while a far-away main screen watches (covers `mirrorGrace`). */
  mirrorMaxLag: 0.8,
};

/** Network allowances for judging: wider while a far-away main screen (and its phones) plays. */
export function netTiming(mirrored: boolean): { grace: number; maxLag: number } {
  return mirrored
    ? { grace: TIMING.mirrorGrace, maxLag: TIMING.mirrorMaxLag }
    : { grace: TIMING.grace, maxLag: TIMING.maxLag };
}

/** A window bound: `share` of the cue interval, clamped to [min, max] seconds. */
export interface Span {
  share: number;
  min: number;
  max: number;
}

export interface LevelRules {
  /** Difficulty step of babak `babak` (0-based); `chosen` = one babak picked three times. */
  step: (babak: number, chosen: boolean) => number;
  /** Ramp time and tempo floor multipliers (smaller = faster squeeze, quicker floor). */
  ramp: number;
  floor: number;
  /** Seru, Gila: a press only counts this long before the beat (earlier = falling); null = from show. */
  before: Span | null;
  /** How long after the beat a press still counts. */
  after: Span;
  /** Chance of a "JANGAN!" cue and of a reversed arrow per cue, after `calm` seconds of babak. */
  stop: number;
  flip: number;
  calm: number;
  /** Added to the computer walkers' adaptive skill. */
  cpuBoost: number;
}

/**
 * Santai is the original game. Windows never shrink under 100 ms (presses are judged by their
 * phone stamp, so the relay delay is not part of them; the network grace stays as it was).
 */
export const LEVEL_RULES: Readonly<Record<Level, LevelRules>> = {
  santai: {
    step: (b, chosen) => (chosen ? b : Math.floor(b / 2)),
    ramp: 1,
    floor: 1,
    before: null,
    after: { share: 0.3, min: 0.12, max: 0.3 },
    stop: 0,
    flip: 0,
    calm: 0,
    cpuBoost: 0,
  },
  seru: {
    step: (b, chosen) => 1 + b * (chosen ? 1.25 : 1),
    ramp: 0.8,
    floor: 1,
    before: { share: 0.45, min: 0.18, max: 0.4 },
    after: { share: 0.3, min: 0.12, max: 0.28 },
    stop: 0.1,
    flip: 0,
    calm: 6,
    cpuBoost: 0.04,
  },
  gila: {
    step: (b, chosen) => 2 + b * (chosen ? 1.5 : 1.25),
    ramp: 0.65,
    floor: 0.92,
    before: { share: 0.38, min: 0.15, max: 0.32 },
    after: { share: 0.25, min: 0.1, max: 0.22 },
    stop: 0.12,
    flip: 0.15,
    calm: 4,
    cpuBoost: 0.1,
  },
};

export function spanOf(span: Span, interval: number): number {
  return Math.max(span.min, Math.min(span.max, interval * span.share));
}

/** The arrow a cue wants pressed: the shown one, the opposite (reversed), or none ("JANGAN!"). */
export function wantedDir(c: Pick<Cue, 'dir' | 'kind'>): Dir | null {
  if (c.kind === 'stop') return null;
  return c.kind === 'flip' ? OPPOSITE[c.dir] : c.dir;
}

export const POINTS = {
  pas: 10,
  ok: 5,
  /** +2 per 5 PAS in a row, up to +10. */
  streakStep: 5,
  streakMax: 10,
  survive: 30,
};

export interface PlayerInfo {
  id: number;
  name: string;
  fruit: Fruit;
  look: Look;
  color: string;
  cpu: boolean;
}

export interface Cue {
  i: number;
  dir: Dir;
  /** Becomes visible (and pressable unless `open` is later). */
  show: number;
  /** Earliest press that counts; earlier presses after `show` are "too early" (laser only). */
  open: number;
  /** The beat: pressing near it is PAS. */
  at: number;
  /** Last moment a press counts. */
  close: number;
  /** The arrow hides at this time (dark cave, memory), null = stays. */
  hide: number | null;
  /** Ingat Jalan: the sequence this cue belongs to. */
  group: number;
  /** The arrow `dir` is shown; what to press depends on the kind (see `wantedDir`). */
  kind: CueKind;
}

export interface WalkerStats {
  steps: number;
  pas: number;
  falls: number;
  survived: number;
  bestStreak: number;
  /** Most steps in one babak. */
  best: number;
  /** Falls by pressing the wrong arrow. */
  wrong: number;
  /** Steps taken at the fastest tempos (interval under 0.6 s). */
  fast: number;
}

export interface Walker extends PlayerInfo {
  total: number;
  rounds: number[];
  inRound: boolean;
  fallen: boolean;
  fellAt: number;
  why: FallWhy | null;
  /** Best steps before the last fall (for "nyaris rekor"). */
  prevBest: number;
  /** Index of the cue this walker has to press next. */
  next: number;
  /** Cues cleared this babak. */
  step: number;
  streak: number;
  babakPoints: number;
  lastPress: number;
  lastDir: Dir | null;
  lastJudge: Judge | null;
  lastJudgeAt: number;
  stats: WalkerStats;
}

export type LangkahEvent =
  | { k: 'babak'; no: number; stage: Stage }
  | { k: 'play' }
  | { k: 'cue'; i: number }
  | { k: 'memorize'; group: number; length: number; recallAt: number }
  | { k: 'recall'; group: number }
  /** `held`: a "JANGAN!" cue passed by not pressing. */
  | { k: 'step'; id: number; i: number; judge: Judge; points: number; held: boolean }
  /** `n` PAS in a row (every `STREAK_CALL`). */
  | { k: 'streak'; id: number; n: number }
  | { k: 'fall'; id: number; why: FallWhy; step: number; best: number; record: boolean }
  | { k: 'speed'; level: number }
  | { k: 'second'; left: number }
  | { k: 'babakEnd'; points: Map<number, number>; survivors: number[] }
  | { k: 'final' }
  | { k: 'done' };

export interface MatchOptions {
  players: PlayerInfo[];
  /** Babak count for Acak; a chosen babak plays 3 times, faster each time. */
  rounds: number;
  seed: number;
  skill?: number;
  /** Match level (default Seru). */
  level?: Level;
}

/** A PAS streak is called out on the main screen every this many in a row. */
export const STREAK_CALL = 10;

/** Small deterministic PRNG (mulberry32). */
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

/** Tempo of a stage: seconds between cues at the start, the floor, and the ramp time. */
const TEMPO: Record<Stage, { start: number; min: number; ramp: number }> = {
  eskalator: { start: 1.2, min: 0.42, ramp: 50 },
  titian: { start: 1.5, min: 0.6, ramp: 50 },
  tangga: { start: 1.1, min: 0.42, ramp: 48 },
  laser: { start: 1.9, min: 0.8, ramp: 50 },
  batu: { start: 1.35, min: 0.52, ramp: 50 },
  gua: { start: 1.3, min: 0.5, ramp: 50 },
  ingat: { start: 1.3, min: 0.75, ramp: 50 },
  lift: { start: 1.6, min: 0.62, ramp: 50 },
};

/** Ramp and floor multipliers of a level (`LevelRules.ramp`, `.floor`). */
export interface Pace {
  ramp: number;
  floor: number;
}
const PACE_SANTAI: Pace = { ramp: 1, floor: 1 };

/**
 * Seconds between cues at babak time `t` (difficulty `lvl` starts a babak faster; `pace` makes the
 * squeeze come sooner and go further).
 */
export function intervalAt(stage: Stage, t: number, lvl: number, pace: Pace = PACE_SANTAI): number {
  const tp = TEMPO[stage];
  const min = tp.min * pace.floor;
  const start = Math.max(min, tp.start / (1 + 0.14 * lvl));
  const k = Math.min(1, Math.max(0, t / (tp.ramp * pace.ramp)));
  // Eases in: calm opening, then the squeeze.
  const e = k * k * (3 - 2 * k);
  return start + (min - start) * e;
}

/** Speed shown on screen, e.g. 2.4 for "x2,4". */
export function speedAt(stage: Stage, t: number, lvl: number, pace: Pace = PACE_SANTAI): number {
  return TEMPO[stage].start / intervalAt(stage, t, lvl, pace);
}

/** Speed call-out level (0..2): "MAKIN CEPAT!" shows each time it climbs inside a babak. */
export function speedLevelOf(speed: number): number {
  return speed >= 2.2 ? 2 : speed >= 1.6 ? 1 : 0;
}

/** Directions a stage uses. */
export function dirsOf(stage: Stage): readonly Dir[] {
  switch (stage) {
    case 'titian':
      return ['left', 'right'];
    case 'laser':
      return ['up', 'down'];
    case 'batu':
      return ['left', 'up', 'right'];
    default:
      return DIRS;
  }
}

/** The babak list for a Host pick. */
export function planBabak(pick: Choice, rounds: number, rnd: () => number): Stage[] {
  if (pick !== 'acak') return [pick, pick, pick];
  const n = Math.max(1, Math.min(STAGES.length, Math.floor(rounds)));
  const pool = [...STAGES];
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [pool[i], pool[j]] = [pool[j]!, pool[i]!];
  }
  return pool.slice(0, n).sort((a, b) => TENSION[a] - TENSION[b]);
}

/** PAS window around the beat for a given interval. */
export function pasWindow(interval: number): number {
  return Math.min(0.2, 0.09 + interval * 0.09);
}

interface CpuPlan {
  cue: number;
  at: number;
  dir: Dir;
}

export class LangkahMatch {
  readonly players: Walker[] = [];
  readonly rounds: number;
  /** Match level (Santai, Seru, Gila) and its rules. */
  readonly difficulty: Level;
  readonly rules: LevelRules;
  phase: Phase = 'setup';
  phaseT = 0;
  pick: Choice = 'acak';
  plan: Stage[] = [];
  /** Babak index (0-based). */
  babak = 0;
  /** Babak time (seconds since play began). */
  t = 0;
  cues: Cue[] = [];
  /** Ingat Jalan: the current sequence, its memorise and recall times. */
  memo: { group: number; length: number; showAt: number; recallAt: number } | null = null;
  /** Best steps this session: who and how many. */
  record: { id: number; name: string; steps: number } | null = null;
  /** How long after a window closes a missing press counts as late (see `netTiming`). */
  grace = TIMING.grace;
  private nextCueAt = 0;
  private group = 0;
  private allDownAt: number | null = null;
  private speedLevel = 0;
  private lastSecond = -1;
  private readonly rnd: () => number;
  private readonly skill: number;
  private readonly auto = new Set<number>();
  private readonly cpuPlans = new Map<number, CpuPlan>();
  private lastDir: Dir | null = null;
  private announced = 0;
  private memoRecalled = true;
  private events: LangkahEvent[] = [];

  constructor(opts: MatchOptions) {
    this.rounds = Math.max(1, Math.min(8, Math.floor(opts.rounds)));
    this.difficulty = opts.level ?? LEVEL_DEFAULT;
    this.rules = LEVEL_RULES[this.difficulty];
    this.rnd = rng(opts.seed);
    this.skill = Math.max(0, Math.min(1, (opts.skill ?? 0.45) + this.rules.cpuBoost));
    for (const p of opts.players.slice(0, 16)) this.players.push(this.makeWalker(p, true));
  }

  private makeWalker(p: PlayerInfo, inRound: boolean): Walker {
    return {
      ...p,
      total: 0,
      rounds: [],
      inRound,
      fallen: false,
      fellAt: 0,
      why: null,
      prevBest: 0,
      next: 0,
      step: 0,
      streak: 0,
      babakPoints: 0,
      lastPress: Number.NEGATIVE_INFINITY,
      lastDir: null,
      lastJudge: null,
      lastJudgeAt: Number.NEGATIVE_INFINITY,
      stats: { steps: 0, pas: 0, falls: 0, survived: 0, bestStreak: 0, best: 0, wrong: 0, fast: 0 },
    };
  }

  /* ------------------------------------------------------------------ queries */

  player(id: number): Walker | undefined {
    return this.players.find((p) => p.id === id);
  }

  get stage(): Stage {
    return this.plan[this.babak] ?? 'eskalator';
  }

  /** Difficulty step of this babak: climbs every babak on Seru and Gila (a chosen babak faster). */
  get level(): number {
    return this.rules.step(this.babak, this.pick !== 'acak');
  }

  get pace(): Pace {
    return this.rules;
  }

  get babakCount(): number {
    return this.plan.length || (this.pick === 'acak' ? this.rounds : 3);
  }

  get isFinal(): boolean {
    return this.plan.length > 0 && this.babak === this.plan.length - 1;
  }

  get interval(): number {
    return intervalAt(this.stage, this.t, this.level, this.pace);
  }

  get speed(): number {
    return speedAt(this.stage, this.t, this.level, this.pace);
  }

  get secondsLeft(): number {
    return this.phase === 'play' ? Math.max(0, TIMING.babak - this.t) : 0;
  }

  alive(): Walker[] {
    return this.players.filter((p) => p.inRound && !p.fallen);
  }

  contestants(): Walker[] {
    return this.players.filter((p) => p.inRound);
  }

  /** Steps the group has taken: the most cleared by anyone this babak. */
  get stepNo(): number {
    let n = 0;
    for (const p of this.players) if (p.inRound) n = Math.max(n, p.step);
    return n;
  }

  /** The cue a walker has to press now, if it is visible. */
  cueFor(p: Walker): Cue | null {
    const c = this.cues[p.next];
    return c && c.show <= this.t ? c : null;
  }

  /** The cue after it (preview), once the current one is visible. */
  nextCueFor(p: Walker): Cue | null {
    return this.cueFor(p) ? (this.cues[p.next + 1] ?? null) : null;
  }

  standings(): Walker[] {
    return [...this.players].sort((a, b) => b.total - a.total || b.stats.best - a.stats.best);
  }

  drainEvents(): LangkahEvent[] {
    const e = this.events;
    this.events = [];
    return e;
  }

  /* ------------------------------------------------------------------ lineup */

  addPlayer(p: PlayerInfo): void {
    if (this.player(p.id) || this.players.length >= 16) return;
    const now = this.phase === 'setup' || this.phase === 'intro';
    this.players.push(this.makeWalker(p, now));
  }

  removePlayer(id: number): void {
    const i = this.players.findIndex((p) => p.id === id);
    if (i < 0) return;
    this.players.splice(i, 1);
    this.auto.delete(id);
    this.cpuPlans.delete(id);
  }

  restyle(id: number, look: Pick<PlayerInfo, 'name' | 'color' | 'fruit' | 'look'>): void {
    const p = this.player(id);
    if (p) Object.assign(p, look);
  }

  setAuto(id: number, on: boolean): void {
    if (on) this.auto.add(id);
    else {
      this.auto.delete(id);
      this.cpuPlans.delete(id);
    }
  }

  /* ------------------------------------------------------------------ setup (Host) */

  choose(v: string): boolean {
    if (this.phase !== 'setup' || !isChoice(v)) return false;
    this.pick = v;
    return true;
  }

  start(): boolean {
    if (this.phase !== 'setup') return false;
    this.plan = planBabak(this.pick, this.rounds, this.rnd);
    this.startBabak(0);
    return true;
  }

  /* ------------------------------------------------------------------ input */

  /**
   * A press on the phone at babak time `at` (already corrected for network delay by the caller).
   * Returns the judgement, or null when the press was ignored.
   */
  press(id: number, dir: Dir, at: number): Judge | 'fall' | null {
    const p = this.player(id);
    if (!p || this.phase !== 'play' || !p.inRound || p.fallen) return null;
    if (at < p.lastPress) return null;
    if (p.lastDir === dir && at - p.lastPress < TIMING.debounce) return null;
    let c = this.cues[p.next];
    if (!c || at < c.show) return null;
    // A "JANGAN!" cue whose window closed before this press was held still: it is passed first.
    while (c && c.kind === 'stop' && at > c.close) {
      this.passStop(p, c);
      c = this.cues[p.next];
    }
    if (!c || at < c.show) return null;
    p.lastPress = at;
    p.lastDir = dir;
    if (c.kind === 'stop') {
      this.fall(p, 'trap', at);
      return 'fall';
    }
    if (at < c.open) {
      this.fall(p, 'early', at);
      return 'fall';
    }
    if (at > c.close) {
      this.fall(p, 'late', c.close);
      return 'fall';
    }
    if (dir !== wantedDir(c)) {
      p.stats.wrong++;
      this.fall(p, 'wrong', at);
      return 'fall';
    }
    const iv = intervalAt(this.stage, c.at, this.level, this.pace);
    const judge: Judge =
      Math.abs(at - c.at) <= pasWindow(iv) || (at <= c.at && this.stage === 'ingat') ? 'pas' : 'ok';
    this.advance(p, c, judge, at, false);
    return judge;
  }

  /** A "JANGAN!" cue passed without pressing: a PAS step (the path carries the walker on). */
  private passStop(p: Walker, c: Cue): void {
    this.advance(p, c, 'pas', c.close, true);
  }

  /** Scores cue `c` for `p` and moves the walker one step on. */
  private advance(p: Walker, c: Cue, judge: Judge, at: number, held: boolean): void {
    const iv = intervalAt(this.stage, c.at, this.level, this.pace);
    let pts: number;
    if (judge === 'pas') {
      p.streak++;
      p.stats.pas++;
      p.stats.bestStreak = Math.max(p.stats.bestStreak, p.streak);
      pts = POINTS.pas + Math.min(POINTS.streakMax, Math.floor(p.streak / POINTS.streakStep) * 2);
    } else {
      p.streak = 0;
      pts = POINTS.ok;
    }
    if (this.isFinal) pts *= 2;
    p.next++;
    p.step++;
    p.stats.steps++;
    if (iv < 0.6) p.stats.fast++;
    p.babakPoints += pts;
    p.lastJudge = judge;
    p.lastJudgeAt = at;
    this.events.push({ k: 'step', id: p.id, i: c.i, judge, points: pts, held });
    if (judge === 'pas' && p.streak % STREAK_CALL === 0)
      this.events.push({ k: 'streak', id: p.id, n: p.streak });
  }

  /* ------------------------------------------------------------------ flow */

  private setPhase(phase: Phase): void {
    this.phase = phase;
    this.phaseT = 0;
  }

  private startBabak(no: number): void {
    this.babak = no;
    this.t = 0;
    this.cues = [];
    this.announced = 0;
    this.memo = null;
    this.memoRecalled = true;
    this.group = 0;
    this.nextCueAt = 1.4;
    this.allDownAt = null;
    this.speedLevel = 0;
    this.lastSecond = -1;
    this.cpuPlans.clear();
    for (const p of this.players) {
      p.inRound = true;
      p.fallen = false;
      p.why = null;
      p.next = 0;
      p.step = 0;
      p.streak = 0;
      p.babakPoints = 0;
      p.lastPress = Number.NEGATIVE_INFINITY;
      p.lastDir = null;
      p.lastJudge = null;
    }
    this.setPhase('intro');
    this.events.push({ k: 'babak', no, stage: this.stage });
  }

  tick(dt: number): void {
    if (this.phase === 'done' || this.phase === 'setup' || dt <= 0) return;
    this.phaseT += dt;
    switch (this.phase) {
      case 'intro':
        if (this.phaseT >= TIMING.intro - TIMING.prebuild) this.buildCues();
        if (this.phaseT >= TIMING.intro) {
          this.setPhase('play');
          this.events.push({ k: 'play' });
        }
        return;
      case 'play':
        this.t += dt;
        this.spawnCues();
        this.runCpus();
        this.checkLate();
        this.checkClock();
        return;
      case 'end':
        if (this.phaseT >= TIMING.end) {
          if (this.babak + 1 < this.plan.length) this.startBabak(this.babak + 1);
          else {
            this.setPhase('final');
            this.events.push({ k: 'final' });
          }
        }
        return;
      case 'final':
        if (this.phaseT >= TIMING.final) {
          this.setPhase('done');
          this.events.push({ k: 'done' });
        }
        return;
    }
  }

  private pickDir(stage: Stage): Dir {
    const dirs = dirsOf(stage);
    // Avoid long runs of the same arrow (except the stairs, which mostly climb).
    for (let k = 0; k < 4; k++) {
      const d = dirs[Math.floor(this.rnd() * dirs.length)]!;
      if (d !== this.lastDir || this.rnd() < 0.3) return d;
    }
    return dirs[0]!;
  }

  private pushCue(c: Omit<Cue, 'i'>): void {
    const cue: Cue = { ...c, i: this.cues.length };
    this.cues.push(cue);
    this.lastDir = cue.dir;
  }

  /** Builds cues a little ahead of time so they can show before their beat. */
  private spawnCues(): void {
    this.buildCues();
    this.announce();
  }

  /**
   * Builds the cues due within the next few seconds. Also runs late in the intro card (babak time
   * still 0), so the opening cues exist, and reach a far-away screen, before play begins; the
   * draws are the same as when built on the first play frame.
   */
  private buildCues(): void {
    const stage = this.stage;
    // Memory sequences start exactly when shown; other cues are built ahead so they can show early.
    const horizon = stage === 'ingat' ? this.t : this.t + 3;
    while (this.nextCueAt <= horizon && this.nextCueAt < TIMING.babak - TIMING.lastCue) {
      if (stage === 'ingat') {
        this.spawnMemo();
        continue;
      }
      const at = this.nextCueAt;
      const iv = intervalAt(stage, at, this.level, this.pace);
      const late = spanOf(this.rules.after, iv);
      let dir: Dir;
      let gap = iv;
      let show = at - iv;
      let open = show;
      let hide: number | null = null;
      switch (stage) {
        case 'tangga': {
          // Mostly up; every 3–5 steps a landing turns left or right.
          const sinceTurn = this.cues.length - this.lastTurnIndex();
          const turn = sinceTurn >= 3 + Math.floor(this.rnd() * 3);
          dir = turn ? (this.rnd() < 0.5 ? 'left' : 'right') : 'up';
          break;
        }
        case 'titian':
        case 'lift':
          // Irregular sways and jolts.
          dir = this.pickDir(stage);
          gap = iv * (0.75 + this.rnd() * 0.6);
          show = at - Math.min(iv, gap) * (stage === 'lift' ? 0.8 : 1);
          open = show;
          break;
        case 'laser':
          dir = this.rnd() < 0.5 ? 'up' : 'down';
          show = at - 2.2;
          open = at - Math.max(0.32, Math.min(0.5, iv * 0.45));
          break;
        case 'gua':
          dir = this.pickDir(stage);
          hide = show + Math.max(0.28, iv * 0.45);
          break;
        default:
          dir = this.pickDir(stage);
      }
      // Seru, Gila: only a press close to the beat counts (the laser keeps its own opening).
      const before = this.rules.before;
      if (before && stage !== 'laser') open = Math.max(open, at - spanOf(before, iv));
      const kind = this.pickKind(stage, dir, at);
      this.pushCue({
        dir,
        show: Math.max(0, show),
        open: Math.max(0, open),
        at,
        close: at + late,
        hide,
        group: 0,
        kind,
      });
      // A held "JANGAN!" beat leaves room, so the next arrow shows after its window closed.
      this.nextCueAt = at + (kind === 'stop' ? Math.max(gap, iv * 1.5) : gap);
    }
  }

  /**
   * Special cues (Seru, Gila): never in the calm opening, never two in a row, never in the laser
   * corridor or the memory babak; a reversed arrow only when its opposite is a move of the babak.
   * Santai draws nothing, so its cue sequence stays exactly the original one.
   */
  private pickKind(stage: Stage, dir: Dir, at: number): CueKind {
    const r = this.rules;
    if (r.stop + r.flip <= 0 || stage === 'laser' || stage === 'ingat') return 'step';
    const prev = this.cues[this.cues.length - 1];
    if (at < r.calm || !prev || prev.kind !== 'step') return 'step';
    const x = this.rnd();
    if (x < r.stop) return 'stop';
    if (x < r.stop + r.flip && dirsOf(stage).includes(OPPOSITE[dir])) return 'flip';
    return 'step';
  }

  /** Announces cues as they appear, and the recall of a memory sequence. */
  private announce(): void {
    while (this.announced < this.cues.length && this.cues[this.announced]!.show <= this.t) {
      this.events.push({ k: 'cue', i: this.announced });
      this.announced++;
    }
    if (this.memo && this.memo.recallAt <= this.t && !this.memoRecalled) {
      this.memoRecalled = true;
      this.events.push({ k: 'recall', group: this.memo.group });
    }
  }

  private lastTurnIndex(): number {
    for (let i = this.cues.length - 1; i >= 0; i--) {
      const d = this.cues[i]!.dir;
      if (d === 'left' || d === 'right') return i;
    }
    return -1;
  }

  /** Ingat Jalan: show a sequence, then everyone repeats it from memory, one longer each time. */
  private spawnMemo(): void {
    const length = 3 + Math.min(4, Math.floor(this.level)) + this.group;
    const showAt = this.nextCueAt;
    const look = 1.6 + length * 0.45;
    const recallAt = showAt + look;
    const per = Math.max(
      TEMPO.ingat.min * this.pace.floor,
      intervalAt('ingat', showAt, this.level, this.pace),
    );
    const group = this.group++;
    for (let j = 0; j < length; j++) {
      const close = recallAt + (j + 1) * per + 0.25;
      this.pushCue({
        dir: this.pickDir('ingat'),
        show: recallAt,
        open: recallAt,
        at: close - per * 0.55,
        close,
        hide: recallAt,
        group,
        kind: 'step',
      });
    }
    this.memo = { group, length, showAt, recallAt };
    this.memoRecalled = false;
    this.events.push({ k: 'memorize', group, length, recallAt });
    this.nextCueAt = recallAt + length * per + 1.6;
  }

  /** The cues of the current memory sequence (shown before recall). */
  memoCues(): Cue[] {
    if (!this.memo) return [];
    const g = this.memo.group;
    return this.cues.filter((c) => c.group === g && this.stage === 'ingat');
  }

  private runCpus(): void {
    const s = this.skill;
    for (const p of this.alive()) {
      if (!p.cpu && !this.auto.has(p.id)) continue;
      const c = this.cues[p.next];
      if (!c || c.show > this.t) continue;
      if (c.kind === 'stop') {
        this.cpuHold(p, c);
        continue;
      }
      let plan = this.cpuPlans.get(p.id);
      if (!plan || plan.cue !== c.i) {
        const skill = p.cpu ? s : 0.35;
        const iv = intervalAt(this.stage, c.at, this.level, this.pace);
        const react = 0.5 - 0.28 * skill + (this.rnd() - 0.5) * 0.12;
        let at: number;
        if (this.stage === 'laser') at = c.at - this.rnd() * (c.at - c.open) * 0.8;
        else if (this.stage === 'ingat') at = c.show + (c.i - this.firstOfGroup(c.group)) * iv * 0.55 + react;
        else at = c.at - iv * 0.15 + (react - 0.3) * 0.8;
        // Slips grow with the tempo and the memory load.
        const memoLoad = this.stage === 'ingat' ? (c.i - this.firstOfGroup(c.group)) * 0.012 : 0;
        const flipLoad = c.kind === 'flip' ? 0.02 + (1 - skill) * 0.1 : 0;
        const pWrong =
          0.006 + (1 - skill) * 0.03 + Math.max(0, 0.75 - iv) * (0.2 - 0.15 * skill) + memoLoad + flipLoad;
        const want = wantedDir(c) ?? c.dir;
        let dir = want;
        if (this.rnd() < pWrong) {
          // A reversed arrow mostly fools by its look: the shown arrow gets pressed.
          const others = dirsOf(this.stage).filter((d) => d !== want);
          dir = c.kind === 'flip' ? c.dir : (others[Math.floor(this.rnd() * others.length)] ?? want);
        }
        plan = { cue: c.i, at: Math.max(c.open + 0.02, at), dir };
        this.cpuPlans.set(p.id, plan);
      }
      if (this.t >= plan.at) {
        this.cpuPlans.delete(p.id);
        this.press(p.id, plan.dir, Math.min(this.t, plan.at));
      }
    }
  }

  /** Computer walkers on a "JANGAN!" cue: hold still, except for a skill-based slip of the finger. */
  private cpuHold(p: Walker, c: Cue): void {
    let plan = this.cpuPlans.get(p.id);
    if (!plan || plan.cue !== c.i) {
      const skill = p.cpu ? this.skill : 0.35;
      const iv = intervalAt(this.stage, c.at, this.level, this.pace);
      const pSlip = 0.01 + (1 - skill) * 0.08 + Math.max(0, 0.7 - iv) * 0.1;
      const slip = this.rnd() < pSlip;
      const at = slip
        ? Math.min(c.close - 0.01, c.at - iv * 0.2 + this.rnd() * iv * 0.3)
        : Number.POSITIVE_INFINITY;
      plan = { cue: c.i, at, dir: c.dir };
      this.cpuPlans.set(p.id, plan);
    }
    if (this.t >= plan.at) {
      this.cpuPlans.delete(p.id);
      this.press(p.id, plan.dir, Math.max(c.show, plan.at));
    } else if (this.t > c.close) {
      this.cpuPlans.delete(p.id);
      this.passStop(p, c);
    }
  }

  private firstOfGroup(group: number): number {
    const c = this.cues.find((x) => x.group === group);
    return c ? c.i : 0;
  }

  private checkLate(): void {
    for (const p of this.alive()) {
      const c = this.cues[p.next];
      if (!c || this.t <= c.close + this.grace) continue;
      // Nothing pressed on a "JANGAN!" cue: that was right.
      if (c.kind === 'stop') this.passStop(p, c);
      else this.fall(p, 'late', c.close);
    }
  }

  private checkClock(): void {
    const level = speedLevelOf(this.speed);
    if (level > this.speedLevel) {
      this.speedLevel = level;
      this.events.push({ k: 'speed', level });
    }
    const left = Math.ceil(TIMING.babak - this.t);
    if (left <= 5 && left >= 1 && left !== this.lastSecond) {
      this.lastSecond = left;
      this.events.push({ k: 'second', left });
    }
    const alive = this.alive().length;
    if (alive === 0 && this.contestants().length > 0) {
      if (this.allDownAt === null) this.allDownAt = this.t;
      if (this.t - this.allDownAt >= TIMING.allDown) this.endBabak();
      return;
    }
    if (this.t >= TIMING.babak) this.endBabak();
  }

  private fall(p: Walker, why: FallWhy, at: number): void {
    if (p.fallen) return;
    p.fallen = true;
    p.fellAt = at;
    p.why = why;
    p.streak = 0;
    p.stats.falls++;
    const best = p.stats.best;
    p.prevBest = best;
    const record = best > 0 && p.step > best;
    p.stats.best = Math.max(best, p.step);
    this.noteRecord(p);
    this.cpuPlans.delete(p.id);
    this.events.push({ k: 'fall', id: p.id, why, step: p.step, best, record });
  }

  private noteRecord(p: Walker): void {
    if (p.step > 0 && (!this.record || p.step > this.record.steps))
      this.record = { id: p.id, name: p.name, steps: p.step };
  }

  private endBabak(): void {
    const survivors: number[] = [];
    const points = new Map<number, number>();
    const mult = this.isFinal ? 2 : 1;
    for (const p of this.contestants()) {
      if (!p.fallen) {
        survivors.push(p.id);
        p.stats.survived++;
        p.babakPoints += POINTS.survive * mult;
        p.stats.best = Math.max(p.stats.best, p.step);
        this.noteRecord(p);
      }
      points.set(p.id, p.babakPoints);
      p.total += p.babakPoints;
    }
    for (const p of this.players) {
      while (p.rounds.length < this.babak) p.rounds.push(0);
      p.rounds[this.babak] = points.get(p.id) ?? 0;
    }
    this.setPhase('end');
    this.events.push({ k: 'babakEnd', points, survivors });
  }
}
