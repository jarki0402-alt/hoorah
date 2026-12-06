/**
 * The order book: up to four tickets with timers, team score, speed tips and missed-ticket
 * penalties. Deterministic for a given random source. Pure.
 */
import { type DishId, type Part, RECIPES } from './recipes';

export const MAX_TICKETS = 4;
/** Share of the dish points paid as a tip when served instantly (scales down to 0 at the deadline). */
export const TIP_SHARE = 0.5;
/** A fresh ticket comes this soon when the rail runs empty. */
const EMPTY_GAP_MS = 2_500;
/** The second ticket follows the first quickly so everyone has something to do. */
const SECOND_MS = 8_000;
/** Paket orders only after this share of the round (they need the most work). */
const PAKET_AFTER = 0.25;
/** Early tickets come from the first dishes of the menu. */
const EASY_FOR = 0.2;
/** Jam Ramai: from this share of the round tickets come faster (the climax). */
export const RUSH_FROM = 0.65;
/** The special guest (VIP) arrives at this share of the round, once. */
export const VIP_AT = 0.45;
/** One cook's phone hears about the special guest this long before it arrives. */
export const VIP_WARN_MS = 12_000;
/** The special guest waits less... */
export const VIP_WAIT = 0.75;
/** ...and pays double. */
export const VIP_POINTS = 2;
/** A streak pays a bonus from this many tickets in a row (no ticket missed between them). */
export const STREAK_FROM = 3;
export const STREAK_STEP = 5;
export const STREAK_MAX = 25;
/** Served with less than this share of patience left: a near miss, said out loud. */
export const NEAR_SHARE = 0.15;

export interface Ticket {
  id: number;
  dish: DishId;
  /** Game time the ticket appeared. */
  t0: number;
  waitMs: number;
  /** Parts already handed in (paket). */
  got: Part[];
  /** The special guest: less patience, double points, a missed one may cost double. */
  vip: boolean;
}

export interface Served {
  ticket: Ticket;
  /** True when this hand-in finished the ticket. */
  complete: boolean;
  points: number;
  tip: number;
  /** Streak bonus paid with this ticket (0 below STREAK_FROM). */
  bonus: number;
  /** Tickets served in a row, this one included (0 for a partial hand-in). */
  streak: number;
  /** Finished with the customer about to leave. */
  close: boolean;
}

/** What one `update` brought. */
export interface OrderUpdate {
  added: Ticket[];
  missed: { ticket: Ticket; penalty: number; broke: number }[];
  /** Jam Ramai just began. */
  rush: boolean;
  /** The special guest's dish, said once VIP_WARN_MS before it arrives. */
  vipSoon: DishId | null;
}

export interface OrderOptions {
  menu: readonly DishId[];
  first: DishId;
  gapMs: number;
  waitMul: number;
  missPenalty: number;
  roundMs: number;
  rnd: () => number;
  /** Ticket gap multiplier during Jam Ramai (default 1: no rush). */
  rushGapMul?: number;
  /** One special guest per round (default false). */
  vip?: boolean;
  /** A missed special guest costs this many times the miss penalty (default 1). */
  vipMissMul?: number;
}

export class OrderBook {
  readonly tickets: Ticket[] = [];
  score = 0;
  delivered = 0;
  missed = 0;
  tips = 0;
  /** Streak bonuses paid so far. */
  bonuses = 0;
  /** Tickets served in a row since the last miss, and the best run of the round. */
  streak = 0;
  bestStreak = 0;
  /** Finished with the customer about to leave. */
  nearMisses = 0;
  /** Jam Ramai is on. */
  rush = false;
  private nextId = 1;
  private nextAt = Number.POSITIVE_INFINITY;
  private startAt = 0;
  private last: DishId | null = null;
  /** The special guest: when it comes and what it wants (chosen at the heads-up). */
  private vipAt = Number.POSITIVE_INFINITY;
  private vipDish: DishId | null = null;
  private vipState: 'wait' | 'told' | 'done' = 'done';

  constructor(private readonly o: OrderOptions) {}

  /** Opens the rail at game time `t` with the kitchen's first, easy ticket. */
  start(t: number): Ticket {
    this.startAt = t;
    const first = this.add(this.o.first, t);
    this.nextAt = t + SECOND_MS;
    if (this.o.vip) {
      this.vipAt = t + this.o.roundMs * VIP_AT;
      this.vipState = 'wait';
    }
    return first;
  }

  /** The special guest's dish once its heads-up went out (null before and after). */
  get vipComing(): DishId | null {
    return this.vipState === 'told' ? this.vipDish : null;
  }

  /** What missing ticket `k` costs. */
  penaltyOf(k: Ticket): number {
    return k.vip ? Math.round(this.o.missPenalty * (this.o.vipMissMul ?? 1)) : this.o.missPenalty;
  }

  timeLeft(k: Ticket, t: number): number {
    return Math.max(0, k.t0 + k.waitMs - t);
  }

  /** 1 = fresh, 0 = about to leave. */
  patience(k: Ticket, t: number): number {
    return k.waitMs > 0 ? this.timeLeft(k, t) / k.waitMs : 0;
  }

  /** Parts a ticket still needs. */
  missing(k: Ticket): Part[] {
    const left = [...RECIPES[k.dish].parts];
    for (const g of k.got) {
      const i = left.indexOf(g);
      if (i >= 0) left.splice(i, 1);
    }
    return left;
  }

  /** The most urgent ticket that still needs `part`, or null. */
  wants(part: Part, t: number): Ticket | null {
    let best: Ticket | null = null;
    for (const k of this.tickets) {
      if (!this.missing(k).includes(part)) continue;
      if (!best || this.timeLeft(k, t) < this.timeLeft(best, t)) best = k;
    }
    return best;
  }

  /** Hand `part` in at the pass. Null when no ticket wants it. */
  serve(part: Part, t: number): Served | null {
    const k = this.wants(part, t);
    if (!k) return null;
    k.got.push(part);
    if (this.missing(k).length > 0)
      return { ticket: k, complete: false, points: 0, tip: 0, bonus: 0, streak: 0, close: false };
    const base = RECIPES[k.dish].points * (k.vip ? VIP_POINTS : 1);
    const left = this.patience(k, t);
    const tip = Math.round((base * TIP_SHARE * left) / 5) * 5;
    this.tickets.splice(this.tickets.indexOf(k), 1);
    this.streak++;
    this.bestStreak = Math.max(this.bestStreak, this.streak);
    const bonus = streakBonus(this.streak);
    const close = left < NEAR_SHARE;
    if (close) this.nearMisses++;
    this.score += base + tip + bonus;
    this.tips += tip;
    this.bonuses += bonus;
    this.delivered++;
    if (this.tickets.length === 0) this.nextAt = Math.min(this.nextAt, t + EMPTY_GAP_MS);
    return { ticket: k, complete: true, points: base, tip, bonus, streak: this.streak, close };
  }

  /**
   * Advance to `t`: tickets past their patience leave (penalty), new ones arrive. `stopAt` is the
   * end of the round: no new tickets in its last seconds.
   */
  update(t: number, stopAt: number): OrderUpdate {
    const added: Ticket[] = [];
    const missed: { ticket: Ticket; penalty: number; broke: number }[] = [];
    for (let i = this.tickets.length - 1; i >= 0; i--) {
      const k = this.tickets[i]!;
      if (t < k.t0 + k.waitMs) continue;
      this.tickets.splice(i, 1);
      this.missed++;
      // A missed ticket breaks the streak (the run it broke goes with it).
      const broke = this.streak;
      this.streak = 0;
      const penalty = this.penaltyOf(k);
      this.score = Math.max(0, this.score - penalty);
      missed.push({ ticket: k, penalty, broke });
    }
    let rush = false;
    const rushMul = this.o.rushGapMul ?? 1;
    if (!this.rush && rushMul < 1 && t - this.startAt >= this.o.roundMs * RUSH_FROM && t < stopAt) {
      this.rush = true;
      rush = true;
      // The rush starts with a ticket soon, not after the calm gap.
      this.nextAt = Math.min(this.nextAt, t + this.o.gapMs * rushMul * 0.5);
    }
    let vipSoon: DishId | null = null;
    if (this.vipState === 'wait' && t >= this.vipAt - VIP_WARN_MS) {
      this.vipDish = this.pickVip();
      this.vipState = 'told';
      vipSoon = this.vipDish;
    }
    if (this.vipState === 'told' && this.vipDish && t >= this.vipAt && this.tickets.length < MAX_TICKETS) {
      const k = this.add(this.vipDish, t, true);
      this.vipState = 'done';
      added.push(k);
    }
    if (this.tickets.length === 0 && this.nextAt > t + EMPTY_GAP_MS) this.nextAt = t + EMPTY_GAP_MS;
    if (t >= this.nextAt && t < stopAt - 15_000) {
      if (this.tickets.length < MAX_TICKETS) added.push(this.add(this.pick(t), t));
      const jitter = 0.8 + this.o.rnd() * 0.4;
      this.nextAt = t + this.o.gapMs * (this.rush ? rushMul : 1) * jitter;
    }
    missed.reverse();
    return { added, missed, rush, vipSoon };
  }

  /** The special guest wants something worth the wait: never the first, easiest dish. */
  private pickVip(): DishId {
    const pool = this.o.menu.filter((d) => d !== this.o.first && d !== 'soda');
    const from = pool.length > 0 ? pool : this.o.menu;
    return from[Math.floor(this.o.rnd() * from.length)] ?? this.o.first;
  }

  private pick(t: number): DishId {
    const elapsed = (t - this.startAt) / Math.max(1, this.o.roundMs);
    let pool = [...this.o.menu];
    if (elapsed < PAKET_AFTER) pool = pool.filter((d) => d !== 'paket');
    if (elapsed < EASY_FOR) pool = pool.slice(0, 3);
    if (pool.length > 1 && this.last) pool = pool.filter((d) => d !== this.last);
    const d = pool[Math.floor(this.o.rnd() * pool.length)] ?? this.o.first;
    return d;
  }

  private add(dish: DishId, t: number, vip = false): Ticket {
    const k: Ticket = {
      id: this.nextId++,
      dish,
      t0: t,
      waitMs: RECIPES[dish].waitMs * this.o.waitMul * (vip ? VIP_WAIT : 1),
      got: [],
      vip,
    };
    this.tickets.push(k);
    this.last = dish;
    return k;
  }
}

/** Streak bonus for the n-th ticket in a row. */
export function streakBonus(n: number): number {
  return n < STREAK_FROM ? 0 : Math.min(STREAK_MAX, (n - STREAK_FROM + 1) * STREAK_STEP);
}
