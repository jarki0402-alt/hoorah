import { describe, expect, it } from 'vitest';
import { seeded } from '../../shared/art/svg';
import { COUNTDOWN_MS, KITCHEN_DEFS, TUNING } from './kitchens';
import { DapurMatch, STEP_MS } from './logic';
import {
  NEAR_SHARE,
  OrderBook,
  type OrderOptions,
  RUSH_FROM,
  STREAK_MAX,
  streakBonus,
  VIP_AT,
  VIP_POINTS,
  VIP_WAIT,
  VIP_WARN_MS,
} from './orders';
import { RECIPES } from './recipes';
import { padView } from './views';

const ROUND = 180_000;

function book(over: Partial<OrderOptions> = {}): OrderBook {
  return new OrderBook({
    menu: KITCHEN_DEFS.warung.menu,
    first: KITCHEN_DEFS.warung.first,
    gapMs: 20_000,
    waitMul: 1,
    missPenalty: 30,
    roundMs: ROUND,
    rnd: seeded(9),
    ...over,
  });
}

/** Serve every part a ticket still needs at time t. */
function finish(b: OrderBook, id: number, t: number) {
  const k = b.tickets.find((x) => x.id === id)!;
  let last = null;
  for (const p of b.missing(k)) last = b.serve(p, t);
  return last!;
}

describe('Dapur Heboh pressure (PRD 6.6, wave 2)', () => {
  it('pays a growing bonus for tickets served in a row, capped, and a miss breaks the run', () => {
    expect([1, 2, 3, 4, 5, 9, 20].map(streakBonus)).toEqual([0, 0, 5, 10, 15, STREAK_MAX, STREAK_MAX]);
    const b = book();
    let t = 0;
    b.start(t);
    for (let n = 1; n <= 3; n++) {
      const k = b.tickets[0] ?? null;
      expect(k).not.toBeNull();
      const s = finish(b, k!.id, t);
      expect(s.complete).toBe(true);
      expect(s.streak).toBe(n);
      expect(s.bonus).toBe(streakBonus(n));
      t += 3_000;
      b.update(t, ROUND);
    }
    expect(b.bestStreak).toBe(3);
    expect(b.bonuses).toBe(5);
    // Let the next ticket run out: the run of three breaks and the penalty is paid.
    while (b.tickets.length === 0) {
      t += 500;
      b.update(t, ROUND);
    }
    const left = b.tickets[0]!;
    const before = b.score;
    const u = b.update(left.t0 + left.waitMs, ROUND);
    expect(u.missed[0]).toMatchObject({ ticket: left, penalty: 30, broke: 3 });
    expect(b.streak).toBe(0);
    expect(b.score).toBe(before - 30);
    expect(b.bestStreak).toBe(3);
  });

  it('calls a ticket served at the last moment a near miss', () => {
    const b = book();
    const k = b.start(0);
    const s = finish(b, k.id, k.waitMs * (1 - NEAR_SHARE / 2));
    expect(s.close).toBe(true);
    expect(s.tip).toBe(0);
    expect(b.nearMisses).toBe(1);
    const b2 = book();
    const k2 = b2.start(0);
    expect(finish(b2, k2.id, 1_000).close).toBe(false);
  });

  it('whispers the special guest ahead, then brings it with less patience and double points', () => {
    const b = book({ vip: true, vipMissMul: 2 });
    b.start(0);
    const warnAt = ROUND * VIP_AT - VIP_WARN_MS;
    let told: string | null = null;
    let t = 0;
    for (; t < warnAt + 1_000 && !told; t += 250) told = b.update(t, ROUND).vipSoon;
    expect(told).not.toBeNull();
    expect(t).toBeGreaterThanOrEqual(warnAt);
    expect(told).not.toBe(KITCHEN_DEFS.warung.first);
    expect(b.vipComing).toBe(told);
    // Make room so it can come in on time.
    b.tickets.length = 0;
    let vip = null;
    for (; t <= ROUND * VIP_AT + 500 && !vip; t += 250)
      vip = b.update(t, ROUND).added.find((k) => k.vip) ?? null;
    expect(vip).not.toBeNull();
    expect(vip!.dish).toBe(told);
    expect(vip!.waitMs).toBeCloseTo(RECIPES[vip!.dish].waitMs * VIP_WAIT, 5);
    expect(b.vipComing).toBeNull();
    expect(b.penaltyOf(vip!)).toBe(60);
    const s = finish(b, vip!.id, vip!.t0);
    expect(s.points).toBe(RECIPES[vip!.dish].points * VIP_POINTS);
    // Only one special guest per round.
    for (; t < ROUND - 20_000; t += 1_000) expect(b.update(t, ROUND).added.some((k) => k.vip)).toBe(false);
  });

  it('no special guest and no rush unless asked (the practice and old callers)', () => {
    const b = book();
    b.start(0);
    for (let t = 0; t < ROUND; t += 1_000) {
      const u = b.update(t, ROUND);
      expect(u.rush).toBe(false);
      expect(u.vipSoon).toBeNull();
      expect(u.added.some((k) => k.vip)).toBe(false);
    }
  });

  it('Jam Ramai: from the last third tickets come faster, announced once', () => {
    const calm = book({ rnd: () => 0.5 });
    const rush = book({ rnd: () => 0.5, rushGapMul: 0.6 });
    const count = (b: OrderBook) => {
      b.start(0);
      let n = 0;
      let rushes = 0;
      for (let t = 0; t < ROUND; t += 250) {
        // Keep the rail empty-ish so the gap, not the four-ticket cap, decides.
        const u = b.update(t, ROUND);
        if (u.rush) {
          rushes++;
          expect(t).toBeGreaterThanOrEqual(ROUND * RUSH_FROM);
        }
        if (t >= ROUND * RUSH_FROM) n += u.added.length;
        b.tickets.length = Math.min(b.tickets.length, 1);
      }
      return { n, rushes };
    };
    const a = count(calm);
    const r = count(rush);
    expect(a.rushes).toBe(0);
    expect(r.rushes).toBe(1);
    expect(r.n).toBeGreaterThan(a.n);
  });

  it('every difficulty rushes; harder ones rush harder and charge double for a missed guest', () => {
    expect(TUNING.santai.rushGapMul).toBeGreaterThan(TUNING.normal.rushGapMul);
    expect(TUNING.normal.rushGapMul).toBeGreaterThan(TUNING.heboh.rushGapMul);
    expect(TUNING.santai.vipMissMul).toBe(1);
    expect(TUNING.heboh.vipMissMul).toBeGreaterThan(1);
  });

  it('a match tells exactly one cook, on the phone only, then clears it when the guest arrives', () => {
    const cooks = [1, 2].map((id) => ({
      id,
      name: id === 1 ? 'Rina' : 'Sari',
      fruit: 'jeruk' as const,
      look: { c: 'bima' as const },
      color: '#FF5A1F',
      side: 0 as const,
    }));
    const m = new DapurMatch({ kitchen: 'warung', difficulty: 'normal', cooks, now: 0, seed: 4 });
    let t = 0;
    let soon = null;
    const warnAt = COUNTDOWN_MS + TUNING.normal.roundMs * VIP_AT - VIP_WARN_MS;
    while (t < warnAt + 1_000 && !soon) {
      t += STEP_MS;
      m.step(t);
      soon = m.drainEvents().find((e) => e.type === 'vipSoon') ?? null;
    }
    expect(soon).not.toBeNull();
    if (soon?.type !== 'vipSoon') return;
    expect(m.vipTip).toEqual({ id: soon.id, dish: soon.dish });
    const told = padView(m, m.chef(soon.id)!, t);
    const other = padView(m, m.chef(soon.id === 1 ? 2 : 1)!, t);
    expect(told.kind === 'pad' && told.alert?.body).toContain('spesial');
    expect(other.kind === 'pad' && other.alert).toBeFalsy();
    // Room on the rail, then the guest arrives and the secret is gone.
    m.orders.tickets.length = 0;
    let arrived = false;
    while (!arrived && t < warnAt + VIP_WARN_MS + 2_000) {
      t += STEP_MS;
      m.step(t);
      arrived = m.drainEvents().some((e) => e.type === 'order' && e.ticket.vip);
    }
    expect(arrived).toBe(true);
    expect(m.vipTip).toBeNull();
  });
});
