import { FRUITS, lookAt, lookOfFruit } from '@hoorah/protocol';
import { describe, expect, it } from 'vitest';
import { rng, v3 } from '../../shared/kotak/math';
import { ARENAS, buildArena, isArenaId } from './arena';
import { BomBrain } from './brain';
import { type BomEvent, BomMatch, bomConfig, RULES, type RunnerInfo } from './logic';
import { buildResult, pickAwards, placeWhy, tieNote } from './results';

const STEP = 1 / 60;

const people = (n: number): RunnerInfo[] =>
  FRUITS.slice(0, n).map((fruit, i) => ({
    id: i + 1,
    name: `P${i + 1}`,
    fruit,
    look: lookOfFruit(fruit),
    color: '#2F8CFF',
  }));

function run(m: BomMatch, seconds: number, each?: () => void): BomEvent[] {
  const out: BomEvent[] = [];
  for (let i = 0; i < Math.round(seconds / STEP); i++) {
    each?.();
    m.tick(STEP);
    out.push(...m.drainEvents());
  }
  return out;
}

function toPlay(m: BomMatch): BomEvent[] {
  const ev = run(m, RULES.intro + RULES.drop + 0.05);
  expect(m.phase).toBe('play');
  return ev;
}

/** Stand two runners side by side in the open middle of the yard. */
function together(m: BomMatch, a: number, b: number, gap = 1.2): void {
  m.sim.place(a, v3(-3, 0.02, 1.5), 0);
  m.sim.place(b, v3(-3 + gap, 0.02, 1.5), 0);
}

describe('Bom Oper arenas', () => {
  it('fences every yard and keeps start spots clear of obstacles', () => {
    for (const id of ARENAS) {
      const a = buildArena(id);
      expect(a.solids.filter((s) => s.look === 'fence')).toHaveLength(4);
      for (const sp of a.spawns) {
        expect(Math.abs(sp.x)).toBeLessThan(a.hx - 0.4);
        expect(Math.abs(sp.z)).toBeLessThan(a.hz - 0.4);
        for (const s of a.solids) {
          if (s.look === 'floor' || s.look === 'fence') continue;
          const reach = Math.hypot(s.half.x, s.half.z) + 0.4;
          expect(Math.hypot(sp.x - s.pos.x, sp.z - s.pos.z)).toBeGreaterThan(reach * 0.9);
        }
      }
    }
    expect(isArenaId('pasar')).toBe(true);
    expect(isArenaId('bulan')).toBe(false);
  });
});

describe('Bom Oper match', () => {
  it('carries each runner look and restyles it', () => {
    const m = new BomMatch({ runners: people(2), arena: 'halaman', rounds: 5, seed: 1 });
    expect(m.runner(1)!.look).toEqual(lookOfFruit(FRUITS[0]!));
    m.restyle(1, { look: lookAt(5) });
    expect(m.runner(1)!.look).toEqual(lookAt(5));
    expect(m.runner(2)!.look).toEqual(lookOfFruit(FRUITS[1]!));
  });

  it('drops the bomb on someone, lights a secret fuse and blows up the holder', () => {
    const m = new BomMatch({ runners: people(3), arena: 'halaman', rounds: 5, seed: 1 });
    const ev = toPlay(m);
    const drop = ev.find((e) => e.k === 'drop');
    expect(drop?.k === 'drop' && drop.ids).toHaveLength(1);
    expect(m.bombs).toHaveLength(1);
    const b = m.bombs[0]!;
    const [lo, hi] = m.fuseRange(0);
    expect(b.fuse).toBeGreaterThanOrEqual(lo);
    expect(b.fuse).toBeLessThanOrEqual(hi);
    const holder = b.holder;
    let boom: BomEvent | undefined;
    for (let i = 0; i < (hi + 1) * 60 && !boom; i++) {
      m.tick(STEP);
      boom = m.drainEvents().find((e) => e.k === 'boom');
    }
    expect(boom?.k === 'boom' && boom.id).toBe(holder);
    expect(m.runner(holder)!.lives).toBe(m.cfg.lives - 1);
    expect(m.phase).toBe('boom');
    const after = run(m, RULES.boom + RULES.score + 0.1);
    expect(after.some((e) => e.k === 'score')).toBe(true);
    expect(after.some((e) => e.k === 'round' && e.no === 1)).toBe(true);
  });

  it('passes to the nearest runner in reach, and never straight back', () => {
    const m = new BomMatch({ runners: people(2), arena: 'halaman', rounds: 5, seed: 2 });
    toPlay(m);
    const a = m.bombs[0]!.holder;
    const b = a === 1 ? 2 : 1;
    together(m, a, b);
    run(m, RULES.holdMin + 0.05);
    expect(m.pass(a)).toBe(true);
    expect(m.bombOf(b)).toBeDefined();
    expect(m.runner(a)!.stats.passes).toBe(1);
    expect(m.immuneLeft(m.runner(a)!)).toBeGreaterThan(1.5);
    run(m, RULES.holdMin + RULES.flight + 0.05);
    // Immune: the bomb cannot come back yet.
    expect(m.pass(b)).toBe(false);
    run(m, RULES.immune);
    expect(m.pass(b)).toBe(true);
    expect(m.bombOf(a)).toBeDefined();
  });

  it('refuses a pass with nobody in reach', () => {
    const m = new BomMatch({ runners: people(2), arena: 'pasar', rounds: 5, seed: 3 });
    toPlay(m);
    const a = m.bombs[0]!.holder;
    const b = a === 1 ? 2 : 1;
    together(m, a, b, RULES.passRange + 2);
    run(m, RULES.holdMin + 0.05);
    const ev: BomEvent[] = [];
    expect(m.pass(a)).toBe(false);
    ev.push(...m.drainEvents());
    expect(ev.some((e) => e.k === 'refused')).toBe(true);
  });

  it('lets the holder run a little faster than everyone else', () => {
    const m = new BomMatch({ runners: people(2), arena: 'atap', rounds: 5, seed: 4 });
    toPlay(m);
    const a = m.bombs[0]!.holder;
    const b = a === 1 ? 2 : 1;
    m.sim.place(a, v3(-8, 0.02, 0), 0);
    m.sim.place(b, v3(-8, 0.02, -2), 0);
    run(m, 0.6, () => {
      m.steer(a, 1, 0);
      m.steer(b, 1, 0);
    });
    const va = m.sim.body(a)!.vel.x;
    const vb = m.sim.body(b)!.vel.x;
    expect(va).toBeCloseTo(RULES.baseSpeed * RULES.holderBoost, 1);
    expect(vb).toBeCloseTo(RULES.baseSpeed, 1);
  });

  it('counts a pass just before the bang as nyaris', () => {
    const m = new BomMatch({ runners: people(2), arena: 'halaman', rounds: 5, seed: 5 });
    toPlay(m);
    const bomb = m.bombs[0]!;
    const a = bomb.holder;
    const b = a === 1 ? 2 : 1;
    together(m, a, b);
    bomb.litAt = m.sim.t - bomb.fuse + 0.4;
    bomb.heldSince = m.sim.t - 1;
    expect(m.pass(a)).toBe(true);
    const ev = m.drainEvents();
    expect(ev.some((e) => e.k === 'pass' && e.near)).toBe(true);
    expect(m.runner(a)!.stats.nearMisses).toBe(1);
  });

  it('knocks a runner out after their last life and ends when one is left', () => {
    const m = new BomMatch({ runners: people(2), arena: 'halaman', rounds: 9, seed: 6 });
    const victim = 1;
    let done = false;
    for (let round = 0; round < 3 && !done; round++) {
      toPlay(m);
      const bomb = m.bombs[0]!;
      bomb.holder = victim;
      bomb.litAt = m.sim.t - bomb.fuse;
      const ev = run(m, RULES.boom + RULES.score + 0.2);
      done = ev.some((e) => e.k === 'done');
    }
    expect(m.runner(victim)!.lives).toBe(0);
    expect(m.runner(victim)!.out).toBe(true);
    expect(m.phase).toBe('done');
    expect(m.standings()[0]!.id).toBe(2);
    expect(m.canReceive(m.runner(victim)!)).toBe(false);
  });

  it('drops two bombs in the final round and pauses the second fuse during the first bang', () => {
    const m = new BomMatch({ runners: people(4), arena: 'pasar', rounds: 1, seed: 7 });
    toPlay(m);
    expect(m.finalRound).toBe(true);
    expect(m.bombs).toHaveLength(2);
    expect(new Set(m.bombs.map((b) => b.holder)).size).toBe(2);
    const [first, second] = m.bombs;
    first!.litAt = m.sim.t - first!.fuse;
    second!.litAt = m.sim.t - second!.fuse + 1;
    const ev = run(m, 0.1);
    expect(ev.filter((e) => e.k === 'boom')).toHaveLength(1);
    run(m, RULES.boom + 0.1);
    expect(m.phase).toBe('play');
    expect(second!.exploded).toBe(false);
    const more = run(m, 1.2);
    expect(more.filter((e) => e.k === 'boom')).toHaveLength(1);
    const end = run(m, RULES.boom + RULES.score + 0.2);
    expect(end.some((e) => e.k === 'done')).toBe(true);
  });

  it('hands the bomb on when its holder leaves', () => {
    const m = new BomMatch({ runners: people(3), arena: 'halaman', rounds: 5, seed: 8 });
    toPlay(m);
    const holder = m.bombs[0]!.holder;
    m.removeRunner(holder);
    expect(m.runner(holder)).toBeUndefined();
    expect(m.bombs[0]!.exploded).toBe(false);
    expect(m.runner(m.bombs[0]!.holder)).toBeDefined();
  });

  it('gives a late joiner the weakest lives still in play', () => {
    const m = new BomMatch({ runners: people(2), arena: 'halaman', rounds: 5, seed: 9 });
    m.runner(1)!.lives = 1;
    m.addRunner(people(3)[2]!);
    expect(m.runner(3)!.lives).toBe(1);
    expect(m.sim.body(3)).toBeDefined();
  });
});

describe('Bom Oper levels', () => {
  it('maps Santai, Seru and Gila to their numbers (Seru when nothing is picked)', () => {
    const santai = bomConfig('santai');
    const seru = bomConfig('seru');
    const gila = bomConfig('gila');
    expect(santai).toMatchObject({ lives: 3, dash: null, whiffLock: 0, fuseHint: false });
    expect(seru.lives).toBe(2);
    expect(seru.dash).not.toBeNull();
    expect(seru.fuseHint).toBe(false);
    expect(gila.fuseHint).toBe(true);
    expect(gila.fuseLast[1]).toBeLessThan(seru.fuseLast[1]);
    expect(gila.dash!.cooldown).toBeLessThan(seru.dash!.cooldown);
    const m = new BomMatch({ runners: people(2), arena: 'halaman', rounds: 5, seed: 1 });
    expect(m.cfg.level).toBe('seru');
    expect(m.runner(1)!.lives).toBe(2);
  });

  it('shortens the secret fuse every round', () => {
    for (const level of ['santai', 'seru', 'gila'] as const) {
      const m = new BomMatch({ runners: people(3), arena: 'halaman', rounds: 5, seed: 1, level });
      for (let no = 1; no < 5; no++) {
        expect(m.fuseRange(no)[0]).toBeLessThanOrEqual(m.fuseRange(no - 1)[0]);
        expect(m.fuseRange(no)[1]).toBeLessThan(m.fuseRange(no - 1)[1]);
      }
    }
  });

  it('adds a second bomb from round 4 with four or more in on Seru, and announces it', () => {
    const m = new BomMatch({ runners: people(5), arena: 'pasar', rounds: 5, seed: 2, level: 'seru' });
    expect([0, 1, 2, 3, 4].map((no) => m.bombsFor(no))).toEqual([1, 1, 1, 2, 2]);
    const santai = new BomMatch({ runners: people(5), arena: 'pasar', rounds: 5, seed: 2, level: 'santai' });
    expect([0, 1, 2, 3, 4].map((no) => santai.bombsFor(no))).toEqual([1, 1, 1, 1, 2]);
    const gila = new BomMatch({ runners: people(5), arena: 'pasar', rounds: 5, seed: 2, level: 'gila' });
    expect(gila.bombsFor(2)).toBe(2);
    const three = new BomMatch({ runners: people(3), arena: 'pasar', rounds: 5, seed: 2, level: 'gila' });
    expect([2, 3, 4].map((no) => three.bombsFor(no))).toEqual([1, 1, 2]);
    // The round cards tell what is new: first, shorter fuse, two bombs, the final.
    const notes: string[] = [m.roundNote];
    for (let round = 0; round < 5; round++) {
      toPlay(m);
      expect(m.bombs).toHaveLength(m.roundBombs);
      // Nobody loses a life: the bombs go off with their holders far away... then the next round.
      for (const r of m.runners) r.lives = 9;
      for (const b of m.bombs) b.litAt = m.sim.t - b.fuse;
      // Run until the next round card (or the end).
      for (let i = 0; i < 20 * 60; i++) {
        m.tick(STEP);
        const e = m.drainEvents().find((x) => x.k === 'round' || x.k === 'done');
        if (e?.k === 'round') notes.push(e.note);
        if (e) break;
      }
    }
    expect(notes).toEqual(['first', 'shorter', 'shorter', 'two', 'final']);
  });

  it('gives Seru and Gila a NGEBUT burst with a cooldown, and Santai none', () => {
    const m = new BomMatch({ runners: people(2), arena: 'atap', rounds: 5, seed: 4, level: 'seru' });
    toPlay(m);
    const a = m.bombs[0]!.holder;
    const b = a === 1 ? 2 : 1;
    m.sim.place(a, v3(-8, 0.02, 0), 0);
    m.sim.place(b, v3(-8, 0.02, -2.5), 0);
    run(m, 0.5, () => {
      m.steer(a, 1, 0);
      m.steer(b, 1, 0);
    });
    expect(m.dash(b)).toBe(true);
    expect(m.dash(b)).toBe(false);
    run(m, 0.2, () => {
      m.steer(a, 1, 0);
      m.steer(b, 1, 0);
    });
    // The dashing runner outruns even the holder for a moment.
    expect(m.sim.body(b)!.vel.x).toBeGreaterThan(m.sim.body(a)!.vel.x + 1);
    expect(m.runner(b)!.stats.dashes).toBe(1);
    expect(m.dashLeft(m.runner(b)!)).toBeGreaterThan(0);
    run(m, m.cfg.dash!.cooldown);
    expect(m.dash(b)).toBe(true);
    const santai = new BomMatch({ runners: people(2), arena: 'atap', rounds: 5, seed: 4, level: 'santai' });
    toPlay(santai);
    expect(santai.dash(1)).toBe(false);
  });

  it('locks OPER after a miss on Seru and Gila while the fuse keeps burning', () => {
    const m = new BomMatch({ runners: people(2), arena: 'pasar', rounds: 5, seed: 3, level: 'gila' });
    toPlay(m);
    const a = m.bombs[0]!.holder;
    const b = a === 1 ? 2 : 1;
    together(m, a, b, RULES.passRange + 2);
    run(m, RULES.holdMin + 0.05);
    expect(m.pass(a)).toBe(false);
    const miss = m.drainEvents().find((e) => e.k === 'refused');
    expect(miss?.k === 'refused' && miss.lock).toBe(m.cfg.whiffLock);
    together(m, a, b);
    expect(m.pass(a)).toBe(false);
    expect(m.passLocked(m.runner(a)!)).toBeGreaterThan(0);
    run(m, m.cfg.whiffLock + 0.05);
    together(m, a, b);
    expect(m.pass(a)).toBe(true);

    const santai = new BomMatch({ runners: people(2), arena: 'pasar', rounds: 5, seed: 3, level: 'santai' });
    toPlay(santai);
    const sa = santai.bombs[0]!.holder;
    const sb = sa === 1 ? 2 : 1;
    together(santai, sa, sb, RULES.passRange + 2);
    run(santai, RULES.holdMin + 0.05);
    expect(santai.pass(sa)).toBe(false);
    together(santai, sa, sb);
    expect(santai.pass(sa)).toBe(true);
  });

  it('hints the fuse left only on Gila, from the real secret fuse', () => {
    const m = new BomMatch({ runners: people(2), arena: 'halaman', rounds: 5, seed: 5, level: 'gila' });
    toPlay(m);
    const bomb = m.bombs[0]!;
    bomb.litAt = m.sim.t - bomb.fuse + RULES.hintLong + 1;
    expect(m.fuseBand(bomb)).toBe('long');
    bomb.litAt = m.sim.t - bomb.fuse + 4;
    expect(m.fuseBand(bomb)).toBe('mid');
    bomb.litAt = m.sim.t - bomb.fuse + 1;
    expect(m.fuseBand(bomb)).toBe('short');
    const seru = new BomMatch({ runners: people(2), arena: 'halaman', rounds: 5, seed: 5, level: 'seru' });
    toPlay(seru);
    expect(seru.fuseBand(seru.bombs[0]!)).toBeNull();
  });

  it('calls out runners who were in reach at the bang, and counts BUM-free streaks', () => {
    const m = new BomMatch({ runners: people(3), arena: 'halaman', rounds: 9, seed: 6 });
    toPlay(m);
    const bomb = m.bombs[0]!;
    const others = m.runners.filter((r) => r.id !== bomb.holder);
    together(m, bomb.holder, others[0]!.id, 1.5);
    m.sim.place(others[1]!.id, v3(8, 0.02, -4), 0);
    bomb.litAt = m.sim.t - bomb.fuse;
    const ev = run(m, RULES.boom + RULES.score - 0.2);
    const esc = ev.find((e) => e.k === 'escape');
    expect(esc?.k === 'escape' && esc.ids).toEqual([others[0]!.id]);
    expect(others[0]!.stats.escapes).toBe(1);
    expect(others[1]!.stats.streak).toBe(1);
    expect(m.runner(bomb.holder)!.stats.streak).toBe(0);
  });
});

describe('Bom Oper results', () => {
  it('explains a tie on lives instead of deciding it silently', () => {
    const m = new BomMatch({ runners: people(3), arena: 'halaman', rounds: 5, seed: 1, level: 'seru' });
    const [a, b, c] = m.runners;
    a!.lives = 1;
    b!.lives = 1;
    c!.lives = 0;
    c!.out = true;
    c!.stats.outRound = 3;
    a!.stats.holdTime = 9.2;
    b!.stats.holdTime = 14.6;
    const order = m.standings();
    expect(order.map((r) => r.id)).toEqual([a!.id, b!.id, c!.id]);
    expect(tieNote(order)).toBe('Seri nyawa: P1 lebih sebentar pegang bom dari P2 (9,2 lawan 14,6 detik)');
    expect(placeWhy(order, 0)).toContain('kamu lebih sebentar pegang bom');
    expect(placeWhy(order, 1)).toContain('P1 lebih sebentar pegang bom');
    expect(placeWhy(order, 2)).toBeNull();
    const result = buildResult(m, pickAwards(m), []);
    expect(result.subtitle).toContain('Seri nyawa');
    expect(result.ranking.map((x) => x.rank)).toEqual([1, 2, 3]);
    expect(result.ranking[0]!.label).toContain('pegang bom 9,2 dtk');
    expect(result.ranking[2]!.label).toBe('0 nyawa');
  });
});

describe('Bom Oper computer runners', () => {
  it('use NGEBUT where the level has it', () => {
    const m = new BomMatch({ runners: people(4), arena: 'halaman', rounds: 5, seed: 12, level: 'gila' });
    for (const r of m.runners) m.setPilot(r.id, new BomBrain(0.9, rng(r.id)));
    toPlay(m);
    run(m, 10);
    expect(m.runners.some((r) => r.stats.dashes > 0)).toBe(true);
  });

  it('chase with the bomb and pass it on', () => {
    const m = new BomMatch({ runners: people(3), arena: 'halaman', rounds: 5, seed: 10 });
    for (const r of m.runners) m.setPilot(r.id, new BomBrain(0.8, rng(r.id)));
    toPlay(m);
    const ev = run(m, 12);
    expect(ev.some((e) => e.k === 'pass')).toBe(true);
  });

  it('run away from the holder', () => {
    const m = new BomMatch({ runners: people(2), arena: 'atap', rounds: 5, seed: 11 });
    toPlay(m);
    const holder = m.bombs[0]!.holder;
    const other = holder === 1 ? 2 : 1;
    m.setPilot(other, new BomBrain(0.9, rng(3)));
    m.sim.place(holder, v3(0, 0.02, 4.5), 0);
    m.sim.place(other, v3(2, 0.02, 4.5), 0);
    run(m, 0.8);
    const h = m.sim.body(holder)!.pos;
    const o = m.sim.body(other)!.pos;
    expect(Math.hypot(o.x - h.x, o.z - h.z)).toBeGreaterThan(3);
  });
});
