import { DRIVE_GAS, DRIVE_RIGHT, lookOfFruit } from '@hoorah/protocol';
import { describe, expect, it } from 'vitest';
import type { Level } from '../common/level';
import { newAiState } from './ai';
import { soloOutcome } from './driver';
import { type Kart, type Mode, NO_OWNER, Race, type RaceEvent, type RacerSetup, TUNE } from './logic';
import { actOf, cpuBaseMul, gapSeconds, NEAR_MISS_MS, rulesFor } from './rules';
import { STR } from './strings';

function racers(humans: number, cpus: number): RacerSetup[] {
  const out: RacerSetup[] = [];
  for (let i = 0; i < cpus; i++)
    out.push({
      id: -(i + 1),
      human: false,
      name: `CPU${i}`,
      color: '#22B35E',
      fruit: 'jeruk',
      look: lookOfFruit('jeruk'),
    });
  for (let i = 0; i < humans; i++)
    out.push({
      id: i + 1,
      human: true,
      name: `P${i + 1}`,
      color: '#2F8CFF',
      fruit: 'semangka',
      look: lookOfFruit('semangka'),
    });
  return out;
}

function newRace(level: Level, mode: Mode, humans: number, cpus: number, laps = 2, seed = 3): Race {
  return new Race({ mode, laps, racers: racers(humans, cpus), circuit: 'kota', seed, level });
}

/** Takes the item boxes off the road (so a clean lap test does not pick one up). */
function noBoxes(race: Race): void {
  for (const b of race.boxes) {
    b.active = false;
    b.respawnT = 1e9;
  }
}

function toRace(race: Race): RaceEvent[] {
  const all: RaceEvent[] = [];
  for (let i = 0; i < 60 * 20 && race.phase !== 'race'; i++) {
    race.step();
    all.push(...race.drain());
  }
  return all;
}

/** Slides a kart along the centreline (a perfect, clean line), collecting events. */
function driveTo(race: Race, k: Kart, targetU: number, stepM = 0.8): RaceEvent[] {
  const T = race.track!;
  const all: RaceEvent[] = [];
  while (k.u < targetU && k.finishT === null) {
    const s = T.wrap(k.s + stepM);
    const p = T.point(s, 0);
    k.x = p.x;
    k.z = p.z;
    k.h = T.headingAt(s);
    k.vx = 0;
    k.vz = 0;
    race.step();
    all.push(...race.drain());
  }
  return all;
}

describe('Bajaj levels: rules', () => {
  it('Santai keeps the old numbers', () => {
    const r = rulesFor('santai');
    expect(r.cpuMul).toEqual([0.885, 0.945]);
    expect(r.duelMul).toEqual([0.94, 0.97]);
    expect(r.offroadMul).toBe(0.55);
    expect(r.boxRespawnS).toBe(3.5);
    expect(r.finalOil + r.wallSpinS + r.wallWobbleS + r.skillSpread).toBe(0);
    expect(r.cleanLapNitro).toBe(false);
  });

  it('each level is harder; on Gila the computer may be faster than the player (1.0)', () => {
    const [s, m, g] = (['santai', 'seru', 'gila'] as const).map(rulesFor);
    expect(m!.cpuMul[1]).toBeGreaterThan(s!.cpuMul[1]);
    expect(g!.cpuMul[1]).toBeGreaterThan(1);
    expect(g!.duelMul[0]).toBeGreaterThanOrEqual(1);
    expect(m!.offroadMul).toBeLessThan(s!.offroadMul);
    expect(g!.offroadMul).toBeLessThan(m!.offroadMul);
    expect(g!.boxRespawnS).toBeGreaterThan(m!.boxRespawnS);
    expect(g!.finalOil).toBeGreaterThan(m!.finalOil);
    expect(g!.waitMul).toBe(1);
    expect(g!.wallSpinS).toBeGreaterThan(0);
  });

  it('acts follow the laps: first lap, middle laps, final lap', () => {
    expect([1, 2, 3].map((l) => actOf(l, 3))).toEqual([1, 2, 3]);
    expect(actOf(1, 1)).toBe(3);
  });

  it('the adaptive solo skill shifts CPU pace within the level spread', () => {
    const r = rulesFor('gila');
    const mid = cpuBaseMul(r, false, 0.5, 0.5);
    expect(cpuBaseMul(r, false, 0.5, null)).toBeCloseTo(mid);
    expect(cpuBaseMul(r, false, 0.5, 1)).toBeCloseTo(mid + r.skillSpread);
    expect(cpuBaseMul(r, false, 0.5, 0)).toBeCloseTo(mid - r.skillSpread);
    // Santai has no spread: the computer stays as gentle as before.
    expect(cpuBaseMul(rulesFor('santai'), true, 0.2, 1)).toBeCloseTo(0.94 + 0.03 * 0.2);
  });

  it('CPU drivers get the level pace and nerve', () => {
    let seed = 1;
    const rnd = () => {
      seed = (seed * 16807) % 2147483647;
      return seed / 2147483647;
    };
    for (const level of ['santai', 'seru', 'gila'] as const) {
      const r = rulesFor(level);
      for (let i = 0; i < 50; i++) {
        const ai = newAiState(3, false, 'gp', rnd, r, null);
        expect(ai.baseMul).toBeGreaterThanOrEqual(r.cpuMul[0] - 1e-9);
        expect(ai.baseMul).toBeLessThanOrEqual(r.cpuMul[1] + 1e-9);
        expect(ai.nerve).toBeGreaterThanOrEqual(r.nerve[0] - 1e-9);
        expect(ai.nerve).toBeLessThanOrEqual(r.nerve[1] + 1e-9);
      }
    }
    const duel = newRace('gila', 'duel', 1, 1);
    expect(duel.karts[0]!.ai.baseMul).toBeGreaterThanOrEqual(1);
  });

  it('phone gaps come in half seconds', () => {
    expect(gapSeconds(24, 24)).toBe(1);
    expect(gapSeconds(30, 24)).toBe(1.5);
    expect(gapSeconds(-5, 24)).toBe(0);
    // Crawling never makes the gap explode.
    expect(gapSeconds(16, 0)).toBe(2);
    expect(NEAR_MISS_MS).toBeLessThanOrEqual(1000);
  });
});

describe('Bajaj levels: in the race', () => {
  it('Seru: a clean lap earns a nitro (boost item) and counts the streak', () => {
    const race = newRace('seru', 'gp', 1, 0, 3);
    toRace(race);
    noBoxes(race);
    const k = race.kartOf(1)!;
    driveTo(race, k, 5);
    const ev = driveTo(race, k, race.track!.length + 5);
    const clean = ev.find((e) => e.type === 'clean');
    expect(clean).toMatchObject({ type: 'clean', kart: k.idx, streak: 1, nitro: true });
    expect(k.item).toBe('boost');
  });

  it('Santai: a clean lap is praised but gives nothing', () => {
    const race = newRace('santai', 'gp', 1, 0, 3);
    toRace(race);
    noBoxes(race);
    const k = race.kartOf(1)!;
    driveTo(race, k, 5);
    const ev = driveTo(race, k, race.track!.length + 5);
    expect(ev.find((e) => e.type === 'clean')).toMatchObject({ nitro: false });
    expect(k.item).toBeNull();
  });

  it('a hit or a wall breaks the clean lap', () => {
    const race = newRace('seru', 'gp', 1, 1, 3);
    toRace(race);
    const k = race.kartOf(1)!;
    driveTo(race, k, 5);
    race.hit(k, 0, 'durian');
    const ev = driveTo(race, k, race.track!.length + 5);
    expect(ev.some((e) => e.type === 'clean' && e.kart === k.idx)).toBe(false);
    expect(k.cleanStreak).toBe(0);
  });

  it('Seru/Gila spill oil across the road when the leader starts the final lap', () => {
    for (const [level, n] of [
      ['santai', 0],
      ['seru', rulesFor('seru').finalOil],
      ['gila', rulesFor('gila').finalOil],
    ] as const) {
      const race = newRace(level, 'gp', 1, 0, 2);
      toRace(race);
      const k = race.kartOf(1)!;
      driveTo(race, k, 5);
      expect(race.hazards.length).toBe(0);
      const ev = driveTo(race, k, race.track!.length + 5);
      const spilled = race.hazards.filter((o) => o.owner === NO_OWNER);
      expect(spilled.length).toBe(n);
      expect(ev.some((e) => e.type === 'oilSpill')).toBe(n > 0);
      // Never right under the leader, all on the road.
      for (const o of spilled) {
        expect(Math.hypot(o.x - k.x, o.z - k.z)).toBeGreaterThan(30);
        const pr = race.track!.projectGlobal(o.x, o.z);
        expect(Math.abs(pr.d)).toBeLessThan(6);
      }
    }
  });

  it('spilled oil stays when many slicks are thrown, and spins whoever drives through it', () => {
    const race = newRace('gila', 'gp', 1, 1, 1);
    toRace(race);
    const me = race.kartOf(1)!;
    // laps = 1: the race is one final lap, so the oil spills as the leader crosses the start.
    driveTo(race, me, 5);
    const spilled = race.hazards.filter((o) => o.owner === NO_OWNER);
    expect(spilled.length).toBe(rulesFor('gila').finalOil);
    for (let i = 0; i < TUNE.hazardMax + 4; i++) {
      me.item = 'oil';
      me.rollT = 0;
      race.input(1, 0, i + 1);
      race.step();
      race.drain();
      me.ownT = 0;
    }
    expect(race.hazards.filter((o) => o.owner === NO_OWNER).length).toBe(spilled.length);
    const o = spilled[0]!;
    const cpu = race.karts[0]!;
    cpu.x = o.x;
    cpu.z = o.z;
    cpu.y = o.y;
    race.step();
    const ev = race.drain();
    expect(cpu.spinT).toBeGreaterThan(0);
    expect(ev.find((e) => e.type === 'spin')).toMatchObject({ by: NO_OWNER, kind: 'oil' });
  });

  it('a hard wall hit spins the bajaj on Gila and wobbles it on Seru; Santai only scrubs speed', () => {
    const outcome = (level: Level) => {
      const race = newRace(level, 'gp', 1, 0, 3);
      toRace(race);
      const k = race.kartOf(1)!;
      const ev: RaceEvent[] = [];
      for (let i = 0; i < 60 * 6; i++) {
        race.input(1, DRIVE_GAS | DRIVE_RIGHT, 0);
        race.step();
        ev.push(...race.drain());
      }
      return { ev, k };
    };
    const gila = outcome('gila');
    const crashG = gila.ev.find((e) => e.type === 'crash');
    expect(crashG).toMatchObject({ spin: true });
    const seru = outcome('seru');
    expect(seru.ev.find((e) => e.type === 'crash')).toMatchObject({ spin: false });
    const santai = outcome('santai');
    expect(santai.ev.some((e) => e.type === 'crash')).toBe(false);
    expect(santai.ev.some((e) => e.type === 'wall')).toBe(true);
  });

  it('item boxes refill slower on harder levels', () => {
    const race = newRace('gila', 'gp', 1, 0, 3);
    toRace(race);
    const k = race.kartOf(1)!;
    const box = race.boxes[0]!;
    k.x = box.x;
    k.z = box.z;
    k.y = box.y;
    race.step();
    expect(box.active).toBe(false);
    expect(box.respawnT).toBeCloseTo(rulesFor('gila').boxRespawnS - 1 / 60, 1);
  });

  it('on the final lap Seru/Gila CPUs stop waiting for a human far behind', () => {
    const pace = (level: Level) => {
      const race = newRace(level, 'gp', 1, 1, 2);
      toRace(race);
      const cpu = race.karts[0]!;
      const me = race.kartOf(1)!;
      // The CPU on its final lap, far ahead of the human.
      cpu.lap = 2;
      cpu.u = me.u + 200;
      race.step();
      race.drain();
      return cpu.ai.speedMul / cpu.ai.baseMul;
    };
    expect(pace('santai')).toBeCloseTo(rulesFor('santai').waitMul, 5);
    expect(pace('seru')).toBeGreaterThan(1);
    expect(pace('gila')).toBeGreaterThan(1);
  });

  it('Gila computers lap faster than Santai ones on the same line', () => {
    const best = (level: Level) => {
      const race = newRace(level, 'gp', 0, 2, 1, 5);
      for (let i = 0; i < 60 * 150 && race.phase !== 'results'; i++) {
        race.step();
        race.drain();
      }
      const times = race.karts.map((k) => k.finishT).filter((t): t is number => t !== null);
      expect(times.length).toBeGreaterThan(0);
      return Math.min(...times);
    };
    expect(best('gila')).toBeLessThan(best('santai') * 0.97);
  });

  it('a solo race nudges the computer: win on top, lose in the back half', () => {
    expect(soloOutcome(1, 6)).toBe('win');
    expect(soloOutcome(3, 6)).toBe('draw');
    expect(soloOutcome(4, 6)).toBe('lose');
    expect(soloOutcome(2, 2)).toBe('lose');
  });

  it('strings for the new call-outs carry no em dash and never say TV', () => {
    const texts = [
      STR.crashWobble,
      STR.crashSpin,
      STR.cleanLap,
      STR.cleanNitro,
      STR.cleanStreak(3),
      STR.oilSpill,
      STR.oilSpillSub,
      STR.nearMiss,
      STR.nearMissSub(0.4, 2),
      STR.phoneHintGaps(1.5, 0.5),
      STR.phoneHintGaps(null, 2),
      STR.phoneHintGaps(1, null),
      STR.phoneHintOil,
    ];
    for (const t of texts) {
      expect(t).not.toContain('—');
      expect(t).not.toMatch(/\bTV\b/);
      expect(t.length).toBeGreaterThan(2);
    }
  });
});
