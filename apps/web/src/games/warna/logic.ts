/**
 * Petualangan Warna session (pure): the Host picks a world, then a level of it (levels open in
 * order: a level is open once the one before it was finished or skipped on this screen), then
 * the group plays it. After every level the Host chooses (owner 2026-11-23, no fixed number of
 * levels any more): on to the next level (also by itself after NEXT_S), another level from the
 * map, or Selesai for the result. Each stage builds a fresh World from the people
 * connected at its start (two characters for someone playing alone, swapped with TUKAR), scores
 * up to three stars and adds every character's deeds to its owner's tally for the awards.
 *
 * Help (owner 2026-11-22): staged hints (first a pointer at the next thing to use, then its
 * path), a hint button that pulses after HINT_IDLE_S without progress, and the Host may skip a
 * stage after SKIP_AFTER_S.
 *
 * Phases: select (world → level) → intro → play → clear → next → (intro of the next level |
 * select | done).
 *
 * Difficulty (PRD 6.6, `WarnaConfig`): Santai is the original game. Seru adds seconds to the
 * stage clock for every fall, costs a star for using a hint, lays the helper plank later and hides
 * one gem per colour (permata gaib) whose place only a teammate's phone knows. Gila adds more
 * seconds per fall, a tighter time star, no hints, no helper plank and two hidden gems per colour.
 */
import { type Fruit, type Look, lookOfFruit } from '@hoorah/protocol';
import { byLevel, type Level as Difficulty, LEVEL_DEFAULT } from '../common/level';
import {
  BIOMES,
  type BiomeId,
  biomeOf,
  COLS,
  type HintTarget,
  LEVELS,
  type Level,
  ROWS,
  type Slot,
} from './levels';
import { type CharSpec, type CharStats, TUNE, World, type WorldEvent } from './world';

export const INTRO_S = 3.2;
export const CLEAR_S = 5.5;
/** The Host's choice after a level: the next level starts by itself after this long. */
export const NEXT_S = 10;
/** A restart vote stays open this long (solo: the second tap must come within it). */
export const VOTE_S = 6;
export const VOTE_SOLO_S = 3;
/** The hint button pulses after this long without progress. */
export const HINT_IDLE_S = 45;
/** A hint stays on screen this long after a press. */
export const HINT_SHOW_S = 12;
/** The Host may skip a stage after this long in it (Santai and Seru; Gila waits longer). */
export const SKIP_AFTER_S = 180;
/** A time star missed by at most this many seconds counts as "nyaris". */
export const NEAR_S = 3;
/** The main screen warns this long before the time star runs out (Seru and Gila). */
export const PAR_WARN_S = 15;

/** The numbers a difficulty changes (Santai = the original game). */
export interface WarnaConfig {
  difficulty: Difficulty;
  /** Seconds added to the stage clock for every fall. */
  fallPenaltyS: number;
  /** Share of a stage's par that earns the time star. */
  parScale: number;
  /** free: as before; cost: a hint takes one star of this stage; off: no hints. */
  hints: 'free' | 'cost' | 'off';
  /** Falls into one pool before the helper plank appears (0 = never). */
  assistDeaths: number;
  /** Gems per colour hidden as permata gaib. */
  hiddenPerSlot: number;
  skipAfterS: number;
}

export function warnaConfig(difficulty: Difficulty): WarnaConfig {
  return byLevel<WarnaConfig>(difficulty, {
    santai: {
      difficulty,
      fallPenaltyS: 0,
      parScale: 1,
      hints: 'free',
      assistDeaths: TUNE.assistDeaths,
      hiddenPerSlot: 0,
      skipAfterS: SKIP_AFTER_S,
    },
    seru: {
      difficulty,
      fallPenaltyS: 3,
      parScale: 1,
      hints: 'cost',
      assistDeaths: 6,
      hiddenPerSlot: 1,
      skipAfterS: SKIP_AFTER_S,
    },
    gila: {
      difficulty,
      fallPenaltyS: 5,
      parScale: 0.85,
      hints: 'off',
      assistDeaths: 0,
      hiddenPerSlot: 2,
      skipAfterS: 240,
    },
  });
}

/** Seconds for the time star of `level` at a difficulty (whole seconds, as the screen shows). */
export function parOf(level: Level, cfg: WarnaConfig): number {
  return Math.round(level.par * cfg.parScale);
}

/** Where a tile lies on the map, in words a teammate can pass on ("kanan atas"). */
export type Zone = { h: 'kiri' | 'tengah' | 'kanan'; v: 'atas' | 'tengah' | 'bawah' };

export function zoneOf(x: number, y: number): Zone {
  const h = x < COLS / 3 ? 'kiri' : x < (2 * COLS) / 3 ? 'tengah' : 'kanan';
  const v = y < ROWS / 3 ? 'atas' : y < (2 * ROWS) / 3 ? 'tengah' : 'bawah';
  return { h, v };
}

/** A hidden gem as one phone whispers it: the colour it belongs to and where it lies. */
export interface Whisper {
  gem: number;
  slot: Slot;
  zone: Zone;
}

export type Phase = 'select' | 'intro' | 'play' | 'clear' | 'next' | 'done';
export type PickStep = 'world' | 'level';

/** Best stars per stage id on this screen; present = finished (0 = skipped). */
export type Progress = Record<string, number>;

/** What the current hint points at (tile coordinates of the target's centre). */
export interface HintInfo {
  target: HintTarget;
  kind: 'box' | 'plate' | 'lever' | 'exit';
  x: number;
  y: number;
  /** 1: pointer and one line; 2: also the path from the nearest character. */
  level: 1 | 2;
  from: { x: number; y: number } | null;
}

/** Whether a stage can be picked: the first of its world, or the one before it is finished. */
export function isOpen(lv: Level, progress: Progress): boolean {
  if (lv.number <= 1) return true;
  const prev = biomeOf(lv.biome).levels[lv.number - 2];
  return prev !== undefined && progress[prev.id] !== undefined;
}

/** Without Hoorah Pass (owner 2026-11-23) only the first stages of Hutan can be played. */
export const FREE_WORLD: BiomeId = 'hutan';
export const FREE_LEVELS = 5;

/** A stage that needs Hoorah Pass on a free main screen (`limited`); nothing is locked otherwise. */
export function needsPass(lv: Level, limited: boolean): boolean {
  return limited && !(lv.biome === FREE_WORLD && lv.number <= FREE_LEVELS);
}

/** A world with no stage open on a free main screen. */
export function worldNeedsPass(world: BiomeId, limited: boolean): boolean {
  return limited && biomeOf(world).levels.every((lv) => needsPass(lv, limited));
}

/** Whether a stage can be played now: open by progress and not behind Hoorah Pass. */
export function canPlayLevel(lv: Level, progress: Progress, limited: boolean): boolean {
  return isOpen(lv, progress) && !needsPass(lv, limited);
}

/** The stage a world opens on: the first open stage not finished yet, else its last open one. */
export function resumeLevel(world: BiomeId, progress: Progress, limited = false): Level | undefined {
  const levels = biomeOf(world).levels;
  let last: Level | undefined;
  for (const lv of levels) {
    if (!canPlayLevel(lv, progress, limited)) break;
    last = lv;
    if (progress[lv.id] === undefined) return lv;
  }
  return last;
}

/** The level after `lv` in its world, unless there is none or it needs Hoorah Pass. */
export function nextLevelOf(lv: Level, limited: boolean): Level | undefined {
  const next = biomeOf(lv.biome).levels[lv.number];
  return next && !needsPass(next, limited) ? next : undefined;
}

/** The level after `lv` exists but needs Hoorah Pass (a free main screen at the end of its stages). */
export function nextNeedsPassOf(lv: Level, limited: boolean): boolean {
  const next = biomeOf(lv.biome).levels[lv.number];
  return next !== undefined && needsPass(next, limited);
}

/** Stars earned in a world and the most it can give. */
export function worldStars(world: BiomeId, progress: Progress): { got: number; of: number } {
  const levels = biomeOf(world).levels;
  return { got: levels.reduce((n, lv) => n + (progress[lv.id] ?? 0), 0), of: levels.length * 3 };
}

/** Solo: the second character wears another fruit so the two are easy to tell apart. */
export function secondFruit(f: Fruit | undefined): Fruit {
  return f === 'semangka' ? 'nanas' : 'semangka';
}

/** Solo: the second character is another cast member so the two are easy to tell apart. */
export function secondLook(look: Look | undefined): Look {
  const first = lookOfFruit('semangka');
  return look?.c === first.c ? lookOfFruit('nanas') : first;
}

export interface Person {
  id: number;
  name: string;
  fruit: Fruit;
  look: Look;
  color: string;
  connected: boolean;
}

export interface StageScore {
  level: string;
  stars: number;
  /** Stage clock including fall seconds. */
  time: number;
  /** Seconds added for falls (Seru/Gila). */
  penalty: number;
  /** Seconds for the time star. */
  par: number;
  /** A hint cost a star (Seru). */
  hinted: boolean;
  /** The time star was missed by at most NEAR_S. */
  near: boolean;
  gems: number;
  gemTotal: number;
  starClear: boolean;
  starGems: boolean;
  starTime: boolean;
  skipped: boolean;
}

export type MatchEvent =
  | { type: 'phase'; phase: Phase }
  | { type: 'stage'; index: number }
  | { type: 'vote'; votes: number; need: number }
  | { type: 'voteEnd' }
  | { type: 'restart' }
  | { type: 'swap'; owner: number; key: number }
  | { type: 'ping'; key: number }
  | { type: 'hint'; level: 1 | 2 }
  | { type: 'parWarn' }
  | { type: 'skip' }
  | { type: 'world'; e: WorldEvent };

export interface Tally extends CharStats {
  id: number;
}

function emptyTally(id: number): Tally {
  return { id, jumps: 0, deaths: 0, gems: 0, pushed: 0, helped: 0, firstIn: 0 };
}

/**
 * Stars of a finished stage. `time` already holds the fall seconds (`penalty`); a hint on Seru
 * takes one star (never the clear star).
 */
export function scoreStage(
  level: Level,
  time: number,
  gems: number,
  gemTotal: number,
  opts: { par?: number; penalty?: number; hinted?: boolean } = {},
): StageScore {
  const par = opts.par ?? level.par;
  const starGems = gemTotal === 0 || gems >= gemTotal;
  const starTime = time <= par;
  const hinted = opts.hinted === true;
  return {
    level: level.id,
    stars: Math.max(1, 1 + (starGems ? 1 : 0) + (starTime ? 1 : 0) - (hinted ? 1 : 0)),
    time,
    penalty: opts.penalty ?? 0,
    par,
    hinted,
    near: !starTime && time - par <= NEAR_S,
    gems,
    gemTotal,
    starClear: true,
    starGems,
    starTime,
    skipped: false,
  };
}

function skippedScore(level: Level, time: number, gemTotal: number): StageScore {
  return {
    level: level.id,
    stars: 0,
    time,
    penalty: 0,
    par: level.par,
    hinted: false,
    near: false,
    gems: 0,
    gemTotal,
    starClear: false,
    starGems: false,
    starTime: false,
    skipped: true,
  };
}

/** Votes needed to restart a stage: two people agree in a group (half the group when bigger). */
export function votesNeeded(people: number): number {
  return people <= 1 ? 1 : Math.max(2, Math.ceil(people / 2));
}

export class WarnaMatch {
  phase: Phase = 'select';
  pickStep: PickStep = 'world';
  /** World highlighted in the picker. */
  world: BiomeId = 'hutan';
  /** Level index (into LEVELS) highlighted in the picker. */
  pick = 0;
  /** Best stars per stage on this screen (updated as stages are finished). */
  readonly progress: Progress;
  /** Levels of this session, in play order (grows as the group plays on). */
  order: number[] = [];
  stage = 0;
  sim: World | null = null;
  /** People in the current stage (owners of characters). */
  cast: Person[] = [];
  solo = false;
  /** Solo: which of the two characters the person steers. */
  steer: 0 | 1 = 0;
  phaseT = 0;
  playT = 0;
  readonly scores: StageScore[] = [];
  readonly tallies = new Map<number, Tally>();
  votes = new Set<number>();
  voteLeft = 0;
  readonly cfg: WarnaConfig;
  /** Seconds added for falls in this stage. */
  penalty = 0;
  /** A hint was used in this stage (costs a star on Seru). */
  hinted = false;
  private parWarned = false;
  /** Hint stage shown (0 = none), when it was asked for, and the step it was for. */
  hintLevel: 0 | 1 | 2 = 0;
  private hintAt = 0;
  private hintStep = -1;
  /** Last time anything moved the stage forward (gem, switch, door, box, exit). */
  lastProgress = 0;
  private readonly chEver = new Set<number>();
  private readonly boxMoved = new Set<number>();
  private people: Person[] = [];
  private events: MatchEvent[] = [];
  /** Last stick per person, re-applied when the solo steer swaps. */
  private readonly sticks = new Map<number, { x: number; jump: boolean }>();

  /**
   * @param limited free main screen: only the first Hutan stages can be picked (missing setting =
   *   everything open).
   */
  constructor(
    progress: Progress = {},
    readonly limited = false,
    difficulty: Difficulty = LEVEL_DEFAULT,
  ) {
    this.cfg = warnaConfig(difficulty);
    this.progress = { ...progress };
    const first = resumeLevel('hutan', this.progress, limited);
    if (first) this.pick = first.index;
  }

  get level(): Level {
    return LEVELS[this.order[this.stage] ?? this.pick] ?? LEVELS[0]!;
  }

  get difficulty(): Difficulty {
    return this.cfg.difficulty;
  }

  /** The stage clock as it counts for the time star: play time plus fall seconds. */
  get clockT(): number {
    return this.playT + this.penalty;
  }

  /** Seconds for the time star of the current stage. */
  get par(): number {
    return parOf(this.level, this.cfg);
  }

  /** 3-star stages in a row at the end of this session so far. */
  streak(): number {
    let n = 0;
    for (let i = this.scores.length - 1; i >= 0 && this.scores[i]!.stars === 3; i--) n++;
    return n;
  }

  /**
   * Permata gaib a person's phone whispers: hidden gems of another colour, told to the teammate
   * steering the next colour round (a lone player sees all of them).
   */
  whispers(owner: number): Whisper[] {
    const w = this.sim;
    if (!w || this.phase !== 'play') return [];
    const out: Whisper[] = [];
    w.gems.forEach((g, i) => {
      if (!g.hidden || g.taken) return;
      if (!this.solo) {
        const teller = w.chars.find((c) => c.slot === (g.slot + 1) % w.colors) ?? w.chars[0];
        if (teller?.owner !== owner || w.chars.some((c) => c.slot === g.slot && c.owner === owner)) return;
      } else if (!this.inCast(owner)) return;
      out.push({ gem: i, slot: g.slot, zone: zoneOf(g.x, g.y) });
    });
    return out;
  }

  private worldOpts(): { solo: boolean; assistDeaths: number; hiddenPerSlot: number } {
    return { solo: this.solo, assistDeaths: this.cfg.assistDeaths, hiddenPerSlot: this.cfg.hiddenPerSlot };
  }

  setPeople(people: readonly Person[]): void {
    this.people = people.map((p) => ({ ...p }));
    for (const p of this.people) if (!this.tallies.has(p.id)) this.tallies.set(p.id, emptyTally(p.id));
    const w = this.sim;
    if (!w) return;
    for (const c of w.chars) {
      const p = this.people.find((x) => x.id === c.owner);
      w.setActive(c.key, Boolean(p?.connected));
      if (!p?.connected) w.setInput(c.key, 0, false);
    }
    this.cast = this.cast.map((c) => this.people.find((p) => p.id === c.id) ?? { ...c, connected: false });
  }

  connected(): Person[] {
    return this.people.filter((p) => p.connected);
  }

  drainEvents(): MatchEvent[] {
    const out = this.events;
    this.events = [];
    return out;
  }

  /* ------------------------------------------------------------------ picker */

  pickWorld(id: string): boolean {
    if (this.phase !== 'select' || this.pickStep !== 'world') return false;
    const b = BIOMES.find((x) => x.id === id);
    if (!b?.ready || worldNeedsPass(b.id, this.limited)) return false;
    this.world = b.id;
    return true;
  }

  /** World chosen: show its stages, the next unfinished one highlighted. */
  toLevels(): boolean {
    if (this.phase !== 'select' || this.pickStep !== 'world') return false;
    const lv = resumeLevel(this.world, this.progress, this.limited);
    if (!lv) return false;
    this.pick = lv.index;
    this.pickStep = 'level';
    return true;
  }

  toWorlds(): boolean {
    if (this.phase !== 'select' || this.pickStep !== 'level') return false;
    this.pickStep = 'world';
    return true;
  }

  pickLevel(id: string): boolean {
    if (this.phase !== 'select' || this.pickStep !== 'level') return false;
    const lv = LEVELS.find((l) => l.id === id);
    if (!lv || lv.biome !== this.world || !canPlayLevel(lv, this.progress, this.limited)) return false;
    this.pick = lv.index;
    return true;
  }

  /** The level picked on the map starts; the session keeps its earlier levels and stars. */
  start(): void {
    if (this.phase !== 'select' || this.pickStep !== 'level') return;
    const first = LEVELS[this.pick];
    if (!first || !canPlayLevel(first, this.progress, this.limited)) return;
    this.order.push(first.index);
    this.stage = this.order.length - 1;
    this.beginStage();
  }

  /** The level after the current one in its world, if there is one (it is open once this is done). */
  nextLevel(): Level | undefined {
    return nextLevelOf(this.level, this.limited);
  }

  /** The next level exists but needs Hoorah Pass (a free main screen at the end of its stages). */
  nextNeedsPass(): boolean {
    return nextNeedsPassOf(this.level, this.limited);
  }

  /** Seconds left before the next level starts by itself (0 when there is no next level). */
  nextLeft(): number {
    return this.phase === 'next' && this.nextLevel() ? Math.max(0, NEXT_S - this.phaseT) : 0;
  }

  /** After a level: the Host plays on with the next one. */
  playNext(): boolean {
    if (this.phase !== 'next') return false;
    const lv = this.nextLevel();
    if (!lv) return false;
    this.order.push(lv.index);
    this.stage = this.order.length - 1;
    this.beginStage();
    return true;
  }

  /** After a level: back to the map of this world, the next unfinished level highlighted. */
  toMap(): boolean {
    if (this.phase !== 'next') return false;
    this.world = this.level.biome;
    const lv = resumeLevel(this.world, this.progress, this.limited) ?? this.level;
    this.pick = lv.index;
    this.pickStep = 'level';
    this.setPhase('select');
    return true;
  }

  /** After a level: the session ends (the result counts every level played). */
  finish(): boolean {
    if (this.phase !== 'next' && this.phase !== 'select') return false;
    if (this.scores.length === 0) return false;
    this.setPhase('done');
    return true;
  }

  private setPhase(p: Phase): void {
    this.phase = p;
    this.phaseT = 0;
    this.events.push({ type: 'phase', phase: p });
  }

  private beginStage(): void {
    const here = this.connected();
    this.cast = here.length ? here : this.people.slice(0, 1);
    this.solo = this.cast.length === 1;
    this.steer = 0;
    const specs: CharSpec[] = this.solo
      ? [
          { owner: this.cast[0]!.id, sub: 0 },
          { owner: this.cast[0]!.id, sub: 1 },
        ]
      : this.cast.map((p) => ({ owner: p.id, sub: 0 as const }));
    this.sim = new World(this.level, specs, this.worldOpts());
    this.playT = 0;
    this.resetHelp();
    this.clearVote();
    this.events.push({ type: 'stage', index: this.stage });
    this.setPhase('intro');
  }

  /* ------------------------------------------------------------------ input */

  /** Character steered by a person right now (solo: the active one of two). */
  charOf(owner: number): number {
    const w = this.sim;
    if (!w) return -1;
    const c = w.chars.find((ch) => ch.owner === owner && (!this.solo || ch.sub === this.steer));
    return c ? c.key : -1;
  }

  setStick(owner: number, x: number, jump: boolean): void {
    this.sticks.set(owner, { x, jump });
    if (this.phase !== 'play' || !this.sim) return;
    const key = this.charOf(owner);
    if (key >= 0) this.sim.setInput(key, x, jump);
  }

  swap(owner: number): void {
    const w = this.sim;
    if (!this.solo || !w || this.phase !== 'play' || this.cast[0]?.id !== owner) return;
    const from = this.charOf(owner);
    if (from >= 0) w.setInput(from, 0, false);
    this.steer = this.steer === 0 ? 1 : 0;
    const to = this.charOf(owner);
    const s = this.sticks.get(owner);
    // The held jump is not carried over: the new character would hop by itself.
    if (to >= 0) w.setInput(to, s?.x ?? 0, false);
    this.events.push({ type: 'swap', owner, key: to });
  }

  ping(owner: number): void {
    const key = this.charOf(owner);
    if (this.phase !== 'play' || key < 0 || !this.sim) return;
    this.sim.ping(key);
    this.events.push({ type: 'ping', key });
  }

  /** A press of ULANG. */
  restart(owner: number): void {
    if (this.phase !== 'play' || !this.cast.some((p) => p.id === owner)) return;
    const people = this.cast.filter((p) => p.connected).length || 1;
    const need = votesNeeded(people);
    if (this.voteLeft <= 0) {
      this.votes = new Set([owner]);
      this.voteLeft = people <= 1 ? VOTE_SOLO_S : VOTE_S;
      // A lone player confirms with a second tap; in a group one vote may already be enough.
      if (people > 1 && this.votes.size >= need) {
        this.doRestart();
        return;
      }
      this.events.push({ type: 'vote', votes: this.votes.size, need: people <= 1 ? 2 : need });
      return;
    }
    if (people <= 1) {
      if (this.votes.has(owner)) this.doRestart();
      return;
    }
    if (this.votes.has(owner)) return;
    this.votes.add(owner);
    if (this.votes.size >= need) this.doRestart();
    else this.events.push({ type: 'vote', votes: this.votes.size, need });
  }

  voteNeed(): number {
    const people = this.cast.filter((p) => p.connected).length || 1;
    return people <= 1 ? 2 : votesNeeded(people);
  }

  private clearVote(): void {
    if (this.voteLeft > 0) this.events.push({ type: 'voteEnd' });
    this.votes = new Set();
    this.voteLeft = 0;
  }

  private doRestart(): void {
    this.clearVote();
    this.events.push({ type: 'restart' });
    // Tallies keep what happened before the restart: effort still counts for the awards.
    this.addTallies();
    this.beginStageSame();
  }

  private beginStageSame(): void {
    const specs: CharSpec[] = this.sim
      ? this.sim.chars.map((c) => ({ owner: c.owner, sub: c.sub }))
      : this.cast.map((p) => ({ owner: p.id, sub: 0 as const }));
    this.sim = new World(this.level, specs, this.worldOpts());
    for (const c of this.sim.chars) {
      const p = this.people.find((x) => x.id === c.owner);
      this.sim.setActive(c.key, Boolean(p?.connected));
    }
    this.steer = 0;
    this.playT = 0;
    this.resetHelp();
    this.setPhase('play');
  }

  private resetHelp(): void {
    this.penalty = 0;
    this.hinted = false;
    this.parWarned = false;
    this.hintLevel = 0;
    this.hintAt = 0;
    this.hintStep = -1;
    this.lastProgress = 0;
    this.chEver.clear();
    this.boxMoved.clear();
  }

  /* ------------------------------------------------------------------ help */

  /** A press of the hint button: pointer first, then the path. */
  hint(owner: number): void {
    if (this.phase !== 'play' || !this.inCast(owner) || !this.hintsOn()) return;
    if (this.cfg.hints === 'cost') this.hinted = true;
    const step = this.hintStepIndex();
    if (step !== this.hintStep) this.hintLevel = 0;
    this.hintStep = step;
    this.hintLevel = this.hintLevel >= 2 ? 2 : ((this.hintLevel + 1) as 1 | 2);
    this.hintAt = this.playT;
    this.events.push({ type: 'hint', level: this.hintLevel });
  }

  /** The hint button should draw attention (nothing moved forward for a while). */
  hintPulse(): boolean {
    return this.hintsOn() && this.phase === 'play' && this.playT - this.lastProgress >= HINT_IDLE_S;
  }

  /** Hints exist at this difficulty (none on Gila). */
  hintsOn(): boolean {
    return this.cfg.hints !== 'off';
  }

  canSkip(): boolean {
    return this.phase === 'play' && this.playT >= this.cfg.skipAfterS;
  }

  /** Seconds left for the time star while it is about to run out (Seru/Gila), else null. */
  parLeft(): number | null {
    if (this.phase !== 'play' || this.cfg.difficulty === 'santai') return null;
    const left = this.par - this.clockT;
    return left > 0 && left <= PAR_WARN_S ? left : null;
  }

  /** The Host gives up on this stage: no stars, but the next one opens. */
  skip(): boolean {
    if (!this.canSkip() || !this.sim) return false;
    const total = this.sim.gems.length;
    this.scores.push(skippedScore(this.level, this.playT, total));
    this.record(this.level.id, 0);
    this.addTallies();
    this.clearVote();
    this.events.push({ type: 'skip' });
    this.setPhase('clear');
    return true;
  }

  private record(id: string, stars: number): void {
    this.progress[id] = Math.max(this.progress[id] ?? 0, stars);
  }

  /** Index into the stage's hint order of the first step not done yet. */
  private hintStepIndex(): number {
    const lv = this.level;
    for (let i = 0; i < lv.hints.length; i++) {
      const t = lv.hints[i]!;
      if (t === 'exit') return i;
      if (t === 'box') {
        if (lv.boxes.some((_, b) => !this.boxMoved.has(b))) return i;
        continue;
      }
      const ch = Number(t.slice(2));
      if (!this.chEver.has(ch) && (lv.plates.some((p) => p.ch === ch) || lv.levers.some((l) => l.ch === ch)))
        return i;
    }
    return lv.hints.length - 1;
  }

  /** The hint on screen right now, or null. */
  currentHint(): HintInfo | null {
    const w = this.sim;
    if (this.phase !== 'play' || !w || this.hintLevel === 0) return null;
    const step = this.hintStepIndex();
    if (step !== this.hintStep || this.playT - this.hintAt > HINT_SHOW_S) return null;
    const lv = this.level;
    const target = lv.hints[step] ?? 'exit';
    const live = w.chars.filter((c) => !c.dead && c.active);
    const cx = live.length ? live.reduce((n, c) => n + c.x, 0) / live.length : 2;
    const cy = live.length ? live.reduce((n, c) => n + c.y, 0) / live.length : 14;
    const near = <T extends { x: number; y: number }>(list: readonly T[]): T | undefined =>
      list.reduce<T | undefined>(
        (best, p) =>
          !best || Math.hypot(p.x - cx, p.y - cy) < Math.hypot(best.x - cx, best.y - cy) ? p : best,
        undefined,
      );
    let kind: HintInfo['kind'] = 'exit';
    let x = 0;
    let y = 0;
    if (target === 'box') {
      const b = w.boxes.find((_, i) => !this.boxMoved.has(i)) ?? w.boxes[0];
      if (!b) return null;
      kind = 'box';
      x = b.x + b.w / 2;
      y = b.y + b.h / 2;
    } else if (target === 'exit') {
      const e = near(lv.exits);
      if (!e) return null;
      x = e.x + 0.5;
      y = e.y;
    } else {
      const ch = Number(target.slice(2));
      const p = near([...lv.plates.filter((q) => q.ch === ch), ...lv.levers.filter((q) => q.ch === ch)]);
      if (!p) return null;
      kind = lv.plates.includes(p as (typeof lv.plates)[number]) ? 'plate' : 'lever';
      x = p.x + 0.5;
      y = p.y + 0.5;
    }
    const from = near(live.map((c) => ({ x: c.x + TUNE.charW / 2, y: c.y + TUNE.charH / 2 })));
    return { target, kind, x, y, level: this.hintLevel, from: from ?? null };
  }

  /** Notes what moved the stage forward (for the hint pulse and the hint steps). */
  private watch(e: WorldEvent): void {
    switch (e.type) {
      case 'gem':
      case 'checkpoint':
      case 'lever':
      case 'push':
      case 'exit':
        this.lastProgress = this.playT;
        return;
      case 'plate':
      case 'door':
        if ((e.type === 'plate' && e.on) || (e.type === 'door' && e.open)) this.lastProgress = this.playT;
        return;
      default:
        return;
    }
  }

  private trackSteps(): void {
    const w = this.sim;
    if (!w) return;
    for (const [ch, on] of w.active) if (on) this.chEver.add(ch);
    this.level.boxes.forEach((b, i) => {
      const now = w.boxes[i];
      if (now && Math.abs(now.x - b.x) >= 0.8) this.boxMoved.add(i);
    });
  }

  /* ------------------------------------------------------------------ time */

  update(dt: number): void {
    const step = Math.max(0, Math.min(dt, 0.25));
    this.phaseT += step;
    switch (this.phase) {
      case 'intro':
        if (this.phaseT >= INTRO_S) {
          this.setPhase('play');
          this.applySticks();
        }
        return;
      case 'play': {
        const w = this.sim;
        if (!w) return;
        this.playT += step;
        if (this.voteLeft > 0) {
          this.voteLeft -= step;
          if (this.voteLeft <= 0) this.clearVote();
        }
        w.update(step);
        this.trackSteps();
        for (const e of w.drainEvents()) {
          this.watch(e);
          if (e.type === 'die') this.penalty += this.cfg.fallPenaltyS;
          this.events.push({ type: 'world', e });
          if (e.type === 'clear') this.finishStage();
        }
        if (!this.parWarned && this.phase === 'play' && this.parLeft() !== null) {
          this.parWarned = true;
          this.events.push({ type: 'parWarn' });
        }
        return;
      }
      case 'clear':
        if (this.phaseT >= CLEAR_S) this.setPhase('next');
        return;
      case 'next':
        // Nobody chose: play on (the last level of a world waits for the Host instead).
        if (this.phaseT >= NEXT_S && this.nextLevel()) this.playNext();
        return;
      default:
        return;
    }
  }

  private applySticks(): void {
    for (const [owner, s] of this.sticks) {
      const key = this.charOf(owner);
      if (key >= 0) this.sim?.setInput(key, s.x, false);
    }
  }

  private addTallies(): void {
    const w = this.sim;
    if (!w) return;
    for (const c of w.chars) {
      const t = this.tallies.get(c.owner) ?? emptyTally(c.owner);
      t.jumps += c.stats.jumps;
      t.deaths += c.stats.deaths;
      t.gems += c.stats.gems;
      t.pushed += c.stats.pushed;
      t.helped += c.stats.helped;
      t.firstIn += c.stats.firstIn;
      this.tallies.set(c.owner, t);
      c.stats = { jumps: 0, deaths: 0, gems: 0, pushed: 0, helped: 0, firstIn: 0 };
    }
  }

  private finishStage(): void {
    const w = this.sim;
    if (!w || this.phase !== 'play') return;
    const g = w.allGems();
    const score = scoreStage(this.level, this.clockT, g.taken, g.total, {
      par: this.par,
      penalty: this.penalty,
      hinted: this.hinted,
    });
    this.scores.push(score);
    this.record(this.level.id, score.stars);
    this.addTallies();
    this.clearVote();
    this.setPhase('clear');
  }

  /* ------------------------------------------------------------------ read-outs */

  lastScore(): StageScore | undefined {
    return this.scores[this.scores.length - 1];
  }

  totalStars(): number {
    return this.scores.reduce((s, x) => s + x.stars, 0);
  }

  maxStars(): number {
    return this.scores.length * 3;
  }

  /** Colour of a person's steered character (solo: the active one). */
  slotOf(owner: number): Slot | null {
    const key = this.charOf(owner);
    const c = key >= 0 ? this.sim?.chars[key] : undefined;
    return c ? c.slot : null;
  }

  inCast(owner: number): boolean {
    return this.cast.some((p) => p.id === owner);
  }

  person(id: number): Person | undefined {
    return this.people.find((p) => p.id === id);
  }
}
