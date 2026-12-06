/**
 * Kompak Gak? game logic. Pure and deterministic: no DOM, no timers, no randomness except the
 * seeded prompt draw. Every method takes explicit server-time values (`now`, `at`), so the whole
 * match can be replayed in tests.
 *
 * There are no right answers. With 3+ players a round pays everyone in the largest group (all
 * tied largest groups pay); someone alone on an option never scores; a unanimous room earns a
 * bonus. With exactly 2 players the round is co-op ("sehati"): both pick the same option and
 * both score, and the match tracks a "persen kompak" meter.
 *
 * Time model (same as Kuis Nusantara): "game time" is server time minus every paused interval.
 * Phase timers run on game time, so they freeze while the match is held (shell pause or nobody
 * connected). Phone press stamps are mapped onto game time too.
 */

import type { GameAward, GameResult } from '@hoorah/sdk';
import { byLevel, LEVEL_DEFAULT, type Level } from '../common/level';
import { PROMPTS, type Prompt } from './prompts';
import { formatSeconds, STR } from './strings';

export const TIMING = {
  /** Title card before the first prompt. */
  startMs: 3200,
  /** Category flash before each prompt (longer when it announces a twist or a new act). */
  introMs: 1300,
  bannerIntroMs: 2600,
  /** Longest answer window (Santai, and the warm-up of Seru). Each level shrinks it: `RULES`. */
  questionMs: 15_000,
  /** Bet rounds: how long the phones offer the secret bet before the prompt appears. */
  betMs: 6000,
  /** Short beat after the last bet locks in, before the prompt. */
  betSettleMs: 600,
  /** After the deadline the phase stays open this long so in-flight answers can still land. */
  closeGraceMs: 500,
  /** Short beat after the last lock-in before the reveal. */
  allAnsweredMs: 800,
  revealMs: 6200,
  finalMs: 4500,
  earlyToleranceMs: 200,
  lateToleranceMs: 300,
  cueFromSec: 5,
} as const;

export const SCORING = {
  /** Value of a round in the first half; later rounds are worth more (`roundValue`). */
  value: 100,
  /** In the largest group (3+ players), at the base value. */
  kompak: 100,
  /** Extra when every participant picked the same option (3+ players). */
  unanimous: 50,
  /** Both picked the same option (2 players). */
  sehati: 100,
  /** Extra for the only one on an option in a "Beda Sendiri" round (3+ players). */
  lone: 50,
} as const;

/** Secret bet of a bet round: Aman ×1, Yakin ×2, Nekat ×3. Everyone else plays ×1. */
export type Bet = 1 | 2 | 3;
export const BETS: readonly Bet[] = [1, 2, 3];

export function isBet(v: unknown): v is Bet {
  return v === 1 || v === 2 || v === 3;
}

/** What a level changes (PRD 6.6). Santai is the forgiving feel; Gila punishes every miss. */
export interface KompakRules {
  readonly level: Level;
  /** Answer window of the warm-up prompts, shrinking linearly to `timeEndMs` at the last one. */
  readonly timeStartMs: number;
  readonly timeEndMs: number;
  /**
   * Loss for a pick that does not pay (or no pick), in round values, by bet (index 0 = ×1, the
   * only bet outside the bet rounds).
   */
  readonly loss: readonly [number, number, number];
  /** "Beda Sendiri" rounds in a 12-prompt match (scaled to the match length). */
  readonly beda: number;
}

export const RULES: Readonly<Record<Level, KompakRules>> = {
  santai: { level: 'santai', timeStartMs: 15_000, timeEndMs: 15_000, loss: [0, 0.5, 1], beda: 1 },
  seru: { level: 'seru', timeStartMs: 15_000, timeEndMs: 10_000, loss: [0.2, 1, 2], beda: 2 },
  gila: { level: 'gila', timeStartMs: 12_000, timeEndMs: 7000, loss: [0.4, 1.5, 3], beda: 3 },
};

export function rulesFor(level: Level): KompakRules {
  return byLevel(level, RULES);
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/* ------------------------------------------------------------------ Match curve */

/** Warm-up prompts at the full answer window and base value: about the first 20%. */
export function warmUpCount(total: number): number {
  return Math.max(1, Math.round(total * 0.2));
}

/** First round index of the bet rounds: the last third of the match, at least the final prompt. */
export function betFromFor(total: number): number {
  return Math.max(0, total - Math.max(1, Math.round(total / 3)));
}

/** First round of the second half, where every prompt is worth more. */
export function halfFor(total: number): number {
  return Math.ceil(total / 2);
}

/** Value of a round: 100 in the first half, 150 in the second, double (300) on the final prompt. */
export function roundValue(round: number, total: number): number {
  if (total > 1 && round === total - 1) return 300;
  return round >= halfFor(total) ? 150 : SCORING.value;
}

/** Answer window of a round: full during the warm-up, then shrinking to the level's minimum. */
export function answerWindowMs(rules: KompakRules, round: number, total: number): number {
  const warm = warmUpCount(total);
  const span = total - warm;
  if (round < warm || span <= 0) return rules.timeStartMs;
  const k = Math.min(1, (round - warm + 1) / span);
  const ms = rules.timeStartMs + (rules.timeEndMs - rules.timeStartMs) * k;
  return Math.round(ms / 500) * 500;
}

/**
 * Rounds played as "Beda Sendiri", spread evenly between the warm-up and the final prompt (never
 * the first or the last prompt). Announced on the intro card before the prompt shows.
 */
export function bedaRounds(rules: KompakRules, total: number): number[] {
  const first = warmUpCount(total);
  const last = total - 2;
  const span = last - first + 1;
  if (span <= 0 || rules.beda <= 0) return [];
  const count = Math.min(span, Math.max(1, Math.round((rules.beda * total) / 12)));
  return Array.from({ length: count }, (_, k) => first + Math.floor(((k + 0.5) * span) / count));
}

/** Act changes the main screen announces on the intro card of a round. */
export type Banner = 'faster' | 'value' | 'bets' | 'final';
export const BANNERS: readonly Banner[] = ['faster', 'value', 'bets', 'final'];

export function bannerFor(rules: KompakRules, round: number, total: number): Banner | null {
  if (total > 1 && round === total - 1) return 'final';
  if (round > 0 && round === betFromFor(total)) return 'bets';
  if (round > 0 && round === halfFor(total)) return 'value';
  if (rules.timeEndMs < rules.timeStartMs && round === warmUpCount(total) && round < total) return 'faster';
  return null;
}

/* ------------------------------------------------------------------ Round scoring */

export type RoundMode = 'group' | 'sehati' | 'solo';

/**
 * Per-player result of one round:
 * - kompak: in a largest group (3+ players)
 * - minority: in a group of 2+ that was not the largest
 * - alone: the only one on that option
 * - sehati / apart: 2 players, same / different option
 * - beda: paid in a "Beda Sendiri" round (alone or in a smaller group; 2 players: different picks)
 * - ikut: followed the crowd in a "Beda Sendiri" round (2 players: the same pick)
 * - missed: did not answer in time
 * - solo: fewer than 2 participants, nothing to match
 */
export type OutcomeKind =
  | 'kompak'
  | 'minority'
  | 'alone'
  | 'sehati'
  | 'apart'
  | 'beda'
  | 'ikut'
  | 'missed'
  | 'solo';

export interface RoundOutcome {
  playerId: number;
  option: number | null;
  timeMs: number | null;
  kind: OutcomeKind;
  /** Points of the round (negative = lost), bet included. */
  points: number;
  /** Bonus part of `points` (unanimous, or alone in a "Beda Sendiri" round). */
  bonus: number;
  bet: Bet;
}

export interface RoundScore {
  mode: RoundMode;
  /** "Beda Sendiri": the lone and minority picks paid instead of the largest group. */
  beda: boolean;
  /** Pickers per option. */
  counts: number[];
  /** Options that scored (largest groups, the shared sehati pick, or the beda picks). */
  winners: number[];
  unanimous: boolean;
  outcomes: RoundOutcome[];
}

export interface RoundSetup {
  /** Round value (100, 150, final 300). */
  value: number;
  beda: boolean;
  /** Secret bets by player; ×1 when missing. */
  bets: ReadonlyMap<number, Bet>;
  /** Level loss in round values by bet (see `KompakRules.loss`). */
  loss: readonly number[];
}

const NO_BETS: ReadonlyMap<number, Bet> = new Map();
const DEFAULT_SETUP: RoundSetup = { value: SCORING.value, beda: false, bets: NO_BETS, loss: [0, 0, 0] };

/**
 * Score one round from the participants' picks (`null` = no answer). Pure; order of outcomes
 * follows `picks`. A paying pick earns the round value (plus bonus) times the bet; with at
 * least 2 participants, every other pick loses `loss[bet - 1]` round values.
 */
export function scoreRound(
  picks: readonly { playerId: number; option: number | null; timeMs?: number | null }[],
  optionCount = 4,
  setup: Partial<RoundSetup> = {},
): RoundScore {
  const { value, beda, bets, loss } = { ...DEFAULT_SETUP, ...setup };
  const scale = value / SCORING.value;
  const counts = Array.from({ length: optionCount }, () => 0);
  for (const p of picks)
    if (p.option !== null && p.option >= 0 && p.option < optionCount) counts[p.option]!++;
  // Nothing to match alone, so nothing to lose either.
  const canLose = picks.length >= 2;
  const outcome = (p: (typeof picks)[number], kind: OutcomeKind, base: number, bonus = 0): RoundOutcome => {
    const bet = bets.get(p.playerId) ?? 1;
    const lost = Math.round(value * (loss[bet - 1] ?? 0));
    const paid = base > 0;
    return {
      playerId: p.playerId,
      option: p.option,
      timeMs: p.option === null ? null : (p.timeMs ?? null),
      kind,
      points: paid ? Math.round((base + bonus) * scale) * bet : lost > 0 && canLose ? -lost : 0,
      bonus: paid ? Math.round(bonus * scale) * bet : 0,
      bet,
    };
  };

  if (picks.length < 2) {
    return {
      mode: 'solo',
      beda,
      counts,
      winners: [],
      unanimous: false,
      outcomes: picks.map((p) => outcome(p, p.option === null ? 'missed' : 'solo', 0)),
    };
  }

  if (picks.length === 2) {
    const [a, b] = picks;
    const both = a!.option !== null && b!.option !== null;
    const same = both && a!.option === b!.option;
    const good = beda ? both && !same : same;
    return {
      mode: 'sehati',
      beda,
      counts,
      winners: good ? (beda ? [a!.option!, b!.option!] : [a!.option!]) : [],
      unanimous: same,
      outcomes: picks.map((p) => {
        if (p.option === null) return outcome(p, 'missed', 0);
        if (beda) return good ? outcome(p, 'beda', SCORING.sehati) : outcome(p, 'ikut', 0);
        return same ? outcome(p, 'sehati', SCORING.sehati) : outcome(p, 'apart', 0);
      }),
    };
  }

  const max = Math.max(...counts);
  const unanimous = max === picks.length;
  if (beda) {
    // Alone always pays; a group of 2+ pays only when it is smaller than the largest group.
    const pays = (o: number) => (counts[o] ?? 0) === 1 || ((counts[o] ?? 0) > 0 && (counts[o] ?? 0) < max);
    const winners = counts.flatMap((_, i) => (pays(i) ? [i] : []));
    return {
      mode: 'group',
      beda,
      counts,
      winners,
      unanimous,
      outcomes: picks.map((p) => {
        if (p.option === null) return outcome(p, 'missed', 0);
        if (!pays(p.option)) return outcome(p, 'ikut', 0);
        return outcome(p, 'beda', SCORING.kompak, counts[p.option] === 1 ? SCORING.lone : 0);
      }),
    };
  }
  const winners = max >= 2 ? counts.flatMap((c, i) => (c === max ? [i] : [])) : [];
  return {
    mode: 'group',
    beda,
    counts,
    winners,
    unanimous,
    outcomes: picks.map((p) => {
      if (p.option === null) return outcome(p, 'missed', 0);
      const n = counts[p.option] ?? 0;
      if (winners.includes(p.option)) {
        return outcome(p, 'kompak', SCORING.kompak, unanimous ? SCORING.unanimous : 0);
      }
      return outcome(p, n <= 1 ? 'alone' : 'minority', 0);
    }),
  };
}

/** "Persen kompak" for co-op play: share of sehati rounds, rounded. 0 when nothing was played. */
export function percent(hits: number, rounds: number): number {
  if (rounds <= 0) return 0;
  return Math.round((clamp(hits, 0, rounds) * 100) / rounds);
}

/** The fun co-op title for a percentage. */
export function coopTitle(pct: number): { title: string; text: string } {
  for (const t of STR.coopTitles) if (pct >= t.from) return { title: t.title, text: t.text };
  const last = STR.coopTitles[STR.coopTitles.length - 1]!;
  return { title: last.title, text: last.text };
}

/**
 * Answer time from the phone's press stamp (game time since the prompt opened). Null for stamps
 * outside the accepted window; otherwise clamped into [0, limit].
 */
export function measureAnswerTime(elapsedMs: number, limitMs: number = TIMING.questionMs): number | null {
  if (!Number.isFinite(elapsedMs)) return null;
  if (elapsedMs < -TIMING.earlyToleranceMs || elapsedMs > limitMs + TIMING.lateToleranceMs) return null;
  return clamp(elapsedMs, 0, limitMs);
}

/* ------------------------------------------------------------------ Prompt draw */

/** Deterministic PRNG (mulberry32). */
export function seededRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Draw `count` distinct prompts, deterministically from `seed`. Prompts listed in `recent`
 * (played in earlier sessions) are only used once the fresh ones run out, and the same category
 * never comes twice in a row when the pool allows it.
 */
export function drawPrompts(
  seed: number,
  count: number,
  bank: readonly Prompt[] = PROMPTS,
  recent: ReadonlySet<string> = new Set(),
): Prompt[] {
  const rnd = seededRng(seed);
  const n = Math.max(0, Math.min(Math.floor(count), bank.length));
  const fresh = bank.filter((q) => !recent.has(q.id));
  const stale = bank.filter((q) => recent.has(q.id));
  const picked: Prompt[] = [];
  while (picked.length < n) {
    const pool = fresh.length ? fresh : stale;
    const prev = picked[picked.length - 1]?.category;
    const eligible = pool.filter((q) => q.category !== prev);
    const from = eligible.length ? eligible : pool;
    const choice = from[Math.floor(rnd() * from.length)]!;
    pool.splice(pool.indexOf(choice), 1);
    picked.push(choice);
  }
  return picked;
}

/* ------------------------------------------------------------------ Clock */

/** Maps server time to game time, skipping every paused interval. */
export class PauseClock {
  private readonly pauses: { start: number; end: number | null }[] = [];

  constructor(readonly origin: number) {}

  get paused(): boolean {
    const last = this.pauses[this.pauses.length - 1];
    return last !== undefined && last.end === null;
  }

  pause(now: number): void {
    if (!this.paused) this.pauses.push({ start: now, end: null });
  }

  resume(now: number): void {
    const last = this.pauses[this.pauses.length - 1];
    if (last && last.end === null) last.end = Math.max(last.start, now);
  }

  game(serverMs: number): number {
    let paused = 0;
    for (const p of this.pauses) {
      if (serverMs <= p.start) break;
      paused += Math.min(serverMs, p.end ?? serverMs) - p.start;
    }
    return serverMs - this.origin - paused;
  }

  server(gameMs: number, now: number): number {
    return now + (gameMs - this.game(now));
  }
}

/* ------------------------------------------------------------------ Match */

export type Phase = 'start' | 'intro' | 'bet' | 'question' | 'reveal' | 'final' | 'ended';

export interface PlayerPresence {
  id: number;
  connected: boolean;
}

export interface PlayerRecord {
  id: number;
  present: boolean;
  connected: boolean;
  /** First round index this player plays. Mid-question joiners wait for the next prompt. */
  joinedRound: number;
  score: number;
  /** Score before the latest reveal, for count-up animations. */
  prevScore: number;
  /** Rounds that paid (kompak or sehati). */
  hits: number;
  /** Rounds played against at least one other player. */
  played: number;
  answered: number;
  /** Rounds alone on an option (3+ players). */
  alone: number;
  answerTimeMs: number;
  /** Paying rounds in a row, and the best run. */
  streak: number;
  bestStreak: number;
  /** Bets of ×2 or ×3 won and lost. */
  betsWon: number;
  betsLost: number;
}

export interface Answer {
  option: number;
  timeMs: number;
}

export interface RankEntry {
  playerId: number;
  score: number;
  rank: number;
}

export type KompakEvent =
  | { type: 'phase'; phase: Phase; round: number }
  | { type: 'locked'; playerId: number }
  | { type: 'betLocked'; playerId: number }
  | { type: 'cue'; secondsLeft: number }
  | { type: 'reveal'; result: RoundScore };

export interface MatchOptions {
  seed: number;
  rounds: number;
  now: number;
  players: readonly PlayerPresence[];
  bank?: readonly Prompt[];
  recent?: ReadonlySet<string>;
  /** Level rules; Seru when left out. */
  rules?: KompakRules;
}

/** Ties share a rank (1, 1, 3). Input order breaks ties for display (join order). */
export function rankScores(entries: readonly { playerId: number; score: number }[]): RankEntry[] {
  const sorted = [...entries].sort((a, b) => b.score - a.score);
  let rank = 0;
  let prev = Number.NaN;
  return sorted.map((e, i) => {
    if (e.score !== prev) {
      rank = i + 1;
      prev = e.score;
    }
    return { playerId: e.playerId, score: e.score, rank };
  });
}

/* ------------------------------------------------------------------ Scene */

export type SceneRecord = Pick<
  PlayerRecord,
  'id' | 'connected' | 'joinedRound' | 'score' | 'prevScore' | 'hits' | 'played'
>;
export type SceneOutcome = Pick<RoundOutcome, 'playerId' | 'option' | 'kind' | 'points' | 'bet'>;

export interface ScenePrompt {
  readonly id: string;
  readonly category: string;
  readonly q: string;
  readonly options: readonly string[];
}

export interface SceneResult {
  readonly mode: RoundMode;
  readonly beda: boolean;
  readonly counts: readonly number[];
  readonly winners: readonly number[];
  readonly unanimous: boolean;
  readonly outcomes: readonly SceneOutcome[];
}

/**
 * Everything the main-screen stage reads. `KompakMatch` is one; a far-away mirror screen builds
 * another from the published state (see mirror.ts), so both draw through the same components.
 */
export interface KompakScene {
  readonly phase: Phase;
  readonly round: number;
  readonly total: number;
  readonly coop: boolean;
  readonly coopPercent: number;
  readonly coopHits: number;
  readonly coopRounds: number;
  readonly prompts: readonly { readonly id: string }[];
  readonly prompt: ScenePrompt;
  readonly roster: readonly SceneRecord[];
  readonly participants: readonly number[];
  readonly answers: { has(id: number): boolean };
  readonly result: SceneResult | null;
  readonly allAnsweredAt: number | null;
  readonly level: Level;
  /** Answer window of the current round (ms). */
  readonly limit: number;
  /** Points a paying pick earns this round (before the bet). */
  readonly value: number;
  /** First round index of the bet rounds. */
  readonly betFrom: number;
  /** The current round is "Beda Sendiri". */
  readonly beda: boolean;
  /** Act change announced on the current round's intro card. */
  readonly banner: Banner | null;
  /** Co-op: matched rounds in a row right now. */
  readonly coopStreak: number;
  /** Players who locked a bet in the current bet phase (the bet itself stays secret). */
  readonly betLocked: { has(id: number): boolean };
  timeLeft(now: number): number;
  isParticipant(id: number): boolean;
  outcomeOf(id: number): SceneOutcome | undefined;
  ranking(): RankEntry[];
}

export class KompakMatch implements KompakScene {
  readonly prompts: Prompt[];
  readonly clock: PauseClock;
  readonly rules: KompakRules;
  readonly betFrom: number;
  /** Round indexes played as "Beda Sendiri". */
  readonly bedaSet: ReadonlySet<number>;
  phase: Phase = 'start';
  round = 0;
  phaseStart = 0;
  phaseEnd: number = TIMING.startMs;
  readonly records = new Map<number, PlayerRecord>();
  participants: number[] = [];
  readonly answers = new Map<number, Answer>();
  /** Result of the latest reveal. */
  result: RoundScore | null = null;
  allAnsweredAt: number | null = null;
  /** Co-op rounds (exactly 2 participants) and how many of them were sehati. */
  coopRounds = 0;
  coopHits = 0;
  coopStreak = 0;
  coopBestStreak = 0;
  /** Secret bets of the current bet round (players without one play ×1). */
  readonly bets = new Map<number, Bet>();
  /** Game ms when every connected participant had bet, if that happened. */
  allBetAt: number | null = null;
  private lastCue = Number.POSITIVE_INFINITY;

  constructor(opts: MatchOptions) {
    this.rules = opts.rules ?? RULES[LEVEL_DEFAULT];
    this.prompts = drawPrompts(opts.seed, Math.max(1, Math.floor(opts.rounds)), opts.bank, opts.recent);
    this.betFrom = betFromFor(this.prompts.length);
    this.bedaSet = new Set(bedaRounds(this.rules, this.prompts.length));
    this.clock = new PauseClock(opts.now);
    this.syncPlayers(opts.players, opts.now);
  }

  get level(): Level {
    return this.rules.level;
  }

  get limit(): number {
    return answerWindowMs(this.rules, this.round, this.total);
  }

  get value(): number {
    return roundValue(this.round, this.total);
  }

  get beda(): boolean {
    return this.bedaSet.has(this.round);
  }

  get banner(): Banner | null {
    return bannerFor(this.rules, this.round, this.total);
  }

  /** The current round is a bet round (the last third). */
  get betRound(): boolean {
    return this.round >= this.betFrom;
  }

  /** The current round is the last one, worth double. */
  get finalRound(): boolean {
    return this.total > 1 && this.round === this.total - 1;
  }

  get betLocked(): { has(id: number): boolean } {
    return this.bets;
  }

  /** The bet a player plays this round with (×1 outside bet rounds or without a pick). */
  betOf(id: number): Bet {
    return this.betRound ? (this.bets.get(id) ?? 1) : 1;
  }

  /** What a pick that does not pay costs this player this round (positive points). */
  lossFor(bet: Bet): number {
    return Math.round(this.value * (this.rules.loss[bet - 1] ?? 0));
  }

  get total(): number {
    return this.prompts.length;
  }

  get prompt(): Prompt {
    return this.prompts[clamp(this.round, 0, this.total - 1)]!;
  }

  get held(): boolean {
    return this.clock.paused;
  }

  /** Two players in the room: co-op "sehati" presentation. */
  get coop(): boolean {
    return this.roster.length === 2;
  }

  get coopPercent(): number {
    return percent(this.coopHits, this.coopRounds);
  }

  time(now: number): number {
    return this.clock.game(now);
  }

  get deadline(): number {
    return this.phaseStart + this.limit;
  }

  deadlineServer(now: number): number {
    return this.clock.server(this.deadline, now);
  }

  timeLeft(now: number): number {
    const t = this.time(now);
    const end = this.phase === 'question' ? this.deadline : this.phaseEnd;
    return Math.max(0, end - t);
  }

  record(id: number): PlayerRecord | undefined {
    return this.records.get(id);
  }

  get roster(): PlayerRecord[] {
    return [...this.records.values()].filter((r) => r.present);
  }

  isParticipant(id: number): boolean {
    return this.participants.includes(id);
  }

  waitingFor(): number[] {
    return this.participants.filter((id) => this.records.get(id)?.connected && !this.answers.has(id));
  }

  /** Connected participants who have not bet yet (bet phase). */
  waitingForBets(): number[] {
    return this.participants.filter((id) => this.records.get(id)?.connected && !this.bets.has(id));
  }

  outcomeOf(id: number): RoundOutcome | undefined {
    return this.result?.outcomes.find((o) => o.playerId === id);
  }

  ranking(): RankEntry[] {
    return rankScores(this.roster.map((r) => ({ playerId: r.id, score: r.score })));
  }

  rankOf(id: number): RankEntry | undefined {
    return this.ranking().find((r) => r.playerId === id);
  }

  awardStats(): PlayerRecord[] {
    return this.ranking()
      .map((r) => this.records.get(r.playerId))
      .filter((r): r is PlayerRecord => r !== undefined);
  }

  /* -------------------------------------------------------------- inputs */

  setHeld(held: boolean, now: number): void {
    if (held) this.clock.pause(now);
    else this.clock.resume(now);
  }

  syncPlayers(list: readonly PlayerPresence[], now: number): void {
    const seen = new Set<number>();
    for (const p of list) {
      seen.add(p.id);
      let rec = this.records.get(p.id);
      if (!rec) {
        rec = newRecord(p.id, this.joinRoundForNewcomer());
        this.records.set(p.id, rec);
      }
      rec.present = true;
      rec.connected = p.connected;
    }
    for (const rec of this.records.values()) {
      if (!seen.has(rec.id)) {
        rec.present = false;
        rec.connected = false;
      }
    }
    this.checkAllAnswered(this.time(now));
    this.checkAllBet(this.time(now));
  }

  /** A player's secret bet for the coming prompt. Only the first valid bet counts. */
  placeBet(playerId: number, bet: Bet, now: number): KompakEvent[] {
    if (this.phase !== 'bet' || this.held || !isBet(bet)) return [];
    if (!this.isParticipant(playerId) || this.bets.has(playerId)) return [];
    this.bets.set(playerId, bet);
    this.checkAllBet(this.time(now));
    return [{ type: 'betLocked', playerId }];
  }

  /** A player's pick (`option` = displayed index, 0 = A). Only the first valid pick counts. */
  answer(playerId: number, option: number, at: number, now: number): KompakEvent[] {
    if (this.phase !== 'question' || this.held) return [];
    if (!Number.isInteger(option) || option < 0 || option >= this.prompt.options.length) return [];
    if (!this.isParticipant(playerId) || this.answers.has(playerId)) return [];
    const timeMs = measureAnswerTime(this.time(at) - this.phaseStart, this.limit);
    if (timeMs === null) return [];
    this.answers.set(playerId, { option, timeMs });
    this.checkAllAnswered(this.time(now));
    return [{ type: 'locked', playerId }];
  }

  /** Advance phases. Call often; idempotent for a given `now`. */
  tick(now: number): KompakEvent[] {
    if (this.phase === 'ended' || this.held) return [];
    const t = this.time(now);
    const events: KompakEvent[] = [];
    switch (this.phase) {
      case 'start':
        if (t >= this.phaseEnd) this.beginIntro(t, events);
        break;
      case 'intro':
        if (t >= this.phaseEnd) {
          if (this.betRound) this.beginBet(t, events);
          else this.beginQuestion(t, events);
        }
        break;
      case 'bet':
        if (t >= this.betEnd) this.beginQuestion(t, events);
        break;
      case 'question': {
        if (this.allAnsweredAt === null) {
          const left = this.deadline - t;
          const sec = Math.ceil(left / 1000);
          if (left > 0 && sec <= TIMING.cueFromSec && sec < this.lastCue) {
            this.lastCue = sec;
            events.push({ type: 'cue', secondsLeft: sec });
          }
        }
        if (t >= this.questionEnd) this.beginReveal(t, events);
        break;
      }
      case 'reveal':
        if (t >= this.phaseEnd) {
          if (this.round + 1 < this.total) {
            this.round++;
            this.beginIntro(t, events);
          } else {
            this.beginFinal(t, events);
          }
        }
        break;
      case 'final':
        if (t >= this.phaseEnd) {
          this.phase = 'ended';
          events.push({ type: 'phase', phase: 'ended', round: this.round });
        }
        break;
    }
    return events;
  }

  get questionEnd(): number {
    return this.allAnsweredAt !== null
      ? Math.min(this.allAnsweredAt + TIMING.allAnsweredMs, this.deadline + TIMING.closeGraceMs)
      : this.deadline + TIMING.closeGraceMs;
  }

  /** Game ms the bet phase closes: early once everyone bet, else after the full bet time. */
  get betEnd(): number {
    return this.allBetAt !== null
      ? Math.min(this.allBetAt + TIMING.betSettleMs, this.phaseEnd)
      : this.phaseEnd;
  }

  /* -------------------------------------------------------------- phases */

  private joinRoundForNewcomer(): number {
    if (this.phase === 'start' || this.phase === 'intro') return this.round;
    if (this.phase === 'final' || this.phase === 'ended') return this.total;
    return this.round + 1;
  }

  private checkAllAnswered(t: number): void {
    if (this.phase !== 'question') return;
    if (this.waitingFor().length === 0) {
      if (this.allAnsweredAt === null) this.allAnsweredAt = t;
    } else {
      this.allAnsweredAt = null;
    }
  }

  private checkAllBet(t: number): void {
    if (this.phase !== 'bet') return;
    if (this.waitingForBets().length === 0) {
      if (this.allBetAt === null) this.allBetAt = t;
    } else {
      this.allBetAt = null;
    }
  }

  private beginIntro(t: number, events: KompakEvent[]): void {
    this.phase = 'intro';
    this.phaseStart = t;
    this.phaseEnd = t + (this.banner || this.beda ? TIMING.bannerIntroMs : TIMING.introMs);
    this.answers.clear();
    this.bets.clear();
    this.allBetAt = null;
    this.result = null;
    for (const r of this.records.values()) r.prevScore = r.score;
    events.push({ type: 'phase', phase: 'intro', round: this.round });
  }

  private beginBet(t: number, events: KompakEvent[]): void {
    this.phase = 'bet';
    this.phaseStart = t;
    this.phaseEnd = t + TIMING.betMs;
    this.bets.clear();
    this.allBetAt = null;
    this.participants = this.roster.filter((r) => r.joinedRound <= this.round).map((r) => r.id);
    events.push({ type: 'phase', phase: 'bet', round: this.round });
    this.checkAllBet(t);
  }

  private beginQuestion(t: number, events: KompakEvent[]): void {
    this.phase = 'question';
    this.phaseStart = t;
    this.phaseEnd = t + this.limit + TIMING.closeGraceMs;
    this.answers.clear();
    this.allAnsweredAt = null;
    this.lastCue = Number.POSITIVE_INFINITY;
    this.participants = this.roster.filter((r) => r.joinedRound <= this.round).map((r) => r.id);
    events.push({ type: 'phase', phase: 'question', round: this.round });
    this.checkAllAnswered(t);
  }

  private beginReveal(t: number, events: KompakEvent[]): void {
    this.phase = 'reveal';
    this.phaseStart = t;
    this.phaseEnd = t + TIMING.revealMs;
    for (const r of this.records.values()) r.prevScore = r.score;
    const picks = this.participants.map((id) => {
      const a = this.answers.get(id);
      return { playerId: id, option: a?.option ?? null, timeMs: a?.timeMs ?? null };
    });
    const bets = new Map(this.participants.map((id) => [id, this.betOf(id)] as const));
    const scored = scoreRound(picks, this.prompt.options.length, {
      value: this.value,
      beda: this.beda,
      bets,
      loss: this.rules.loss,
    });
    // The running total never drops below zero; outcomes show what really changed.
    const result: RoundScore = {
      ...scored,
      outcomes: scored.outcomes.map((o) => {
        const rec = this.records.get(o.playerId);
        return rec && o.points < 0 ? { ...o, points: Math.max(o.points, -rec.score) || 0 } : o;
      }),
    };
    for (const o of result.outcomes) {
      const rec = this.records.get(o.playerId);
      if (!rec) continue;
      const paid = result.winners.length > 0 && o.option !== null && result.winners.includes(o.option);
      rec.score = Math.max(0, rec.score + o.points);
      if (result.mode !== 'solo') rec.played++;
      if (paid) rec.hits++;
      if (result.mode !== 'solo') {
        rec.streak = paid ? rec.streak + 1 : 0;
        rec.bestStreak = Math.max(rec.bestStreak, rec.streak);
      }
      if (o.bet > 1 && paid) rec.betsWon++;
      else if (o.bet > 1 && o.points <= 0) rec.betsLost++;
      if (o.kind === 'alone' || (o.kind === 'beda' && result.counts[o.option ?? 0] === 1)) rec.alone++;
      if (o.option !== null) {
        rec.answered++;
        rec.answerTimeMs += o.timeMs ?? 0;
      }
    }
    if (result.mode === 'sehati') {
      this.coopRounds++;
      if (result.winners.length) {
        this.coopHits++;
        this.coopStreak++;
        this.coopBestStreak = Math.max(this.coopBestStreak, this.coopStreak);
      } else {
        this.coopStreak = 0;
      }
    }
    this.result = result;
    events.push({ type: 'phase', phase: 'reveal', round: this.round });
    events.push({ type: 'reveal', result });
  }

  private beginFinal(t: number, events: KompakEvent[]): void {
    this.phase = 'final';
    this.phaseStart = t;
    this.phaseEnd = t + TIMING.finalMs;
    for (const r of this.records.values()) r.prevScore = r.score;
    events.push({ type: 'phase', phase: 'final', round: this.round });
  }
}

function newRecord(id: number, joinedRound: number): PlayerRecord {
  return {
    id,
    present: true,
    connected: false,
    joinedRound,
    score: 0,
    prevScore: 0,
    hits: 0,
    played: 0,
    answered: 0,
    alone: 0,
    answerTimeMs: 0,
    streak: 0,
    bestStreak: 0,
    betsWon: 0,
    betsLost: 0,
  };
}

/* ------------------------------------------------------------------ Awards and result */

/**
 * Every player gets at least one award when possible. 3+ players: "Paling Nyambung" (most
 * hits), "Anti Arus" (most times alone, 2+), "Jari Kilat" (fastest average answer). Co-op: both
 * get "Pasangan Sehati" once they matched at least once. Everyone else: "Teman Nongkrong".
 * `stats` should be in ranking order; it breaks ties.
 */
export function computeAwards(
  stats: readonly PlayerRecord[],
  coop: { percent: number; hits: number } | null,
): GameAward[] {
  const awards: GameAward[] = [];
  const has = new Set<number>();
  const order = new Map(stats.map((s, i) => [s.id, i]));
  const best = (candidates: PlayerRecord[], metric: (s: PlayerRecord) => number): PlayerRecord | null => {
    if (!candidates.length) return null;
    const sorted = [...candidates].sort(
      (a, b) =>
        metric(a) - metric(b) ||
        Number(has.has(a.id)) - Number(has.has(b.id)) ||
        (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0),
    );
    return sorted[0] ?? null;
  };
  const give = (s: PlayerRecord | null, award: Omit<GameAward, 'playerId'>) => {
    if (!s) return;
    awards.push({ playerId: s.id, ...award });
    has.add(s.id);
  };

  if (coop) {
    if (coop.hits > 0)
      for (const s of stats)
        give(s, { title: STR.awardHeart, desc: STR.awardHeartDesc(coop.percent), icon: 'heart' });
  } else {
    const kompak = best(
      stats.filter((s) => s.hits > 0),
      (s) => -s.hits,
    );
    if (kompak)
      give(kompak, {
        title: STR.awardKompak,
        desc: STR.awardKompakDesc(kompak.hits, kompak.played),
        icon: 'crown',
      });
    const unik = best(
      stats.filter((s) => s.alone >= 2),
      (s) => -s.alone,
    );
    if (unik) give(unik, { title: STR.awardUnik, desc: STR.awardUnikDesc(unik.alone), icon: 'star' });
    const avg = (s: PlayerRecord) => s.answerTimeMs / Math.max(1, s.answered);
    const zap = best(
      stats.filter((s) => s.answered > 0 && !has.has(s.id)),
      avg,
    );
    if (zap) give(zap, { title: STR.awardZap, desc: STR.awardZapDesc(formatSeconds(avg(zap))), icon: 'zap' });
  }
  for (const s of stats) {
    if (has.has(s.id)) continue;
    give(s, { title: STR.awardStar, desc: STR.awardStarDesc, icon: 'target' });
  }
  return awards;
}

/** The shell's end-of-game payload: ranking (ties share rank), headline, awards. */
export function buildResult(match: KompakMatch, nameOf: (id: number) => string): GameResult {
  const ranking = match.ranking();
  if (match.coop && match.coopRounds > 0) {
    const pct = match.coopPercent;
    return {
      title: STR.resultTitleCoop(coopTitle(pct).title),
      subtitle: STR.resultSubtitleCoop(pct, match.coopHits, match.coopRounds),
      ranking: ranking.map((r) => ({
        playerId: r.playerId,
        score: r.score,
        rank: r.rank,
        label: STR.rankingLabelCoop(pct),
      })),
      awards: computeAwards(match.awardStats(), { percent: pct, hits: match.coopHits }),
    };
  }
  const winners = ranking.filter((r) => r.rank === 1 && r.score > 0);
  const first = winners[0] ? match.record(winners[0].playerId) : undefined;
  let title: string = STR.resultTitleNone;
  if (winners.length === 1 && first) title = STR.resultTitleOne(nameOf(first.id));
  else if (winners.length === 2)
    title = STR.resultTitleTwo(nameOf(winners[0]!.playerId), nameOf(winners[1]!.playerId));
  else if (winners.length > 2) title = STR.resultTitleMany;
  return {
    title,
    ...(first ? { subtitle: STR.resultSubtitle(first.score, first.hits, first.played) } : {}),
    ranking: ranking.map((r) => {
      const rec = match.record(r.playerId);
      return {
        playerId: r.playerId,
        score: r.score,
        rank: r.rank,
        ...(rec ? { label: STR.rankingLabel(rec.hits, rec.played) } : {}),
      };
    }),
    awards: computeAwards(match.awardStats(), null),
  };
}
