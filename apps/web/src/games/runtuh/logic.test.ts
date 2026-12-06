import { type Fruit, lookAt, lookOfFruit } from '@hoorah/protocol';
import { describe, expect, it } from 'vitest';
import { rng } from '../../shared/kotak/math';
import {
  COLS,
  colorLayout,
  evalSum,
  MIX_DECOYS,
  makeSum,
  mixLayout,
  numberLayout,
  randomFaces,
  SUM_STEPS,
  spreadTiles,
  startTiles,
  symbolLayout,
  TILES,
  tileAt,
  tileCenter,
} from './arena';
import { ContestantBrain, levelSkill } from './brain';
import {
  LEVEL_RULES,
  lineupFor,
  MAX_ROUNDS,
  type PlayerInfo,
  RULES,
  RuntuhMatch,
  SURVIVE_POINTS,
  TIMING,
} from './logic';
import { sumText } from './strings';

const FRUITS: Fruit[] = ['jeruk', 'semangka', 'durian', 'nanas', 'mangga', 'stroberi', 'alpukat', 'rambutan'];
const DT = 1 / 60;

function players(n: number, cpu = false): PlayerInfo[] {
  return Array.from({ length: n }, (_, i) => ({
    id: i + 1,
    name: `P${i + 1}`,
    fruit: FRUITS[i]!,
    look: lookOfFruit(FRUITS[i]!),
    color: '#2F8CFF',
    cpu,
  }));
}

function runUntil(m: RuntuhMatch, done: () => boolean, maxSeconds: number): void {
  for (let i = 0; i < maxSeconds / DT && !done(); i++) m.tick(DT);
}

describe('stage layouts', () => {
  const rnd = rng(4);

  it('maps tiles to positions and back', () => {
    for (let i = 0; i < TILES; i++) {
      const c = tileCenter(i);
      expect(tileAt(c.x, c.z)).toBe(i);
    }
    expect(tileAt(100, 0)).toBe(-1);
    expect(new Set(startTiles(8)).size).toBe(8);
  });

  it('makes exactly the targets answer a colour, symbol or number call', () => {
    const faces = randomFaces(rnd);
    const targets = spreadTiles(6, rnd);
    expect(new Set(targets).size).toBe(6);
    const byColor = colorLayout(faces, 'kuning', targets, rnd);
    expect(byColor.flatMap((f, i) => (f.color === 'kuning' ? [i] : [])).sort()).toEqual([...targets].sort());
    const bySymbol = symbolLayout(faces, 'hati', targets, rnd);
    expect(bySymbol.flatMap((f, i) => (f.symbol === 'hati' ? [i] : [])).sort()).toEqual([...targets].sort());
    const byNumber = numberLayout(faces, 7, targets, rnd);
    expect(byNumber.flatMap((f, i) => (f.number === 7 ? [i] : [])).sort()).toEqual([...targets].sort());
  });

  it('asks sums of rising difficulty, always with a one-digit answer from 2 to 9', () => {
    for (let k = 0; k < SUM_STEPS; k++)
      for (let i = 0; i < 80; i++) {
        const s = makeSum(k, rnd);
        expect(evalSum(s.terms, s.ops)).toBe(s.answer);
        expect(s.ops).toHaveLength(s.terms.length - 1);
        expect(s.answer).toBeGreaterThanOrEqual(2);
        expect(s.answer).toBeLessThanOrEqual(9);
        for (const t of s.terms) expect(Number.isInteger(t) && t >= 1).toBe(true);
        const top = Math.max(...s.terms);
        // Steps 0-1 stay in one digit; from step 2 a two-digit number joins (step 5 multiplies).
        if (k <= 1) expect(top).toBeLessThanOrEqual(9);
        else if (k !== 5) expect(top).toBeGreaterThanOrEqual(10);
      }
    expect(makeSum(5, rnd).ops).toContain('×');
    expect(makeSum(6, rnd).ops).toEqual([':']);
    expect(sumText({ terms: [4, 5, 13], ops: ['×', '-'], answer: 7 })).toBe('4 × 5 − 13');
    expect(evalSum([14, 7, 13], ['+', '-'])).toBe(8);
    expect(evalSum([42, 7], [':'])).toBe(6);
  });

  it('a combined call needs both the colour and the number; decoys carry only one', () => {
    for (let k = 0; k < 20; k++) {
      const targets = spreadTiles(3, rnd);
      const faces = mixLayout(randomFaces(rnd), 'merah', 6, targets, rnd);
      const both = faces.flatMap((f, i) => (f.color === 'merah' && f.number === 6 ? [i] : []));
      expect(both.sort()).toEqual([...targets].sort());
      expect(faces.filter((f) => f.number === 6 && f.color !== 'merah').length).toBeGreaterThanOrEqual(
        MIX_DECOYS,
      );
      expect(faces.filter((f) => f.color === 'merah' && f.number !== 6).length).toBeGreaterThanOrEqual(
        MIX_DECOYS,
      );
    }
  });

  it('near decoys (Gila) lean on the answer plus or minus one', () => {
    const targets = spreadTiles(3, rnd);
    const near = numberLayout(randomFaces(rnd), 5, targets, rnd, true);
    const close = near.filter((f) => f.number === 4 || f.number === 6).length;
    expect(close).toBeGreaterThan(8);
    expect(near.flatMap((f, i) => (f.number === 5 ? [i] : [])).sort()).toEqual([...targets].sort());
  });
});

describe('lantai runtuh rounds', () => {
  it('carries each player look and restyles it', () => {
    const m = new RuntuhMatch({ players: players(2), seed: 1 });
    expect(m.player(1)!.look).toEqual(lookOfFruit('jeruk'));
    m.restyle(1, { look: lookAt(5) });
    expect(m.player(1)!.look).toEqual(lookAt(5));
    expect(m.player(2)!.look).toEqual(lookOfFruit('semangka'));
  });

  it('plays seven rules in order with the dark final last', () => {
    const easy = new RuntuhMatch({ players: players(2), seed: 1, level: 'santai' });
    expect(easy.rules).toEqual(RULES.filter((r) => r !== 'campur'));
    expect(easy.drainEvents()[0]).toMatchObject({ k: 'round', no: 0, rule: 'acak' });
    const short = new RuntuhMatch({ players: players(2), seed: 1, rounds: 4, level: 'santai' });
    expect(short.rules).toEqual(['acak', 'angka', 'warna', 'gelap']);
    // Seru (the default) and Gila: no luck-only opener, a combined round before the dark final.
    const m = new RuntuhMatch({ players: players(2), seed: 1 });
    expect(m.level).toBe('seru');
    expect(m.rules).toEqual(['warna', 'simbol', 'angka', 'diam', 'gelombang', 'campur', 'gelap']);
    expect(m.rules).toHaveLength(MAX_ROUNDS);
    expect(lineupFor('gila', 4)).toEqual(['warna', 'simbol', 'campur', 'gelap']);
    expect(lineupFor('seru', 2)).toEqual(['warna', 'gelap']);
    expect(lineupFor('seru', 1)).toEqual(['gelap']);
  });

  it('tightens every call on harder levels: less time, fewer safe tiles, harder sums, more calls on Gila', () => {
    for (const rule of ['angka', 'warna', 'simbol', 'campur', 'gelap'] as const) {
      const s = LEVEL_RULES.santai.calls[rule];
      const r = LEVEL_RULES.seru.calls[rule];
      const g = LEVEL_RULES.gila.calls[rule];
      expect(r.counts[0]).toBeLessThanOrEqual(s.counts[0]!);
      expect(g.counts[0]).toBeLessThan(r.counts[0]!);
      expect(Math.max(...g.safe)).toBeLessThanOrEqual(Math.max(...r.safe));
      expect(Math.max(...r.safe)).toBeLessThanOrEqual(Math.max(...s.safe));
      expect(g.counts).toHaveLength(4);
      // Within a round each call is quicker than the one before.
      for (const plan of [s, r, g])
        for (let i = 1; i < plan.counts.length; i++) expect(plan.counts[i]).toBeLessThan(plan.counts[i - 1]!);
    }
    expect(Math.min(...LEVEL_RULES.gila.calls.warna.counts)).toBeLessThanOrEqual(2.5);
    expect(Math.max(...LEVEL_RULES.gila.calls.angka.sums!)).toBeGreaterThan(
      Math.max(...LEVEL_RULES.seru.calls.angka.sums!),
    );
    expect(Math.max(...LEVEL_RULES.seru.calls.angka.sums!)).toBeGreaterThan(
      Math.max(...LEVEL_RULES.santai.calls.angka.sums!),
    );
  });

  it('squeezes the countdowns towards the last round on Seru and Gila only', () => {
    const plan = (level: 'santai' | 'gila', rounds: number) => {
      const m = new RuntuhMatch({ players: players(1), seed: 9, level, rounds });
      return m;
    };
    // A two-round Gila session: Warna is round 1 of 2 (no squeeze yet), Gelap the last.
    const g = plan('gila', 7);
    expect(g.squeeze).toBe(1);
    expect(g.calls.map((c) => c.count)).toEqual([...LEVEL_RULES.gila.calls.warna.counts]);
    runUntil(g, () => g.rule === 'campur' && g.phase === 'intro', 400);
    expect(g.squeeze).toBeLessThan(1);
    expect(g.calls[0]!.count).toBeLessThan(LEVEL_RULES.gila.calls.campur.counts[0]!);
    expect(g.calls.every((c) => c.color !== undefined && c.sum !== undefined)).toBe(true);
    const s = plan('santai', 7);
    runUntil(s, () => s.rule === 'gelap', 600);
    expect(s.squeeze).toBe(1);
  }, 30_000);

  it('holds everyone still during the rule card, then lets them move', () => {
    const m = new RuntuhMatch({ players: players(1), seed: 2 });
    const b = m.sim.body(1)!;
    const x0 = b.pos.x;
    m.steer(1, 1, 0);
    runUntil(m, () => m.phase === 'play', 5);
    expect(b.pos.x).toBeCloseTo(x0, 3);
    m.steer(1, 1, 0);
    runUntil(m, () => false, 0.3);
    expect(b.pos.x).toBeGreaterThan(x0 + 0.5);
  });

  it('drops every tile but the answer in a colour call', () => {
    const m = new RuntuhMatch({ players: players(1), seed: 3, rounds: 4 });
    runUntil(m, () => m.rule === 'warna' && m.phase === 'play' && m.callStage === 'count', 120);
    const call = m.call!;
    expect(call.color).toBeDefined();
    const targets = new Set(call.targets);
    for (let i = 0; i < TILES; i++) expect(m.faces[i]!.color === call.color).toBe(targets.has(i));
    // Stand on a target and wait for the drop.
    const t = tileCenter(call.targets[0]!);
    m.sim.place(1, { x: t.x, y: 0, z: t.z });
    runUntil(m, () => m.callStage === 'drop', 10);
    runUntil(m, () => false, 0.8);
    for (let i = 0; i < TILES; i++) expect(m.sim.solids[i]!.state === 'gone').toBe(!targets.has(i));
    expect(m.player(1)!.out).toBe(false);
    runUntil(m, () => m.callStage === 'rest', 5);
    expect(m.sim.solids.every((s) => s.state === 'solid')).toBe(true);
  });

  it('Santai: a fall keeps the points for the time survived; standing scores 50, the final double', () => {
    const m = new RuntuhMatch({ players: players(2), seed: 5, rounds: 2, level: 'santai' });
    runUntil(m, () => m.phase === 'play', 5);
    runUntil(m, () => false, 10);
    // Player 2 steps off the stage.
    m.sim.place(2, { x: 30, y: 0, z: 0 });
    runUntil(m, () => m.player(2)!.out, 3);
    const fall = m.drainEvents().find((e) => e.k === 'fall');
    expect(fall).toMatchObject({ k: 'fall', id: 2, by: null });
    // Player 1 stays on whatever is solid until the round ends.
    for (let i = 0; i < 40 / DT && m.phase === 'play'; i++) {
      const b = m.sim.body(1)!;
      const here = tileAt(b.pos.x, b.pos.z);
      if (here < 0 || m.sim.solids[here]!.state !== 'solid') {
        const safe = m.sim.solids.find((s) => s.state === 'solid');
        if (safe) m.sim.place(1, { x: safe.def.pos.x, y: 0, z: safe.def.pos.z });
      }
      m.tick(DT);
    }
    const p1 = m.player(1)!;
    const p2 = m.player(2)!;
    expect(p1.rounds[0]).toBe(SURVIVE_POINTS);
    expect(p2.rounds[0]).toBeGreaterThanOrEqual(10);
    expect(p2.rounds[0]).toBeLessThan(SURVIVE_POINTS);
    expect(p2.rounds[0]! % 5).toBe(0);
    // Everyone is back for the next round.
    runUntil(m, () => m.phase === 'intro' || m.round === 1, TIMING.end + 1);
    expect(m.player(2)!.out).toBe(false);
    expect(m.isFinal).toBe(true);
    expect(m.multiplier).toBe(2);
    expect(p1.streak).toBe(1);
    expect(p2.streak).toBe(0);
  });

  it('Seru and Gila: a fall forfeits the round; survivors build a streak', () => {
    for (const level of ['seru', 'gila'] as const) {
      const m = new RuntuhMatch({ players: players(2), seed: 5, rounds: 3, level });
      runUntil(m, () => m.phase === 'play', 5);
      runUntil(m, () => false, 2);
      m.sim.place(2, { x: 30, y: 0, z: 0 });
      runUntil(m, () => m.player(2)!.out, 3);
      expect(m.roundPoints(m.player(2)!)).toBe(0);
      // Player 1 stands on a safe tile through every call.
      for (let i = 0; i < 60 / DT && m.round === 0; i++) {
        const safe = m.safeTiles()[0];
        const b = m.sim.body(1)!;
        if (safe !== undefined && tileAt(b.pos.x, b.pos.z) !== safe) {
          const c = tileCenter(safe);
          m.sim.place(1, { x: c.x, y: 0, z: c.z });
        }
        m.tick(DT);
      }
      expect(m.player(2)!.rounds[0]).toBe(0);
      expect(m.player(1)!.rounds[0]).toBe(SURVIVE_POINTS);
      expect(m.player(1)!.streak).toBe(1);
      expect(m.player(1)!.stats.bestStreak).toBe(1);
    }
  });

  it('says "Hampir!" for a fall a hair from a safe tile, not for a fall far away', () => {
    const m = new RuntuhMatch({ players: players(2), seed: 11, level: 'seru' });
    runUntil(m, () => m.phase === 'play' && m.callStage === 'count', 10);
    const call = m.call!;
    // Player 1 waits right next to a safe tile's edge, player 2 far from every safe tile.
    const t = tileCenter(call.targets[0]!);
    const half = 1 - 0.06;
    const side = t.x > 0 ? -1 : 1;
    m.sim.place(1, { x: t.x + side * (half + 0.5), y: 0, z: t.z });
    // Before the drop every tile is safe to stand on.
    expect(m.gapToSafe(t.x + side * (half + 0.5), t.z)).toBe(0);
    let far = -1;
    let farGap = 0;
    for (let i = 0; i < TILES; i++) {
      const c = tileCenter(i);
      const gap = Math.min(
        ...call.targets.map((k) => Math.hypot(tileCenter(k).x - c.x, tileCenter(k).z - c.z)),
      );
      if (gap > farGap) {
        farGap = gap;
        far = i;
      }
    }
    const f = tileCenter(far);
    m.sim.place(2, { x: f.x, y: 0, z: f.z });
    m.drainEvents();
    runUntil(m, () => m.player(1)!.out && m.player(2)!.out, 12);
    const almost = m.drainEvents().filter((e) => e.k === 'almost');
    expect(almost).toHaveLength(1);
    expect(almost[0]).toMatchObject({ k: 'almost', id: 1 });
    expect(m.player(1)!.almost).toBeCloseTo(0.5 / m.sim.tuning.speed, 1);
    expect(m.player(2)!.almost).toBeNull();
    expect(m.player(1)!.stats.almosts).toBe(1);
  });

  it('announces the last call of a call round on Seru and Gila, not on Santai', () => {
    const count = (level: 'santai' | 'seru') => {
      const m = new RuntuhMatch({ players: players(1), seed: 4, level, rounds: 2 });
      m.setPilot(1, new ContestantBrain(0.95, rng(3)));
      let n = 0;
      for (let i = 0; i < 60 / DT && m.round === 0; i++) {
        m.tick(DT);
        n += m.drainEvents().filter((e) => e.k === 'lastCall').length;
      }
      return n;
    };
    expect(count('seru')).toBe(1);
    expect(count('santai')).toBe(0);
  });

  it('DORONG shoves the player in front and then rests 3 seconds', () => {
    const m = new RuntuhMatch({ players: players(2), seed: 6 });
    runUntil(m, () => m.phase === 'play', 5);
    const c = tileCenter(2 * COLS + 3);
    m.sim.place(1, { x: c.x - 0.5, y: 0, z: c.z }, Math.PI / 2);
    m.sim.place(2, { x: c.x + 0.7, y: 0, z: c.z });
    m.drainEvents();
    expect(m.push(1)).toBe(true);
    expect(m.drainEvents()).toContainEqual({ k: 'push', id: 1, target: 2 });
    expect(m.sim.body(2)!.stunLeft).toBeGreaterThan(0);
    expect(m.push(1)).toBe(false);
    expect(m.pushRest(1)).toBeGreaterThan(2.9);
    runUntil(m, () => false, TIMING.pushCooldown + 0.1);
    expect(m.pushRest(1)).toBe(0);
    expect(m.player(1)!.stats.pushHits).toBe(1);
  });

  it('credits the pusher when the shoved player falls off the edge', () => {
    const m = new RuntuhMatch({ players: players(2), seed: 7 });
    runUntil(m, () => m.phase === 'play', 5);
    // Right edge of the stage, pushing towards +x.
    const edge = tileCenter(2 * COLS + COLS - 1);
    m.sim.place(1, { x: edge.x - 0.2, y: 0, z: edge.z }, Math.PI / 2);
    m.sim.place(2, { x: edge.x + 0.6, y: 0, z: edge.z });
    m.push(1);
    runUntil(m, () => m.player(2)!.out, 3);
    expect(m.player(2)!.out).toBe(true);
    expect(m.player(1)!.stats.knockouts).toBe(1);
  });

  it('computer contestants survive most calls and the session ends', () => {
    const m = new RuntuhMatch({ players: players(4, true), seed: 2026, level: 'santai' });
    let seed = 1;
    for (const p of m.players) m.setPilot(p.id, new ContestantBrain(0.85, rng(seed++)));
    let elapsed = 0;
    for (let i = 0; i < 400 / DT && m.phase !== 'done'; i++) {
      m.tick(DT);
      elapsed += DT;
    }
    expect(m.phase).toBe('done');
    // About five minutes for seven rounds.
    expect(elapsed).toBeGreaterThan(200);
    expect(elapsed).toBeLessThan(330);
    const survived = m.players.reduce((s, p) => s + p.stats.survived, 0);
    expect(survived).toBeGreaterThan(m.players.length * 2);
    for (const p of m.players) expect(p.rounds).toHaveLength(7);
  }, 30_000);

  it('sharp computer contestants still survive some Gila rounds, and the session ends', () => {
    const m = new RuntuhMatch({ players: players(4, true), seed: 77, level: 'gila' });
    let seed = 1;
    for (const p of m.players) m.setPilot(p.id, new ContestantBrain(levelSkill(0.7, 'gila'), rng(seed++)));
    for (let i = 0; i < 420 / DT && m.phase !== 'done'; i++) m.tick(DT);
    expect(m.phase).toBe('done');
    const survived = m.players.reduce((s, p) => s + p.stats.survived, 0);
    expect(survived).toBeGreaterThan(m.players.length);
    for (const p of m.players) expect(p.rounds).toHaveLength(7);
  }, 30_000);
});
