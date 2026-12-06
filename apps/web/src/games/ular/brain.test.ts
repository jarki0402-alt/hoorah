import type { PlayerInfo } from '@hoorah/protocol';
import { lookOfFruit } from '@hoorah/protocol';
import { describe, expect, it } from 'vitest';
import { isCpu } from '../common/cpu';
import {
  cardPlans,
  chooseDie,
  DuelTapper,
  dieValue,
  duelRate,
  planCard,
  rollDelay,
  soloOutcome,
  ularOpponents,
} from './brain';
import { DUEL_MS, INTRO_MS, MAX_TAP_RATE, makeRng, type Standing, UlarLogic } from './logic';

const human = (id: number): PlayerInfo => ({
  id,
  name: `P${id}`,
  fruit: id === 1 ? 'semangka' : 'mangga',
  look: lookOfFruit(id === 1 ? 'semangka' : 'mangga'),
  color: id === 1 ? '#F2453D' : '#2F80ED',
  connected: true,
  isHost: id === 1,
});

/** Total taps one tapper makes over a whole duel, sampled every 100 ms like the driver. */
function duelTaps(skill: number, rnd: () => number): number {
  const t = new DuelTapper(skill, 0, rnd);
  let total = 0;
  for (let now = 100; now <= DUEL_MS; now += 100) total += t.advance(now);
  return total;
}

function average(skill: number, seed: number, n = 200): number {
  const r = makeRng(seed);
  let sum = 0;
  for (let i = 0; i < n; i++) sum += duelTaps(skill, r);
  return sum / n;
}

describe('solo lineup', () => {
  it('adds exactly one opponent for one human', () => {
    const cpus = ularOpponents([human(1)]);
    expect(cpus).toHaveLength(1);
    expect(isCpu(cpus[0]!.id)).toBe(true);
    expect(cpus[0]!.fruit).not.toBe('semangka');
    expect(cpus[0]!.name.length).toBeGreaterThan(0);
  });

  it('adds nobody for two humans', () => {
    expect(ularOpponents([human(1), human(2)])).toHaveLength(0);
  });

  it('seats the opponent after the human in the turn order', () => {
    const [cpu] = ularOpponents([human(1)]);
    const L = new UlarLogic({
      size: 50,
      roster: [
        { id: 1, connected: true },
        { id: cpu!.id, connected: true },
      ],
      now: 0,
      seed: 1,
    });
    expect(L.order).toEqual([1, cpu!.id]);
  });
});

describe('thinking pause', () => {
  it('is never instant, and takeover seats wait about 1.5 to 3 seconds', () => {
    const r = makeRng(5);
    for (let i = 0; i < 300; i++) {
      expect(rollDelay(r(), false, r)).toBeGreaterThanOrEqual(600);
      const t = rollDelay(r(), true, r);
      expect(t).toBeGreaterThanOrEqual(1500);
      expect(t).toBeLessThanOrEqual(3000);
    }
  });
});

describe('duel kilat taps', () => {
  it('rises with skill and stays within a human rate', () => {
    const r = makeRng(9);
    for (let i = 0; i < 200; i++) {
      const v = duelRate(r(), r);
      expect(v).toBeGreaterThan(2);
      expect(v).toBeLessThan(MAX_TAP_RATE);
    }
    expect(duelRate(0, () => 0.5)).toBeLessThan(duelRate(1, () => 0.5));
  });

  it('is beatable when gentle and a fight when sharp', () => {
    const gentle = average(0.05, 1);
    const sharp = average(0.95, 2);
    // A relaxed human taps about 5-7 times a second (25-35 in 5 s).
    expect(gentle).toBeGreaterThan(10);
    expect(gentle).toBeLessThan(22);
    expect(sharp).toBeGreaterThan(32);
    expect(sharp).toBeLessThan(45);
  });

  it('varies from duel to duel', () => {
    const r = makeRng(4);
    const seen = new Set<number>();
    for (let i = 0; i < 20; i++) seen.add(duelTaps(0.5, r));
    expect(seen.size).toBeGreaterThan(3);
  });

  it('feeds the logic through addTaps, capped like a phone', () => {
    const L = new UlarLogic({
      size: 50,
      roster: [
        { id: 1, connected: true },
        { id: -1, connected: true },
      ],
      now: 0,
      seed: 3,
      rng: () => 0.2, // every roll is a 2
    });
    L.tick(INTRO_MS);
    L.player(1)!.pos = 8;
    L.player(-1)!.pos = 10;
    L.roll(1, INTRO_MS);
    let t = INTRO_MS;
    while (L.phase !== 'duel' && t < INTRO_MS + 20_000) {
      t += 50;
      L.tick(t);
    }
    expect(L.phase).toBe('duel');
    const start = L.duel!.start;
    expect(L.addTaps(-1, 0, t)).toBe(0);
    expect(L.addTaps(1, 2, t)).toBe(2);
    // A burst far above a human rate is capped.
    expect(L.addTaps(-1, 100, start + 100)).toBeLessThanOrEqual(8);
    const tapper = new DuelTapper(0.95, start, makeRng(1));
    for (let now = start + 100; now <= start + DUEL_MS; now += 100) L.addTaps(-1, tapper.advance(now), now);
    expect(L.duel!.tapsB).toBeGreaterThan(20);
    expect(L.duel!.tapsB).toBeLessThanOrEqual(MAX_TAP_RATE * (DUEL_MS / 1000) + 2);
    L.tick(start + DUEL_MS + 1);
    expect(L.duel!.winner).toBe(-1);
  });
});

describe('solo outcome', () => {
  const row = (id: number, rank: number): Standing => ({
    id,
    rank,
    pos: 10,
    finished: false,
    stats: {
      id,
      rolls: 0,
      sixes: 0,
      ladders: 0,
      climbed: 0,
      snakes: 0,
      fell: 0,
      cards: 0,
      duelsWon: 0,
      duelsLost: 0,
      blocked: 0,
      played: 0,
    },
  });

  it('reads win, lose and draw from the human side', () => {
    expect(soloOutcome([row(1, 1), row(-1, 2)], 1, 1)).toBe('win');
    expect(soloOutcome([row(-1, 1), row(1, 2)], -1, 1)).toBe('lose');
    expect(soloOutcome([row(1, 1), row(-1, 1)], null, 1)).toBe('draw');
  });
});

describe('Seru and Gila decisions', () => {
  function seru(level: 'seru' | 'gila' = 'seru', players = 2) {
    const roster = Array.from({ length: players }, (_, i) => ({ id: i + 1, connected: true }));
    const L = new UlarLogic({ size: 50, roster, now: 0, seed: 3, level });
    for (const p of L.players.values()) p.hand = [];
    L.tick(INTRO_MS);
    L.drain();
    return L;
  }

  it('picks the die that climbs a ladder over the one that meets a snake', () => {
    const L = seru();
    L.player(1)!.pos = 12;
    L.pair = [4, 3]; // 16 is a snake (to 5), 15 is plain
    expect(dieValue(L, 1, 3)).toBeGreaterThan(dieValue(L, 1, 4));
    expect(chooseDie(L, 1, 1, () => 0)).toBe(3);
    L.player(1)!.pos = 1;
    L.pair = [2, 5]; // 3 climbs to 23
    expect(chooseDie(L, 1, 1, () => 0)).toBe(2);
  });

  it('pushes the rival whose step back hits a snake, and keeps weak cards', () => {
    const L = seru('seru', 3);
    L.player(1)!.hand = ['dorong'];
    L.player(2)!.pos = 19; // 16: snake to 5
    L.player(3)!.pos = 31;
    const plans = cardPlans(L, 1);
    expect(plans[0]).toMatchObject({ target: 2 });
    expect(planCard(L, 1, 1, () => 0)).toMatchObject({ slot: 0, target: 2 });
    // A Maju that walks into a snake is held back.
    L.player(1)!.hand = ['maju'];
    L.player(1)!.pos = 13;
    expect(planCard(L, 1, 1, () => 0)).toBeNull();
  });

  it('raises a shield with snakes ahead, and spends a card when the hand is full', () => {
    const L = seru();
    L.player(1)!.hand = ['perisai'];
    L.player(1)!.pos = 36; // 38, 47, 49 ahead
    expect(planCard(L, 1, 1, () => 0)).toMatchObject({ slot: 0 });
    L.player(1)!.hand = ['maju', 'maju'];
    L.player(1)!.pos = 30; // +3 = 33, a plain step: worth playing with a full hand
    expect(planCard(L, 1, 1, () => 0)).not.toBeNull();
  });

  function playOut(seed: number, level: 'seru' | 'gila'): number | null {
    const L = new UlarLogic({
      size: 50,
      roster: [
        { id: 1, connected: true },
        { id: 2, connected: true },
      ],
      now: 0,
      seed,
      level,
    });
    const r = makeRng(seed * 7 + 3);
    let t = 0;
    for (let k = 0; k < 50_000 && L.phase !== 'ended'; k++) {
      L.drain();
      const id = L.current;
      if (id !== null && (L.phase === 'roll' || L.phase === 'choose' || L.phase === 'target')) {
        // Player 1 thinks, player 2 rolls blindly and takes the first die.
        if (id === 1) {
          if (L.phase === 'choose') L.choose(1, chooseDie(L, 1, 0.95, r), t);
          else if (L.phase === 'target') L.pickTarget(1, L.aiming!.targets[0]!, t);
          else {
            const plan = planCard(L, 1, 0.95, r);
            if (plan && L.playCard(1, plan.slot, t)) {
              if (L.aiming && plan.target !== null) L.pickTarget(1, plan.target, t);
            } else L.roll(1, t);
          }
        } else if (L.phase === 'choose') L.choose(2, L.pair![0], t);
        else if (L.phase === 'target') L.cancelTarget(2, t);
        else L.roll(2, t);
      }
      t += 100;
      L.tick(t);
    }
    expect(L.phase).toBe('ended');
    return L.winner;
  }

  it('whole Seru and Gila games end, and playing the cards and dice well wins more often', () => {
    for (const level of ['seru', 'gila'] as const) {
      let wins = 0;
      const games = 120;
      for (let s = 1; s <= games; s++) if (playOut(s, level) === 1) wins++;
      // Blind play wins about half the time on Santai; here thinking pays off clearly.
      expect(wins / games).toBeGreaterThan(0.7);
    }
  });
});
