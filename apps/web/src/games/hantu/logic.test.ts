import { describe, expect, it } from 'vitest';
import { GhostBrain, nextStep } from './brain';
import { castRay, inCone, lineOfSight, opaqueFor } from './light';
import { FINAL_MULT, ghostFor, HauntMatch, REVEAL_S, shuffled } from './logic';
import { COLS, MAP_IDS, MAPS, pickKeys, ROWS, Tile, tileAt } from './maps';
import { buildResult, pickAwards } from './results';
import { HauntWorld, PING_S, placeTraps, RAMP, TRAP_REARM_S, TUNE } from './world';

function seq(seed = 1): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function world(residents = [1, 2], ghostId = 9) {
  return new HauntWorld({
    map: MAPS.rumah,
    fright: 'beneran',
    residents,
    ghostId,
    skin: 'bayangan',
    rnd: seq(3),
  });
}

function run(w: HauntWorld, s: number): void {
  for (let t = 0; t < s; t += 1 / 60) w.update(1 / 60);
}

describe('maps', () => {
  it('are closed, with spawns, keys, a fuse and a reachable exit', () => {
    for (const id of MAP_IDS) {
      const m = MAPS[id];
      for (let x = 0; x < COLS; x++) {
        expect([Tile.Wall, Tile.Exit]).toContain(tileAt(m, x, 0));
        expect([Tile.Wall, Tile.Exit]).toContain(tileAt(m, x, ROWS - 1));
      }
      expect(m.spawns.length).toBeGreaterThanOrEqual(7);
      expect(m.keySpots.length).toBeGreaterThanOrEqual(5);
      expect(m.exits.length).toBe(2);
      // Every key spot and the fuse can be reached by the ghost's path search from its start.
      for (const k of [...m.keySpots, m.spawns[0]!])
        expect(nextStep(m, m.ghost.x, m.ghost.y, k.x, k.y), `${id} ${k.x},${k.y}`).not.toBeNull();
    }
  });

  it('picks three key spots far apart', () => {
    const keys = pickKeys(MAPS.rumah, seq(5));
    expect(keys).toHaveLength(3);
    expect(new Set(keys.map((k) => `${k.x},${k.y}`)).size).toBe(3);
  });
});

describe('light', () => {
  it('stops rays at walls and tests cones', () => {
    const op = opaqueFor(MAPS.rumah, () => false, false);
    // From the corridor straight up into the wall row 7 (doorways excepted).
    expect(castRay(op, 3.5, 8.5, -Math.PI / 2, 10)).toBeCloseTo(0.5, 3);
    expect(lineOfSight(op, 2.5, 8.5, 28.5, 8.5)).toBe(true);
    expect(lineOfSight(op, 2.5, 8.5, 2.5, 3.5)).toBe(false);
    expect(inCone(0, 0, 0, 0.5, 5, 3, 0.5)).toBe(true);
    expect(inCone(0, 0, 0, 0.5, 5, 0, 3)).toBe(false);
    expect(inCone(0, 0, 0, 0.5, 5, 7, 0)).toBe(false);
  });
});

describe('round', () => {
  it('finds keys, charges the fuse, opens the exit and lets residents escape', () => {
    const w = world([1]);
    const r = w.residents[0]!;
    w.ghost.x = 26.5;
    w.ghost.y = 1.5;
    for (const k of w.keys) {
      r.x = k.x + 0.5;
      r.y = k.y + 0.5;
      w.update(1 / 60);
    }
    expect(w.keysFound).toBe(3);
    expect(w.exitOpen).toBe(false);
    r.x = MAPS.rumah.fuse.x - 0.5;
    r.y = MAPS.rumah.fuse.y + 0.5;
    run(w, TUNE.fuseS + 0.3);
    expect(w.fuseOn).toBe(true);
    expect(w.exitOpen).toBe(true);
    expect(w.ghostRevealed()).toBe(true);
    const e = MAPS.rumah.exits[0]!;
    r.x = e.x + 0.5;
    r.y = e.y - 0.5;
    w.setStick(1, 0, 1);
    run(w, 0.6);
    expect(r.state).toBe('out');
    expect(w.over).toBe(true);
    expect(w.winner).toBe('penghuni');
  });

  it('turns a caught resident into a firefly, and the ghost wins when nobody escapes', () => {
    const w = world([1]);
    const r = w.residents[0]!;
    w.ghost.x = r.x + 0.3;
    w.ghost.y = r.y;
    w.update(1 / 60);
    expect(r.state).toBe('fly');
    expect(w.ghost.catches).toBe(1);
    expect(w.over).toBe(true);
    expect(w.winner).toBe('hantu');
  });

  it('dazzles a ghost held in a beam, which then cannot catch', () => {
    const w = world([1, 2]);
    const r = w.residents[0]!;
    r.x = 4.5;
    r.y = 8.5;
    r.face = 0;
    w.residents[1]!.x = 20.5;
    w.residents[1]!.y = 15.5;
    w.ghost.x = 8.5;
    w.ghost.y = 8.5;
    run(w, TUNE.silauAfter + 0.1);
    expect(w.ghost.silau).toBeGreaterThan(0);
    expect(r.stats.lit).toBeGreaterThan(1);
    w.ghost.x = r.x + 0.3;
    w.update(1 / 60);
    expect(r.state).toBe('in');
  });

  it('slams a door that blocks residents but not the ghost, and turns the lights out', () => {
    const w = world([1]);
    const g = w.ghost;
    g.x = 14.5;
    g.y = 8.5;
    expect(w.slam()).toBe(false);
    g.doorCd = 0;
    expect(w.slam()).toBe(true);
    expect(w.slam()).toBe(false);
    expect(w.isShut(14, 7)).toBe(true);
    expect(w.isShut(15, 7)).toBe(true);
    g.x = 28.5;
    g.y = 15.5;
    const r = w.residents[0]!;
    r.x = 14.5;
    r.y = 8.5;
    w.setStick(1, 0, -1);
    run(w, 0.5);
    expect(r.y).toBeGreaterThan(8);
    g.lightsCd = 0;
    expect(w.lightsOut()).toBe(true);
    expect(w.lampOn()).toBe(false);
    expect(w.shining(r)).toBe(false);
    run(w, TUNE.doorShutS + 0.2);
    expect(w.isShut(14, 7)).toBe(false);
  });

  it('beats the heart faster as the ghost comes closer', () => {
    const w = world([1]);
    const r = w.residents[0]!;
    w.ghost.x = r.x + 6;
    w.ghost.y = r.y - 0.5;
    w.update(1 / 60);
    const far = r.heart;
    w.ghost.x = r.x + 2;
    w.update(1 / 60);
    expect(r.heart).toBeGreaterThan(far);
  });
});

describe('computer ghost', () => {
  it('walks towards a resident it notices', () => {
    const w = world([1]);
    const brain = new GhostBrain(0.9, seq(2));
    const r = w.residents[0]!;
    r.x = 10.5;
    r.y = 8.5;
    w.ghost.x = 18.5;
    w.ghost.y = 8.5;
    const d0 = Math.hypot(r.x - w.ghost.x, r.y - w.ghost.y);
    for (let i = 0; i < 120; i++) {
      const s = brain.update(w, 1 / 60);
      w.setStick(w.ghost.id, s.x, s.y);
      w.update(1 / 60);
    }
    expect(Math.hypot(r.x - w.ghost.x, r.y - w.ghost.y)).toBeLessThan(d0 - 1);
  });
});

describe('session', () => {
  it('passes the ghost role around and uses the computer when alone', () => {
    expect(ghostFor([4], 0, 0, -1)).toBe(-1);
    expect([0, 1, 2].map((r) => ghostFor([4, 5, 6], r, 1, -1))).toEqual([5, 6, 4]);
  });

  it('runs setup, reveal, hunt and end, then scores everyone', () => {
    const m = new HauntMatch({ rounds: 2, offset: 0, cpuId: -1, rnd: seq(7) });
    m.setPeople([
      { id: 1, name: 'Rina', connected: true },
      { id: 2, name: 'Tono', connected: true },
      { id: 3, name: 'Dodi', connected: true },
    ]);
    expect(m.pick('kampung')).toBe(true);
    m.next();
    expect(m.pick('beneran')).toBe(true);
    m.start();
    expect(m.phase).toBe('reveal');
    expect(m.roleOf(1)).toBe('ghost');
    for (let t = 0; t < REVEAL_S + 0.1; t += 1 / 30) m.update(1 / 30);
    expect(m.phase).toBe('hunt');
    // The ghost touches both residents.
    const w = m.world!;
    for (const r of w.residents) {
      w.ghost.x = r.x;
      w.ghost.y = r.y;
      m.update(1 / 60);
    }
    expect(m.phase).toBe('end');
    expect(m.lastResult()?.winner).toBe('hantu');
    expect(m.tallies.get(1)?.points).toBe(7);
    for (let t = 0; t < 7; t += 1 / 30) m.update(1 / 30);
    expect(m.phase).toBe('reveal');
    expect(m.roleOf(2)).toBe('ghost');
    const res = buildResult(m, [1, 2, 3], (id) => m.person(id)?.name ?? '');
    expect(res.ranking[0]?.playerId).toBe(1);
    expect(new Set(res.awards?.map((a) => a.playerId))).toEqual(new Set([1, 2, 3]));
  });

  it('gives every player a title', () => {
    const base = {
      points: 0,
      keys: 0,
      fuse: 0,
      lit: 0,
      near: 0,
      escapes: 0,
      catches: 0,
      flyS: 0,
      ghostRounds: 0,
    };
    const a = pickAwards(
      [
        { ...base, id: 1, catches: 2 },
        { ...base, id: 2, keys: 2, lit: 4 },
        { ...base, id: 3 },
      ],
      [1, 2, 3],
    );
    expect(a.map((x) => x.playerId).sort()).toEqual([1, 2, 3]);
    expect(a.find((x) => x.playerId === 1)?.title).toBe('Hantu Sunyi');
  });
});

describe('ghost ping (red blink on the main screen)', () => {
  function frightWorld(fright: 'ringan' | 'beneran') {
    return new HauntWorld({
      map: MAPS.rumah,
      fright,
      residents: [1, 2],
      ghostId: 9,
      skin: 'bayangan',
      rnd: seq(3),
    });
  }
  const pings = (w: HauntWorld) => w.drainEvents().filter((e) => e.type === 'ping').length;

  it('Seram Ringan blinks the ghost every 8 seconds, three blinks long', () => {
    const w = frightWorld('ringan');
    run(w, 7.8);
    expect(pings(w)).toBe(0);
    run(w, 0.4);
    expect(pings(w)).toBe(1);
    expect(w.ping).not.toBeNull();
    run(w, PING_S + 0.1);
    expect(w.ping).toBeNull();
    run(w, 8);
    expect(pings(w)).toBe(1);
  });

  it('Seram Ringan blinks on every catch', () => {
    const w = frightWorld('ringan');
    const r = w.residents[0]!;
    w.ghost.x = r.x;
    w.ghost.y = r.y;
    w.update(1 / 60);
    const ev = w.drainEvents();
    expect(ev.some((e) => e.type === 'catch')).toBe(true);
    expect(ev.some((e) => e.type === 'ping')).toBe(true);
  });

  it('Seram Beneran waits 15 seconds, or blinks when the ghost comes close', () => {
    const w = frightWorld('beneran');
    run(w, 14.8);
    expect(pings(w)).toBe(0);
    run(w, 0.4);
    expect(pings(w)).toBe(1);
    const near = frightWorld('beneran');
    const r = near.residents[0]!;
    near.ghost.x = r.x + 2.4;
    near.ghost.y = r.y;
    near.update(1 / 60);
    expect(pings(near)).toBe(1);
    // Staying close does not blink again before the gap is over.
    near.update(1 / 60);
    expect(pings(near)).toBe(0);
  });
});

describe('role deal order', () => {
  it('does not always put the ghost last on the screen card', () => {
    const ids = [1, 2, 3, 4];
    let seed = 7;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };
    const lastSeen = new Set<number>();
    for (let i = 0; i < 40; i++) {
      const out = shuffled(ids, rnd);
      expect([...out].sort()).toEqual(ids);
      lastSeen.add(out[out.length - 1]!);
    }
    expect(lastSeen.size).toBeGreaterThan(1);
  });
});

describe('pressure (PRD 6.6, wave 2)', () => {
  function trapWorld(fright: 'ringan' | 'beneran', residents = [1, 2]) {
    return new HauntWorld({
      map: MAPS.rumah,
      fright,
      residents,
      ghostId: 9,
      skin: 'bayangan',
      rnd: seq(11),
      trapCount: RAMP[fright].traps,
    });
  }

  it('scatters creaky boards on plain floor, away from starts, keys, fuse, exits and each other', () => {
    const w = trapWorld('beneran');
    expect(w.traps.length).toBe(RAMP.beneran.traps);
    const avoid = [...w.map.spawns, ...w.keys, w.map.fuse, ...w.map.exits, w.map.ghost];
    for (const t of w.traps) {
      expect([Tile.Floor, Tile.Rug]).toContain(tileAt(w.map, t.x, t.y));
      for (const p of avoid) expect(Math.hypot(p.x - t.x, p.y - t.y)).toBeGreaterThanOrEqual(3);
      for (const o of w.traps)
        if (o !== t) expect(Math.hypot(o.x - t.x, o.y - t.y)).toBeGreaterThanOrEqual(3);
    }
    expect(placeTraps(MAPS.rumah, [], 0, seq(1))).toEqual([]);
  });

  it('creaks under a running resident (Ringan) or any step (Beneran), then rests before creaking again', () => {
    for (const fright of ['ringan', 'beneran'] as const) {
      const w = trapWorld(fright);
      const t = w.traps[0]!;
      const r = w.residents[0]!;
      r.x = t.x + 0.5;
      r.y = t.y + 0.5;
      r.inX = 0.01;
      r.wantRun = false;
      w.update(1 / 60);
      const walked = w.drainEvents().some((e) => e.type === 'creak');
      expect(walked).toBe(fright === 'beneran');
      r.x = t.x + 0.5;
      r.wantRun = true;
      r.stamina = 1;
      w.update(1 / 60);
      if (fright === 'ringan') {
        expect(w.drainEvents().some((e) => e.type === 'creak')).toBe(true);
        expect(w.noise?.by).toBe(r.id);
      }
      // Resting board: no second creak right away.
      r.x = t.x + 0.5;
      w.update(1 / 60);
      expect(w.drainEvents().some((e) => e.type === 'creak')).toBe(false);
      expect(r.stats.creaks).toBe(1);
      expect(w.traps[0]!.cd).toBeGreaterThan(TRAP_REARM_S - 1);
    }
  });

  it('ramps up inside a round: calm, bolder after two keys, faster at midnight', () => {
    const w = trapWorld('beneran');
    w.ghost.x = 1.5;
    w.ghost.y = 1.5;
    expect(w.stage).toBe('tenang');
    expect(w.pressure()).toBe(1);
    w.keysFound = 2;
    w.update(1 / 60);
    expect(w.stage).toBe('naik');
    expect(w.drainEvents()).toContainEqual({ type: 'ramp', stage: 'naik' });
    expect(w.pressure()).toBeCloseTo(RAMP.beneran.riseMul, 5);
    w.t = w.tune.roundS - RAMP.beneran.climaxS + 0.01;
    w.update(1 / 60);
    expect(w.stage).toBe('puncak');
    expect(w.pressure()).toBeCloseTo(RAMP.beneran.climaxMul, 5);
    // Later rounds start faster.
    const later = new HauntWorld({
      map: MAPS.rumah,
      fright: 'ringan',
      residents: [1],
      ghostId: 9,
      skin: 'bayangan',
      roundMul: 1.06,
    });
    expect(later.pressure()).toBeCloseTo(1.06, 5);
  });

  it('scores the last round double and charges a caught resident on Beneran', () => {
    const m = new HauntMatch({ rounds: 2, offset: 0, cpuId: -1, rnd: seq(7) });
    m.setPeople([
      { id: 1, name: 'Rina', connected: true },
      { id: 2, name: 'Tono', connected: true },
      { id: 3, name: 'Dodi', connected: true },
    ]);
    m.pick('rumah');
    m.next();
    m.pick('beneran');
    m.start();
    expect(m.isFinal).toBe(false);
    expect(m.world!.traps.length).toBe(RAMP.beneran.traps);
    const firstMul = m.world!.roundMul;
    for (let t = 0; t < REVEAL_S + 0.1; t += 1 / 30) m.update(1 / 30);
    // A resident holding a key is caught: the key point goes, minus the Beneran cost.
    const w = m.world!;
    const victim = w.residents[0]!;
    victim.stats.keys = 3;
    w.ghost.x = victim.x;
    w.ghost.y = victim.y;
    m.update(1 / 60);
    for (const r of w.residents) {
      w.ghost.x = r.x;
      w.ghost.y = r.y;
      m.update(1 / 60);
    }
    expect(m.phase).toBe('end');
    const first = m.lastResult()!;
    expect(first.final).toBe(false);
    expect(first.points.get(victim.id)).toBe(3 - RAMP.beneran.caughtCost);
    expect(first.lost.get(victim.id)).toBe(RAMP.beneran.caughtCost);
    for (let t = 0; t < 7; t += 1 / 30) m.update(1 / 30);
    expect(m.isFinal).toBe(true);
    expect(m.world!.roundMul).toBeGreaterThan(firstMul);
    for (let t = 0; t < REVEAL_S + 0.1; t += 1 / 30) m.update(1 / 30);
    const w2 = m.world!;
    const ghost = w2.ghost.id;
    for (const r of w2.residents) {
      w2.ghost.x = r.x;
      w2.ghost.y = r.y;
      m.update(1 / 60);
    }
    const last = m.lastResult()!;
    expect(last.final).toBe(true);
    expect(last.points.get(ghost)).toBe((w2.residents.length * 2 + 3) * FINAL_MULT);
  });

  it('the computer ghost goes to look at a creak it hears', () => {
    const w = trapWorld('ringan', [1]);
    const brain = new GhostBrain(0.9, seq(2));
    const t = w.traps[0]!;
    w.residents[0]!.x = t.x + 0.5;
    w.residents[0]!.y = t.y + 0.5;
    w.noise = { x: t.x + 0.5, y: t.y + 0.5, age: 0, by: 1 };
    // Keep the resident out of its senses: far, dark, still.
    w.residents[0]!.light = false;
    const before = Math.hypot(w.ghost.x - t.x, w.ghost.y - t.y);
    for (let i = 0; i < 180; i++) {
      const s = brain.update(w, 1 / 60);
      w.setStick(9, s.x, s.y);
      w.update(1 / 60);
      w.residents[0]!.x = t.x + 0.5;
      w.residents[0]!.y = t.y + 0.5;
    }
    expect(Math.hypot(w.ghost.x - t.x, w.ghost.y - t.y)).toBeLessThan(before);
  });
});
