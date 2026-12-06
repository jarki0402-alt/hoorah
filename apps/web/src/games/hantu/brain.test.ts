import { describe, expect, it } from 'vitest';
import { nextStep, ResidentBrain, walkable } from './brain';
import { MAPS, Tile, tileAt } from './maps';
import { HauntWorld } from './world';

function seq(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return (s - 1) / 2147483646;
  };
}

function world(residents: number[], fright: 'ringan' | 'beneran' = 'ringan'): HauntWorld {
  return new HauntWorld({
    map: MAPS.rumah,
    fright,
    residents,
    ghostId: -1,
    skin: 'bayangan',
    rnd: seq(5),
  });
}

/** Parks the ghost in the solid top-left corner, out of everyone's way. */
function parkGhost(w: HauntWorld): void {
  w.ghost.x = 0.6;
  w.ghost.y = 0.6;
}

function drive(w: HauntWorld, brains: ResidentBrain[], seconds: number): void {
  const dt = 1 / 30;
  for (let t = 0; t < seconds && !w.over; t += dt) {
    for (const b of brains) {
      const s = b.update(w, dt);
      w.setStick(b.id, s.x, s.y);
      w.setRun(b.id, s.run);
    }
    w.update(dt);
  }
}

describe('resident paths', () => {
  it('walkable blocks furniture, the fuse box and the locked exit', () => {
    const w = world([1]);
    const m = w.map;
    expect(walkable(w, m.fuse.x, m.fuse.y)).toBe(false);
    const exit = m.exits[0]!;
    expect(walkable(w, exit.x, exit.y)).toBe(false);
    w.exitOpen = true;
    expect(walkable(w, exit.x, exit.y)).toBe(true);
    expect(walkable(w, 1, 1)).toBe(tileAt(m, 1, 1) !== Tile.Prop);
  });

  it('nextStep with a resident filter never steps onto a blocked cell', () => {
    const w = world([1]);
    const pass = (x: number, y: number) => walkable(w, x, y);
    let at = { x: 5, y: 15 };
    const goal = { x: w.map.fuse.x - 1, y: w.map.fuse.y };
    for (let i = 0; i < 80 && (at.x !== goal.x || at.y !== goal.y); i++) {
      const next = nextStep(w.map, at.x, at.y, goal.x, goal.y, pass);
      expect(next).not.toBeNull();
      expect(pass(next!.x, next!.y)).toBe(true);
      at = next!;
    }
    expect(at).toEqual(goal);
  });
});

describe('ResidentBrain', () => {
  it('finds the keys, charges the fuse and escapes when the ghost stays away', () => {
    const w = world([1, 2, 3]);
    parkGhost(w);
    const brains = w.residents.map((r, i) => new ResidentBrain(r.id, i, seq(11 + i)));
    drive(w, brains, 1);
    expect(w.residents.some((r) => r.inX !== 0 || r.inY !== 0)).toBe(true);
    for (let s = 0; s < 200 && !w.over; s++) {
      parkGhost(w);
      drive(w, brains, 1);
    }
    expect(w.keysFound).toBe(w.keys.length);
    expect(w.fuseOn).toBe(true);
    expect(w.over).toBe(true);
    expect(w.winner).toBe('penghuni');
    expect(w.escapedCount()).toBe(3);
  });

  it('runs away from a ghost right beside it', () => {
    const w = world([1]);
    const r = w.residents[0]!;
    w.ghost.x = r.x + 1.2;
    w.ghost.y = r.y;
    const s = new ResidentBrain(1, 0, seq(2)).update(w, 1 / 30);
    expect(s.run).toBe(true);
    expect(s.x).toBeLessThan(0);
  });

  it('turns its light on a ghost it spots further off, barely stepping', () => {
    const w = world([1]);
    const r = w.residents[0]!;
    w.ghost.x = r.x + 3.5;
    w.ghost.y = r.y;
    const s = new ResidentBrain(1, 0, seq(2)).update(w, 1 / 30);
    expect(s.run).toBe(false);
    expect(s.x).toBeGreaterThan(0);
    expect(Math.hypot(s.x, s.y)).toBeGreaterThan(0.15);
    expect(Math.hypot(s.x, s.y)).toBeLessThan(0.3);
  });

  it('lets a caught firefly drift toward the ghost', () => {
    const w = world([1]);
    const r = w.residents[0]!;
    r.state = 'fly';
    w.ghost.x = r.x + 6;
    w.ghost.y = r.y;
    const s = new ResidentBrain(1, 0, seq(2)).update(w, 1 / 30);
    expect(s.x).toBeGreaterThan(0.5);
  });
});
