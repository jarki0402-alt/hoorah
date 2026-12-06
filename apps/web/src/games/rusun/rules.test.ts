import { describe, expect, it } from 'vitest';
import {
  FALL_MS,
  INTRO_MS,
  MAX_STRIKES,
  type RusunEvent,
  RusunLogic,
  SWING_DEFAULTS,
  TURN_MS,
} from './logic';
import { actOf, CALM, FASTEST_PERIOD_MS, hash01, landPoints, rulesFor, windFor } from './rules';
import { STR } from './strings';
import { landView, missView, turnView } from './views';

const roster = (...ids: number[]) => ids.map((id) => ({ id, connected: true }));

function game(
  level: 'santai' | 'seru' | 'gila',
  opts: { rounds?: number; ids?: number[]; seed?: number } = {},
) {
  return new RusunLogic({
    rounds: opts.rounds ?? 1,
    roster: roster(...(opts.ids ?? [1])),
    now: 0,
    level,
    seed: opts.seed ?? 7,
  });
}

/** First time in the current turn where the swing passes `x`. */
function timeAtX(g: RusunLogic, x: number): number {
  const side = (t: number) => Math.sign(g.swingX(t) - x);
  const s0 = side(g.turnStartAt);
  if (s0 === 0) return g.turnStartAt;
  for (let t = g.turnStartAt + 1; t <= g.turnStartAt + g.swing.period; t++) {
    if (side(t) === s0) continue;
    let lo = t - 1;
    let hi = t;
    for (let i = 0; i < 40; i++) {
      const mid = (lo + hi) / 2;
      if (side(mid) === s0) lo = mid;
      else hi = mid;
    }
    return hi;
  }
  throw new Error(`the swing never reaches x = ${x}`);
}

/** Release so the floor lands `offset` px from the top center, wind included. */
function dropAt(g: RusunLogic, offset: number): RusunEvent[] {
  const t = timeAtX(g, g.top.x + offset - g.wind.px);
  expect(g.drop(g.current!, t, t)).toBe(true);
  g.tick(t + FALL_MS);
  return g.drain();
}

/**
 * Miss the tower: just past the edge (`close`) or as far out as the swing reaches. The first
 * floors are as wide as the swing, so build a few before calling this.
 */
function missOff(g: RusunLogic, close: boolean): RusunEvent[] {
  const half = g.top.width / 2;
  const offset = close ? half + 5 : 640 + 199 - g.top.x;
  expect(offset - half).toBeGreaterThan(close ? 0 : 12);
  return dropAt(g, offset);
}

/** Land `n` floors dead centre, one turn each. */
function build(g: RusunLogic, n: number): void {
  for (let i = 0; i < n; i++) {
    dropAt(g, 0);
    nextTurn(g);
  }
}

/** Advance to the next turn (after a landing or miss). */
function nextTurn(g: RusunLogic): RusunEvent[] {
  g.tick(g.phaseEndsAt);
  expect(g.phase).toBe('aim');
  return g.drain();
}

describe('Rusun levels: rules', () => {
  it('Santai keeps the old feel: 8 s turns, 3 strikes, calm air, no penalties', () => {
    const r = rulesFor('santai');
    expect(r.turnMs).toBe(TURN_MS);
    expect(r.strikes).toBe(MAX_STRIKES);
    expect(r.wind).toBeNull();
    expect(r.swingMul).toEqual([1, 1, 1]);
    expect(r.missPenalty + r.leanPenalty + r.streakEvery).toBe(0);
    expect(r.climaxMul).toBe(1);
  });

  it('each level is harder than the one before', () => {
    const [s, m, g] = (['santai', 'seru', 'gila'] as const).map(rulesFor);
    expect(m!.turnMs).toBeLessThan(s!.turnMs);
    expect(g!.turnMs).toBeLessThan(m!.turnMs);
    expect(m!.strikes).toBeLessThan(s!.strikes);
    expect(g!.climaxFloor).toBeLessThan(m!.climaxFloor);
    expect(g!.missPenalty).toBeGreaterThan(m!.missPenalty);
    for (let a = 0; a < 3; a++) {
      expect(m!.swingMul[a]).toBeLessThanOrEqual(s!.swingMul[a]!);
      expect(g!.swingMul[a]).toBeLessThanOrEqual(m!.swingMul[a]!);
      expect(g!.wind!.chance[a]).toBeGreaterThanOrEqual(m!.wind!.chance[a]!);
    }
    expect(m!.wind!.secret).toBe(false);
    expect(g!.wind!.secret).toBe(true);
  });

  it('acts: warm-up, rising floors, Lantai Maut; the last of several towers is all act 3', () => {
    const r = rulesFor('seru');
    expect(actOf(r, 1, 1, 1)).toBe(1);
    expect(actOf(r, r.riseFloor, 1, 1)).toBe(2);
    expect(actOf(r, r.climaxFloor, 1, 1)).toBe(3);
    expect(actOf(r, 1, 2, 3)).toBe(1);
    expect(actOf(r, 1, 3, 3)).toBe(3);
  });

  it('wind is deterministic per seed and turn, stays within the act limits, calm on Santai', () => {
    const r = rulesFor('gila');
    let windy = 0;
    for (let turn = 1; turn <= 400; turn++) {
      const w = windFor(r, 3, 11, turn);
      expect(windFor(r, 3, 11, turn)).toEqual(w);
      expect(Math.abs(w.power)).toBeLessThanOrEqual(3);
      expect(Math.abs(w.px)).toBeLessThanOrEqual(r.wind!.maxPx[2]);
      expect(Math.sign(w.px)).toBe(Math.sign(w.power));
      if (w.power !== 0) windy++;
    }
    // About 85 % of act-3 turns on Gila have wind.
    expect(windy).toBeGreaterThan(300);
    expect(windy).toBeLessThan(390);
    expect(windFor(rulesFor('seru'), 1, 11, 3)).toEqual(CALM);
    expect(windFor(rulesFor('santai'), 3, 11, 3)).toEqual(CALM);
    for (let i = 0; i < 50; i++) {
      const h = hash01(5, i, 1);
      expect(h).toBeGreaterThanOrEqual(0);
      expect(h).toBeLessThan(1);
    }
  });

  it('points: PAS +1, Lantai Maut doubles, every third PAS in a row +1, leaning costs', () => {
    const r = rulesFor('seru');
    expect(landPoints(r, { pas: false, act: 1, streak: 0, lean: false })).toEqual({ points: 1, bonus: 0 });
    expect(landPoints(r, { pas: true, act: 1, streak: 1, lean: false })).toEqual({ points: 2, bonus: 0 });
    expect(landPoints(r, { pas: true, act: 3, streak: 2, lean: false })).toEqual({ points: 4, bonus: 0 });
    expect(landPoints(r, { pas: true, act: 1, streak: 3, lean: false })).toEqual({ points: 3, bonus: 1 });
    expect(landPoints(r, { pas: false, act: 1, streak: 0, lean: true }).points).toBe(0);
    expect(landPoints(rulesFor('gila'), { pas: false, act: 1, streak: 0, lean: true }).points).toBe(-1);
    // Santai: the old scoring.
    expect(landPoints(rulesFor('santai'), { pas: true, act: 3, streak: 3, lean: true })).toEqual({
      points: 2,
      bonus: 0,
    });
  });
});

describe('Rusun levels: in play', () => {
  it('Seru turns are shorter and the crane swings faster as the tower rises', () => {
    const g = game('seru');
    g.tick(INTRO_MS);
    expect(g.deadline - g.turnStartAt).toBe(rulesFor('seru').turnMs);
    expect(g.turnMs).toBe(rulesFor('seru').turnMs);
    expect(g.swing.period).toBe(SWING_DEFAULTS.periodMs);
    g.drain();
    const periods: number[] = [g.swing.period];
    for (let i = 0; i < 12; i++) {
      dropAt(g, 0);
      nextTurn(g);
      periods.push(g.swing.period);
    }
    expect(g.act).toBe(3);
    // Act 3 of Seru is clearly faster than Santai at the same height, never past the fair limit.
    expect(periods.at(-1)!).toBeLessThan(SWING_DEFAULTS.periodMs * 0.985 ** 12 * 0.9);
    expect(periods.at(-1)!).toBeGreaterThanOrEqual(FASTEST_PERIOD_MS);
  });

  it('never swings faster than FASTEST_PERIOD_MS', () => {
    const g = new RusunLogic({
      rounds: 2,
      roster: roster(1),
      now: 0,
      level: 'gila',
      swing: { periodMs: 2000, minPeriodMs: 2000, speedup: 0 },
    });
    // Tower 1, then straight to the last tower (all act 3).
    g.tick(INTRO_MS);
    // 2000 x 0.92 would be 1840 ms: held at the fair limit.
    expect(g.swing.period).toBe(FASTEST_PERIOD_MS);
  });

  it('announces each harder act once, Seru and Gila only', () => {
    const g = game('seru');
    g.tick(INTRO_MS);
    const acts: number[] = [];
    for (let i = 0; i < 12; i++) {
      for (const e of [...dropAt(g, 0), ...nextTurn(g)]) if (e.type === 'act') acts.push(e.act);
    }
    expect(acts).toEqual([2, 3]);
    const s = game('santai');
    s.tick(INTRO_MS);
    for (let i = 0; i < 16; i++) {
      for (const e of [...dropAt(s, 0), ...nextTurn(s)]) expect(e.type).not.toBe('act');
    }
  });

  it('the last of several towers is the final crunch, announced at its first turn', () => {
    const g = game('seru', { rounds: 2, ids: [1, 2] });
    g.tick(INTRO_MS);
    expect(g.act).toBe(1);
    // Four floors (players 1, 2, 1, 2), then player 1 misses twice: tower 1 comes down.
    build(g, 4);
    missOff(g, false);
    nextTurn(g);
    dropAt(g, 0);
    nextTurn(g);
    const ev = missOff(g, false);
    expect(ev.some((e) => e.type === 'collapse')).toBe(true);
    g.tick(g.phaseEndsAt);
    g.tick(g.phaseEndsAt);
    const start = g.drain();
    const act = start.find((e) => e.type === 'act');
    expect(act).toMatchObject({ type: 'act', act: 3, lastTower: true });
    expect(g.round).toBe(2);
  });

  it('wind pushes the dropped floor sideways; releasing against it lands on target', () => {
    // Find a seed whose first windy turn comes early on Gila.
    const g = game('gila', { seed: 3 });
    g.tick(INTRO_MS);
    let guard = 0;
    while (g.wind.power === 0 && guard++ < 30) {
      dropAt(g, 0);
      nextTurn(g);
    }
    expect(g.wind.power).not.toBe(0);
    const w = g.wind.px;
    const t = timeAtX(g, g.top.x);
    g.drop(g.current!, t, t);
    expect(g.fall!.dropX - g.fall!.fromX).toBeCloseTo(w, 6);
    g.tick(t + FALL_MS);
    g.drain();
  });

  it('Seru: two misses bring the tower down; a miss costs a point and says how close it was', () => {
    const g = game('seru', { ids: [1, 2] });
    g.tick(INTRO_MS);
    g.drain();
    build(g, 4);
    const before = g.stats.get(1)!.score;
    const ev = missOff(g, true);
    const miss = ev.find((e) => e.type === 'miss');
    expect(miss).toMatchObject({ strikes: 1, maxStrikes: 2, penalty: 1, close: true });
    expect(g.stats.get(1)!.score).toBe(before - 1);
    nextTurn(g);
    dropAt(g, 0);
    nextTurn(g);
    const ev2 = missOff(g, false);
    expect(ev2.find((e) => e.type === 'miss')).toMatchObject({ strikes: 2, close: false });
    expect(ev2.some((e) => e.type === 'collapse')).toBe(true);
  });

  it('Santai keeps 3 strikes and never takes points away', () => {
    const g = game('santai', { ids: [1] });
    g.tick(INTRO_MS);
    build(g, 3);
    const before = g.stats.get(1)!.score;
    for (let i = 1; i <= 2; i++) {
      const ev = missOff(g, false);
      expect(ev.find((e) => e.type === 'miss')).toMatchObject({ strikes: i, maxStrikes: 3, penalty: 0 });
      nextTurn(g);
    }
    expect(g.stats.get(1)!.score).toBe(before);
  });

  it('a landing that tips the tower into the red zone costs a point on Seru (MIRING)', () => {
    const g = game('seru');
    g.tick(INTRO_MS);
    g.drain();
    // Lean one way, floor after floor, until a landing crosses into red.
    let lean: RusunEvent | undefined;
    for (let i = 0; i < 6 && !lean; i++) {
      const offset = g.top.width / 2 - 14;
      lean = dropAt(g, offset).find((e) => e.type === 'land' && e.lean);
      if (g.phase === 'collapse') break;
      if (!lean) nextTurn(g);
    }
    expect(lean).toBeDefined();
    if (lean?.type !== 'land') throw new Error('no lean');
    expect(lean.points).toBe(lean.pas ? 1 : 0);
  });

  it('Lantai Maut floors score double on Seru', () => {
    const g = game('seru');
    g.tick(INTRO_MS);
    while (g.act < 3) {
      dropAt(g, 0);
      nextTurn(g);
    }
    // Land off-centre (not PAS) but safely: 1 point doubled.
    const last = dropAt(g, g.top.x > 640 ? -20 : 20).find((e) => e.type === 'land');
    expect(last).toMatchObject({ type: 'land', climax: true, pas: false });
    if (last?.type === 'land') expect(last.points).toBe(2);
  });
});

describe('Rusun levels: phone views', () => {
  it('the dropper sees the wind; on Gila it is a secret only they know', () => {
    const v = turnView(5, 1000, { power: -3, px: -45 }, true);
    if (v.kind !== 'button') throw new Error('kind');
    expect(v.eyebrow).toBe(STR.phoneTurnWindEyebrow(-3));
    expect(v.hint).toContain('Rahasia');
    expect(v.hint).toContain('ke kiri, kencang');
    const calm = turnView(5, 1000, CALM);
    if (calm.kind !== 'button') throw new Error('kind');
    expect(calm.hint).toBe(STR.phoneTurnHint);
  });

  it('a miss shows its penalty and a near miss says so', () => {
    const v = missView(1, 2, 1, true);
    if (v.kind !== 'result') throw new Error('kind');
    expect(v.title).toBe(STR.shoutClose);
    expect(v.chips).toEqual([STR.phoneMissChip(1, 2), STR.phoneMissPenalty(1)]);
  });

  it('a leaning landing is shown as a loss with its penalty', () => {
    const v = landView(false, -1, 0, { lean: true, leanPenalty: 2, bonus: 0, climax: false, close: false });
    if (v.kind !== 'result') throw new Error('kind');
    expect(v.tone).toBe('bad');
    expect(v.big).toBe('-1');
    expect(v.subtitle).toBe(STR.phoneLeanSub(2));
  });

  it('player texts carry no em dash and never say TV', () => {
    const texts = [
      STR.actRiseSub(true),
      STR.actClimaxSub,
      STR.actLastTowerSub,
      STR.phoneTurnWindHint('ke kanan, sedang', true),
      STR.phoneTurnWindHint('ke kanan, sedang', false),
      STR.phoneLeanSub(1),
      STR.phoneMissClose,
      STR.windSecret,
    ];
    for (const t of texts) {
      expect(t).not.toContain('—');
      expect(t).not.toMatch(/\bTV\b/);
    }
  });
});
