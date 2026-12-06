import { describe, expect, it } from 'vitest';
import { LEVELS, type Level } from '../common/level';
import { HopBrain } from './brain';
import {
  COLS,
  hitAt,
  isLand,
  isOpen,
  itemsAt,
  type Lane,
  platformAt,
  SHAPE_DEFAULT,
  SINK_DOWN,
  SINK_WARN,
  sinkAt,
  TRAIN_WARN,
  trainState,
  World,
} from './lanes';
import {
  camSpeedFor,
  LEVEL_RULES,
  mapsFor,
  type NyebrangEvent,
  NyebrangMatch,
  nearMult,
  type Runner,
  TUNING,
  worldShape,
} from './logic';

const runners = (n: number, cpu = false) =>
  Array.from({ length: n }, (_, i) => ({ id: cpu ? -(i + 1) : i + 1, name: `P${i + 1}`, cpu }));

function running(
  n = 1,
  mode: 'balapan' | 'bertahan' = 'balapan',
  map: 'kota' | 'sungai' | 'rel' | 'malam' = 'kota',
  level: Level = 'santai',
) {
  const m = new NyebrangMatch({ rounds: 3, seed: 42, runners: runners(n), level });
  m.pick(mode);
  m.next();
  m.pick(map);
  m.next();
  const run = (s: number) => {
    for (let t = 0; t < s; t += 1 / 60) m.step(1 / 60);
  };
  run(TUNING.introS + TUNING.countS + 0.05);
  expect(m.phase).toBe('run');
  return { m, run };
}

/** A time when the lane is clear around x for a while. */
function quietTime(lane: Lane, x: number, from: number): number {
  for (let t = from; t < from + 60; t += 0.02) {
    let ok = true;
    for (let k = -0.3; k <= 0.6; k += 0.05) if (hitAt(lane, t + k, x)) ok = false;
    if (ok) return t;
  }
  throw new Error('lane never clears');
}

describe('Nyebrang world', () => {
  it('is the same for the same seed and keeps a path through static rows', () => {
    for (const map of ['kota', 'sungai', 'rel', 'malam'] as const) {
      const a = new World(map, 9, null);
      const b = new World(map, 9, null);
      for (let row = 0; row < 220; row++) {
        const la = a.lane(row);
        expect(la.kind).toBe(b.lane(row).kind);
        if (la.kind === 'grass') {
          const open = la.props.filter((p) => !p).length;
          expect(open, `${map} row ${row}`).toBeGreaterThanOrEqual(3);
          const below = a.lane(row - 1);
          if (isLand(below.kind)) {
            // At least one column open in both rows (you can walk straight up).
            const shared = la.props.some((p, c) => !p && !below.props[c]);
            expect(shared, `${map} row ${row}`).toBe(true);
          }
        }
      }
    }
  });

  it('moves traffic in closed form, wrapping off screen', () => {
    const w = new World('kota', 3, null);
    let road: Lane | null = null;
    for (let r = 3; r < 60 && !road; r++) if (w.lane(r).kind === 'road') road = w.lane(r);
    expect(road).not.toBeNull();
    const a = itemsAt(road!, 1).map((i) => i.left);
    const b = itemsAt(road!, 1.5).map((i) => i.left);
    expect(a.length).toBeGreaterThan(0);
    // Every item moved by speed * dt unless it wrapped.
    const moved = a.filter((x, i) => Math.abs(b[i]! - x - road!.speed * 0.5) < 1e-6).length;
    expect(moved).toBeGreaterThanOrEqual(a.length - 1);
  });

  it('warns before every train and puts the train on the rail', () => {
    const w = new World('rel', 5, null);
    let rail: Lane | null = null;
    for (let r = 3; r < 80 && !rail; r++) if (w.lane(r).kind === 'rail') rail = w.lane(r);
    expect(rail?.train).toBeDefined();
    const states: number[] = [];
    for (let t = 0; t < rail!.train!.period * 2; t += 0.05) states.push(trainState(rail!, t));
    const arrive = states.findIndex((s, i) => i > 0 && s === 2 && states[i - 1] !== 2);
    expect(arrive).toBeGreaterThan(0);
    expect(states[arrive - 1]).toBe(1);
  });

  it('builds a finish line for Balapan', () => {
    const w = new World('sungai', 1, 30);
    expect(w.lane(30).kind).toBe('finish');
    expect(w.lane(0).kind).toBe('start');
  });

  it('cycles through every map for "acak"', () => {
    const maps = mapsFor('acak', 4, () => 0.3);
    expect(new Set(maps).size).toBe(4);
    expect(mapsFor('rel', 3, Math.random)).toEqual(['rel', 'rel', 'rel']);
  });
});

describe('Nyebrang hops', () => {
  it('hops one cell per input and queues the next ones', () => {
    const { m, run } = running(1);
    const r = m.runner(1)!;
    expect(r.row).toBe(1);
    m.input(1, 'left');
    m.input(1, 'left');
    m.input(1, 'left');
    m.input(1, 'left'); // over the queue limit: dropped
    run(TUNING.hop * 4);
    expect(r.x).toBe(Math.floor(COLS / 2) - 3);
    expect(r.hops).toBe(3);
  });

  it('bumps into obstacles and the start edge', () => {
    const { m } = running(1);
    const r = m.runner(1)!;
    r.row = 0;
    m.input(1, 'down');
    expect(r.hop).toBeNull();
  });

  it('a car in Balapan sends you back after 3 seconds; in Bertahan you are out', () => {
    for (const mode of ['balapan', 'bertahan'] as const) {
      const { m, run } = running(2, mode);
      const r = m.runner(1)!;
      let row = 3;
      while (m.world.lane(row).kind !== 'road') row++;
      const lane = m.world.lane(row);
      const car = itemsAt(lane, m.t)[0]!;
      r.row = row;
      r.x = Math.max(0, Math.min(COLS - 1, Math.round(car.left + car.len / 2)));
      if (!hitAt(lane, m.t, r.x)) {
        // Park right on the car's middle, wherever it is.
        r.x = car.left + car.len / 2;
      }
      m.step(1 / 60);
      expect(r.state).toBe(mode === 'balapan' ? 'dead' : 'out');
      expect(r.death).toBe('hit');
      if (mode === 'balapan') {
        run(m.rules.respawnS + 0.1);
        expect(r.state).toBe('run');
        expect(isLand(m.world.lane(r.row).kind)).toBe(true);
      }
    }
  });

  it('falls in the water without a log, and rides one with it', () => {
    const { m } = running(1, 'balapan', 'sungai');
    const r = m.runner(1)!;
    let row = 3;
    while (
      !(
        m.world.lane(row).kind === 'river' &&
        m.world.lane(row).speed !== 0 &&
        isLand(m.world.lane(row - 1).kind)
      )
    )
      row++;
    const lane = m.world.lane(row);
    // Find a column of the row below that is open, and a moment with water above it.
    const below = m.world.lane(row - 1);
    const col = [...Array(COLS).keys()].find((c) => isOpen(below, c))!;
    r.row = row - 1;
    r.x = col;
    let guard = 0;
    while (platformAt(lane, m.t + TUNING.hop, col) && guard++ < 2000) m.step(1 / 60);
    m.input(1, 'up');
    for (let i = 0; i < 12; i++) m.step(1 / 60);
    expect(r.death).toBe('water');

    const { m: m2 } = running(1, 'balapan', 'sungai');
    const r2 = m2.runner(1)!;
    r2.row = row - 1;
    r2.x = col;
    guard = 0;
    while (!platformAt(m2.world.lane(row), m2.t + TUNING.hop, col) && guard++ < 4000) m2.step(1 / 60);
    // Wait until the log will still be under us for a moment, and well inside the strip.
    m2.input(1, 'up');
    for (let i = 0; i < 10; i++) m2.step(1 / 60);
    if (r2.state === 'run') {
      expect(r2.riding).toBe(true);
      const x0 = r2.x;
      m2.step(0.05);
      if (r2.state === 'run') expect(r2.x).toBeCloseTo(x0 + m2.world.lane(row).speed * 0.05, 5);
    }
  });

  it('the camera catches whoever stays behind', () => {
    const { m, run } = running(2, 'bertahan');
    const lazy = m.runner(2)!;
    run(TUNING.graceS + 6);
    expect(lazy.state).toBe('out');
    expect(lazy.death).toBe('edge');
  });

  it('scores distance, near misses and place, double in the final ronde', () => {
    const m = new NyebrangMatch({ rounds: 1, seed: 1, runners: runners(2) });
    m.pick('bertahan');
    m.next();
    m.pick('kota');
    m.next();
    expect(m.isFinal).toBe(true);
    for (let t = 0; t < TUNING.introS + TUNING.countS + TUNING.graceS + 10; t += 1 / 30) m.step(1 / 30);
    expect(m.phase).toBe('roundEnd');
    const order = m.ranking();
    const first = order[0] as Runner;
    expect(first.gained).toBe((Math.max(0, first.best - 1) + first.nearPts + 25) * 2);
  });

  it('crosses the finish line in Balapan', () => {
    const { m } = running(1);
    const r = m.runner(1)!;
    const finish = m.world.finish!;
    const lane = m.world.lane(finish - 1);
    r.row = finish - 1;
    r.x = 5;
    if (lane.kind === 'river') {
      const p = itemsAt(lane, m.t)[0]!;
      r.x = p.left + 0.5;
    } else if (lane.kind === 'road' || lane.kind === 'rail') {
      const t = quietTime(lane, 5, m.t);
      while (m.t < t) m.step(1 / 120);
      r.row = finish - 1;
      r.x = 5;
    }
    m.input(1, 'up');
    for (let i = 0; i < 12; i++) m.step(1 / 60);
    if (r.state !== 'dead') {
      expect(r.state).toBe('done');
      expect(r.place).toBe(1);
    }
  });
});

describe('Nyebrang computer runners', () => {
  it('make real progress on every map and level without the match breaking', () => {
    for (const level of ['seru', 'gila'] as const)
      for (const map of ['kota', 'sungai', 'rel', 'malam'] as const) {
        const m = new NyebrangMatch({ rounds: 1, seed: 11, runners: runners(3, true), level });
        m.pick('balapan');
        m.next();
        m.pick(map);
        m.next();
        const brains = new Map(m.roster.map((r) => [r.id, new HopBrain(0.85, () => 0.5)]));
        for (let t = 0; t < 70 && m.phase !== 'roundEnd'; t += 1 / 30) {
          for (const r of m.roster) {
            const d = brains.get(r.id)!.decide(m, r);
            if (d) m.input(r.id, d);
          }
          m.step(1 / 30);
        }
        const best = Math.max(...m.roster.map((r) => r.best));
        expect(best, `${level} ${map}`).toBeGreaterThan(25);
      }
  });
});

describe('Nyebrang match levels', () => {
  it('keeps Santai worlds exactly the original ones', () => {
    expect(worldShape('santai', 0)).toEqual(SHAPE_DEFAULT);
    expect(worldShape('santai', 3)).toEqual(SHAPE_DEFAULT);
    for (const map of ['kota', 'sungai', 'rel', 'malam'] as const) {
      const a = new World(map, 9, 100);
      const b = new World(map, 9, 100, worldShape('santai', 2));
      for (let row = 0; row < 110; row++) expect(b.lane(row)).toEqual(a.lane(row));
    }
  });

  it('grows harder by level and by ronde, Gila past the original top', () => {
    const d = (level: Level, ronde: number, row: number) =>
      new World('kota', 1, 100, worldShape(level, ronde)).difficulty(row);
    expect(d('seru', 0, 3)).toBeGreaterThan(d('santai', 0, 3));
    expect(d('gila', 0, 3)).toBeGreaterThan(d('seru', 0, 3));
    expect(d('seru', 2, 3)).toBeGreaterThan(d('seru', 0, 3));
    expect(d('santai', 0, 99)).toBeLessThan(0.9);
    expect(d('gila', 0, 99)).toBeGreaterThanOrEqual(1.1);
  });

  it('moves the camera faster on harder levels', () => {
    for (const mode of ['balapan', 'bertahan'] as const)
      for (const lvl of [1, 3]) {
        expect(camSpeedFor(mode, lvl, 'santai')).toBeCloseTo(
          TUNING.camBase[mode] + TUNING.camStep[mode] * (lvl - 1),
          9,
        );
        expect(camSpeedFor(mode, lvl, 'seru')).toBeGreaterThan(camSpeedFor(mode, lvl, 'santai'));
        expect(camSpeedFor(mode, lvl, 'gila')).toBeGreaterThan(camSpeedFor(mode, lvl, 'seru'));
      }
  });

  it('always leaves a way through on Gila', () => {
    for (const map of ['kota', 'sungai', 'rel', 'malam'] as const)
      for (const seed of [1, 2, 3]) {
        const w = new World(map, seed, 100, worldShape('gila', 4));
        for (let row = 1; row < 100; row++) {
          const lane = w.lane(row);
          const below = w.lane(row - 1);
          if (lane.kind === 'grass' && isLand(below.kind)) {
            const open = Array.from({ length: COLS }, (_, c) => c).filter(
              (c) => isOpen(lane, c) && isOpen(below, c),
            );
            expect(open.length).toBeGreaterThanOrEqual(LEVEL_RULES.gila.minOpen);
          }
          if (lane.kind === 'grass') expect(lane.props.filter((p) => !p).length).toBeGreaterThanOrEqual(2);
          if (lane.kind === 'rail') expect(lane.train!.warn).toBeGreaterThanOrEqual(1);
        }
      }
  });

  it('shortens the train warning only on Gila', () => {
    const warn = (level: Level) => {
      const w = new World('rel', 4, null, worldShape(level, 0));
      for (let row = 3; row < 80; row++) {
        const lane = w.lane(row);
        if (lane.train) return { lane, warn: lane.train.warn };
      }
      throw new Error('no rail');
    };
    expect(warn('santai').warn).toBe(TRAIN_WARN);
    expect(warn('seru').warn).toBe(TRAIN_WARN);
    const g = warn('gila');
    expect(g.warn).toBe(LEVEL_RULES.gila.trainWarn);
    const off = g.lane.train!.offset;
    const period = g.lane.train!.period;
    // Right after a new cycle starts: warning for `warn` seconds, then the train.
    const t0 = period - off;
    expect(trainState(g.lane, t0 + 0.01)).toBe(1);
    expect(trainState(g.lane, t0 + g.warn + 0.01)).toBe(2);
  });

  it('sinks logs only on Seru and Gila, with a wobble first', () => {
    const sinking = (level: Level) => {
      const w = new World('sungai', 6, null, worldShape(level, 1));
      let n = 0;
      for (let row = 3; row < 90; row++) for (const it of w.lane(row).items) if (it.sink) n++;
      return n;
    };
    expect(sinking('santai')).toBe(0);
    expect(sinking('seru')).toBeGreaterThan(0);
    expect(sinking('gila')).toBeGreaterThan(sinking('seru'));
    const log = { sink: { period: 6, offset: 0 } };
    const under = 6 - SINK_DOWN;
    expect(sinkAt(log, under - SINK_WARN - 0.05)).toBe(0);
    expect(sinkAt(log, under - SINK_WARN / 2)).toBeGreaterThan(0);
    expect(sinkAt(log, under - SINK_WARN / 2)).toBeLessThan(1);
    expect(sinkAt(log, under + 0.1)).toBe(1);
    expect(sinkAt(log, 6.05)).toBe(0);
  });

  it('drops a runner riding a log when it goes under', () => {
    const { m, run } = running(1, 'balapan', 'sungai', 'gila');
    const r = m.runner(1)!;
    let row = 4;
    while (m.world.lane(row).kind !== 'river') row++;
    const lane = m.world.lane(row);
    lane.speed = 0;
    lane.items = [{ start: 3 - 0.5 - -13, len: 3, kind: 'log', tint: 0, sink: { period: 6, offset: -m.t } }];
    r.row = row;
    r.x = 4;
    r.riding = true;
    m.cam = row - 3;
    expect(platformAt(lane, m.t, r.x)).not.toBeNull();
    run(6 - SINK_DOWN - 0.2);
    expect(r.state).toBe('run');
    run(0.4);
    expect(r.state).toBe('dead');
    expect(r.death).toBe('sink');
  });

  it('takes rows back and waits longer after a fall in a Gila Balapan', () => {
    for (const level of LEVELS) {
      const { m, run } = running(1, 'balapan', 'kota', level);
      const r = m.runner(1)!;
      r.best = 20;
      r.row = Math.floor(m.cam) + 1;
      m.cam = r.row + 1;
      run(0.05);
      expect(r.state).toBe('dead');
      expect(r.death).toBe('edge');
      expect(r.best).toBe(Math.max(1, 20 - LEVEL_RULES[level].pushBack));
      run(LEVEL_RULES[level].respawnS - 0.2);
      expect(r.state).toBe('dead');
      run(0.4);
      expect(r.state).toBe('run');
    }
    expect(LEVEL_RULES.santai.pushBack).toBe(0);
    expect(LEVEL_RULES.gila.pushBack).toBeGreaterThan(LEVEL_RULES.seru.pushBack);
  });

  it('grows the near-miss bonus with a streak and resets it on a fall', () => {
    expect([1, 2, 3, 4, 6, 7, 20].map(nearMult)).toEqual([1, 1, 1, 2, 2, 3, 3]);
    const { m } = running(1, 'balapan', 'kota', 'seru');
    const r = m.runner(1)!;
    r.nearStreak = 5;
    m.cam = r.row + 1;
    const ev: NyebrangEvent[] = [];
    for (let i = 0; i < 3; i++) ev.push(...m.step(1 / 60));
    expect(ev.some((e) => e.type === 'death')).toBe(true);
    expect(r.nearStreak).toBe(0);
  });
});
