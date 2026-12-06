import { describe, expect, it } from 'vitest';
import { LEVELS, type Level } from './level';
import { parseSurprise, planSurprises, surpriseAt } from './surprise';

const POOL = ['a', 'b', 'c'] as const;
type Id = (typeof POOL)[number] | 'final';

const plan = (seed: number, level: Level, rounds = 10) =>
  planSurprises<Id>({ seed, rounds, level, pool: POOL, final: 'final' });

describe('planSurprises', () => {
  it('is deterministic for the same seed', () => {
    for (const level of LEVELS) {
      for (let seed = 0; seed < 50; seed++) expect(plan(seed, level)).toEqual(plan(seed, level));
    }
  });

  it('never surprises on Santai', () => {
    for (let seed = 0; seed < 200; seed++) expect(plan(seed, 'santai').every((x) => x === null)).toBe(true);
  });

  it('never surprises on the first round, and the final twist only on the last', () => {
    for (const level of ['seru', 'gila'] as const) {
      for (let seed = 0; seed < 300; seed++) {
        const p = plan(seed, level);
        expect(p).toHaveLength(10);
        expect(p[0]).toBeNull();
        p.forEach((x, i) => {
          if (x === 'final') expect(i).toBe(9);
        });
      }
    }
  });

  it('never puts two surprises on rounds next to each other', () => {
    for (const level of ['seru', 'gila'] as const) {
      for (let seed = 0; seed < 300; seed++) {
        const p = plan(seed, level, 8);
        for (let i = 1; i < p.length; i++) expect(p[i] !== null && p[i - 1] !== null).toBe(false);
      }
    }
  });

  it('keeps mid-match surprises under the cap', () => {
    for (let seed = 0; seed < 300; seed++) {
      const mid = (lv: Level) => plan(seed, lv, 12).filter((x) => x !== null && x !== 'final').length;
      expect(mid('seru')).toBeLessThanOrEqual(3);
      expect(mid('gila')).toBeLessThanOrEqual(4);
    }
  });

  it('surprises Gila more often than Seru, and Gila always at least once', () => {
    let seru = 0;
    let gila = 0;
    for (let seed = 0; seed < 400; seed++) {
      const g = plan(seed, 'gila').filter((x) => x !== null).length;
      seru += plan(seed, 'seru').filter((x) => x !== null).length;
      gila += g;
      expect(g).toBeGreaterThan(0);
    }
    expect(gila).toBeGreaterThan(seru);
    expect(seru).toBeGreaterThan(0);
  });

  it('Gila always plays the final twist; Seru sometimes', () => {
    let seruFinals = 0;
    for (let seed = 0; seed < 200; seed++) {
      expect(plan(seed, 'gila')[9]).toBe('final');
      if (plan(seed, 'seru')[9] === 'final') seruFinals++;
    }
    expect(seruFinals).toBeGreaterThan(40);
    expect(seruFinals).toBeLessThan(160);
  });

  it('respects the rounds a game allows', () => {
    for (let seed = 0; seed < 200; seed++) {
      const p = planSurprises({
        seed,
        rounds: 10,
        level: 'gila',
        pool: POOL,
        eligible: (r) => r >= 3 && r <= 6,
      });
      p.forEach((x, i) => {
        if (x !== null) expect(i >= 3 && i <= 6).toBe(true);
      });
      expect(p.some((x) => x !== null)).toBe(true);
    }
  });

  it('handles an empty pool, a final-only game and tiny matches', () => {
    expect(planSurprises({ seed: 1, rounds: 5, level: 'gila', pool: [] })).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
    expect(planSurprises({ seed: 1, rounds: 3, level: 'gila', pool: [], final: 'x' })).toEqual([
      null,
      null,
      'x',
    ]);
    expect(planSurprises({ seed: 1, rounds: 1, level: 'gila', pool: POOL, final: 'final' })).toEqual([null]);
    expect(planSurprises({ seed: 1, rounds: Number.NaN, level: 'gila', pool: POOL })).toEqual([]);
  });

  it('does not repeat a surprise before the pool ran through', () => {
    for (let seed = 0; seed < 200; seed++) {
      const ids = plan(seed, 'gila', 16).filter((x) => x !== null && x !== 'final');
      const first = ids.slice(0, POOL.length);
      expect(new Set(first).size).toBe(first.length);
    }
  });
});

describe('surpriseAt and parseSurprise', () => {
  it('reads a round and narrows unknown values', () => {
    expect(surpriseAt(['x', null], 0)).toBe('x');
    expect(surpriseAt(['x', null], 5)).toBeNull();
    expect(surpriseAt(['x'], 0.5)).toBeNull();
    expect(parseSurprise('b', POOL)).toBe('b');
    expect(parseSurprise('z', POOL)).toBeNull();
    expect(parseSurprise(3, POOL)).toBeNull();
  });
});
