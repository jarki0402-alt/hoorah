import { describe, expect, it } from 'vitest';
import type { Level } from '../common/level';
import {
  EJA_RULES,
  EjaMatch,
  LIVES,
  MAUT_MULTIPLIER,
  nearMiss,
  POINTS,
  SOLO_MAX_WORDS,
  TIMING,
  tierForIndex,
  tierForLevel,
} from './logic';

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, connected: true }));

// The long-standing tests check the forgiving Santai numbers; the level rules have their own tests.
function make(n: number, words = 10, seed = 7, level: Level = 'santai') {
  let now = 1_000;
  const m = new EjaMatch({ words, seed, now, players: players(n), level });
  const step = (ms: number) => {
    now += ms;
    // Feed the clock in small steps, like the frame loop does.
    const events = [];
    for (let left = ms; left > 0; left -= 500) events.push(...m.tick(now - left + Math.min(500, left)));
    return events;
  };
  return { m, step, at: () => now };
}

/** Run the intro so the word is open for typing. */
function openWord(g: ReturnType<typeof make>) {
  g.step(TIMING.introMs + 50);
  expect(g.m.phase).toBe('spell');
}

describe('near misses', () => {
  it('names the kind of one-letter slip', () => {
    expect(nearMiss('angkung', 'angklung')).toBe('missing');
    expect(nearMiss('angkllung', 'angklung')).toBe('extra');
    expect(nearMiss('angklong', 'angklung')).toBe('typo');
    expect(nearMiss('angkulng', 'angklung')).toBe('swap');
  });

  it('is null for a right answer or a far one', () => {
    expect(nearMiss('angklung', 'angklung')).toBeNull();
    expect(nearMiss('angklu', 'angklung')).toBeNull();
    expect(nearMiss('xyz', 'angklung')).toBeNull();
    expect(nearMiss('', 'angklung')).toBeNull();
  });
});

describe('tiers', () => {
  it('goes Mudah, Sedang, Sulit through a group session', () => {
    const tiers = Array.from({ length: 10 }, (_, i) => tierForIndex(i, 10));
    expect(tiers[0]).toBe(1);
    expect(tiers[9]).toBe(3);
    expect(tiers).toEqual([...tiers].sort());
    expect(tiers).toContain(2);
  });

  it('follows the hidden level solo', () => {
    expect(tierForLevel(0)).toBe(1);
    expect(tierForLevel(4)).toBe(2);
    expect(tierForLevel(9)).toBe(3);
  });
});

describe('group play', () => {
  it('needs the Host to start, then reads the first word', () => {
    const g = make(3);
    expect(g.m.phase).toBe('setup');
    expect(g.m.pick('en')).toBe(true);
    expect(g.m.pick('fr')).toBe(false);
    g.m.start(g.at());
    expect(g.m.phase).toBe('intro');
    expect(g.m.solo).toBe(false);
    expect(g.m.lang).toBe('en');
    expect(g.m.word?.tier).toBe(1);
  });

  it('reveals as soon as everyone answered, scoring right answers and the fastest', () => {
    const g = make(3);
    g.m.start(g.at());
    openWord(g);
    const word = g.m.word!.word;
    g.step(1_000);
    g.m.submit(1, word, g.at());
    g.step(1_000);
    g.m.submit(2, word.toUpperCase(), g.at());
    expect(g.m.phase).toBe('spell');
    const events = g.m.submit(3, `${word}x`, g.at());
    expect(events.some((e) => e.type === 'phase' && e.phase === 'reveal')).toBe(true);
    const [a, b, c] = [g.m.seat(1)!, g.m.seat(2)!, g.m.seat(3)!];
    expect(a.gained).toBe(POINTS.correct + POINTS.fastest);
    expect(b.gained).toBe(POINTS.correct);
    expect(c.verdict).toBe('near');
    expect(c.near).toBe('extra');
    expect(c.lives).toBe(LIVES - 1);
    expect(a.spelled).toEqual([word]);
  });

  it('takes one answer per word and ignores answers outside the typing time', () => {
    const g = make(2);
    g.m.start(g.at());
    expect(g.m.submit(1, 'abc', g.at())).toEqual([]);
    openWord(g);
    expect(g.m.submit(1, 'abc', g.at()).length).toBe(1);
    expect(g.m.submit(1, 'abcd', g.at())).toEqual([]);
    expect(g.m.seat(1)!.answer).toBe('abc');
    expect(g.m.submit(2, '123', g.at())).toEqual([]);
  });

  it('costs a life when the time runs out without an answer', () => {
    const g = make(2);
    g.m.start(g.at());
    openWord(g);
    g.step(EJA_RULES.santai.spellMs[1] + TIMING.graceMs + 100);
    expect(g.m.phase).toBe('reveal');
    expect(g.m.seat(1)!.verdict).toBe('none');
    expect(g.m.seat(1)!.lives).toBe(LIVES - 1);
  });

  it('doubles the points of the Sulit words', () => {
    const g = make(2, 10);
    g.m.start(g.at());
    for (let i = 0; i < 9; i++) {
      openWord(g);
      if (g.m.tier === 3) break;
      const w = g.m.word!.word;
      g.m.submit(1, w, g.at());
      g.m.submit(2, w, g.at());
      g.step(TIMING.revealMs + 50);
    }
    if (g.m.phase === 'intro') openWord(g);
    expect(g.m.tier).toBe(3);
    expect(g.m.multiplier).toBe(2);
    const w = g.m.word!.word;
    g.m.submit(2, w, g.at());
    g.m.submit(1, 'zz', g.at());
    expect(g.m.seat(2)!.gained).toBe((POINTS.correct + POINTS.fastest) * 2);
  });

  it('keeps a player without lives typing in Latihan for no points', () => {
    const g = make(2, 10);
    g.m.start(g.at());
    for (let i = 0; i < LIVES; i++) {
      openWord(g);
      g.m.submit(1, 'zzz', g.at());
      g.m.submit(2, g.m.word!.word, g.at());
      g.step(TIMING.revealMs + 50);
    }
    expect(g.m.seat(1)!.lives).toBe(0);
    openWord(g);
    const before = g.m.seat(1)!.score;
    g.m.submit(1, g.m.word!.word, g.at());
    g.m.submit(2, 'zzz', g.at());
    expect(g.m.seat(1)!.practice).toBe(true);
    expect(g.m.seat(1)!.score).toBe(before);
    expect(g.m.seat(1)!.stats.practice).toBe(1);
  });

  it('ends after the last word and never deals a word twice', () => {
    const g = make(2, 5);
    g.m.start(g.at());
    const seen = new Set<string>();
    for (let i = 0; i < 5; i++) {
      openWord(g);
      seen.add(g.m.word!.word);
      g.m.submit(1, g.m.word!.word, g.at());
      g.m.submit(2, g.m.word!.word, g.at());
      g.step(TIMING.revealMs + 50);
    }
    expect(seen.size).toBe(5);
    expect(g.m.phase).toBe('final');
    g.step(TIMING.finalMs + 50);
    expect(g.m.phase).toBe('ended');
    const st = g.m.standings();
    expect(st[0]!.rank).toBe(1);
  });

  it('lets a late joiner in from the next word', () => {
    const g = make(2);
    g.m.start(g.at());
    openWord(g);
    g.m.syncPlayers([...players(2), { id: 9, connected: true }], g.at());
    expect(g.m.seat(9)!.inWord).toBe(false);
    g.m.submit(1, 'aa', g.at());
    g.m.submit(2, 'aa', g.at());
    expect(g.m.phase).toBe('reveal');
    g.step(TIMING.revealMs + 50);
    expect(g.m.seat(9)!.inWord).toBe(true);
  });

  it('stops the clock while held', () => {
    const g = make(2);
    g.m.start(g.at());
    openWord(g);
    const left = g.m.msLeft();
    g.m.setHeld(true, g.at());
    g.step(60_000);
    expect(g.m.phase).toBe('spell');
    expect(g.m.msLeft()).toBe(left);
  });
});

describe('solo', () => {
  it('climbs the tiers with a streak and ends when the lives run out', () => {
    const g = make(1);
    g.m.start(g.at());
    expect(g.m.solo).toBe(true);
    for (let i = 0; i < 8; i++) {
      openWord(g);
      g.m.submit(1, g.m.word!.word, g.at());
      g.step(TIMING.revealMs + 50);
    }
    expect(g.m.seat(1)!.stats.bestStreak).toBe(8);
    expect(g.m.tier).toBe(3);
    for (let i = 0; i < LIVES; i++) {
      openWord(g);
      g.m.submit(1, 'qqq', g.at());
      g.step(TIMING.revealMs + 50);
    }
    expect(g.m.phase).toBe('final');
    expect(g.m.seat(1)!.score).toBe(8 * POINTS.correct);
  });

  it('never scores the fastest bonus alone and has a word cap', () => {
    const g = make(1);
    g.m.start(g.at());
    openWord(g);
    g.m.submit(1, g.m.word!.word, g.at());
    expect(g.m.seat(1)!.gained).toBe(POINTS.correct);
    expect(g.m.total).toBe(SOLO_MAX_WORDS);
  });
});

/** Answer the current word for everyone (right for `right`, wrong for the rest) and move on. */
function playWord(g: ReturnType<typeof make>, right: readonly number[], all: readonly number[]) {
  openWord(g);
  for (const id of all) g.m.submit(id, right.includes(id) ? g.m.word!.word : 'qqq', g.at());
}

describe('levels', () => {
  it('plays Seru when no level is given', () => {
    const m = new EjaMatch({ words: 10, seed: 1, now: 0, players: players(2) });
    expect(m.level).toBe('seru');
    expect(m.maxLives).toBe(LIVES);
  });

  it('shortens the typing time and the lives by level', () => {
    for (const tier of [1, 2, 3] as const) {
      expect(EJA_RULES.seru.spellMs[tier]).toBeLessThan(EJA_RULES.santai.spellMs[tier]);
      expect(EJA_RULES.gila.spellMs[tier]).toBeLessThan(EJA_RULES.seru.spellMs[tier]);
    }
    expect(EJA_RULES.seru.spellMs[3]).toBeLessThanOrEqual(25_000);
    expect(EJA_RULES.gila.spellMs[3]).toBeLessThanOrEqual(15_000);
    expect(EJA_RULES.gila.lives).toBeLessThan(EJA_RULES.seru.lives);
    const g = make(2, 10, 7, 'gila');
    g.m.start(g.at());
    openWord(g);
    expect(g.m.phaseLength()).toBe(EJA_RULES.gila.spellMs[g.m.tier]);
    expect(g.m.seat(1)!.lives).toBe(2);
  });

  it('hides the letter count of Sulit words on Seru and of every word on Gila', () => {
    const seru = make(2, 10, 7, 'seru');
    seru.m.start(seru.at());
    expect(seru.m.tier).toBe(1);
    expect(seru.m.hidden).toBe(false);
    const gila = make(2, 10, 7, 'gila');
    gila.m.start(gila.at());
    expect(gila.m.hidden).toBe(true);
    const santai = make(2, 10, 7, 'santai');
    santai.m.start(santai.at());
    for (let i = 0; i < 9; i++) {
      expect(santai.m.hidden).toBe(false);
      playWord(santai, [1, 2], [1, 2]);
      santai.step(TIMING.revealMs + 50);
      playWord(seru, [1, 2], [1, 2]);
      seru.step(TIMING.revealMs + 50);
    }
    expect(seru.m.tier).toBe(3);
    expect(seru.m.hidden).toBe(true);
  });

  it('never deals a trap word on Santai, and does on Seru and Gila', () => {
    for (let seed = 1; seed <= 12; seed++) {
      const g = make(2, 15, seed, 'santai');
      g.m.start(g.at());
      for (let i = 0; i < 15; i++) {
        expect(g.m.word!.trap, g.m.word!.word).toBe(false);
        playWord(g, [1, 2], [1, 2]);
        g.step(TIMING.revealMs + 50);
      }
    }
    const gila = make(2, 10, 3, 'gila');
    gila.m.start(gila.at());
    for (let i = 0; i < 10; i++) {
      if (gila.m.tier === 3) expect(gila.m.word!.trap, gila.m.word!.word).toBe(true);
      else expect(gila.m.word!.trap).toBe(false);
      playWord(gila, [1, 2], [1, 2]);
      gila.step(TIMING.revealMs + 50);
    }
  });

  it('puts more Sulit words in a Gila session', () => {
    const count = (level: Level) =>
      Array.from({ length: 10 }, (_, i) =>
        tierForIndex(i, 10, EJA_RULES[level].easyShare, EJA_RULES[level].hardShare),
      ).filter((t) => t === 3).length;
    expect(count('gila')).toBeGreaterThan(count('seru'));
  });

  it('starts a solo run higher on harder levels', () => {
    for (const [level, tier] of [
      ['santai', 1],
      ['gila', 2],
    ] as const) {
      const g = make(1, 10, 7, level);
      g.m.start(g.at());
      expect(g.m.tier, level).toBe(tier);
    }
  });

  it('announces a harder tier on the intro card', () => {
    const g = make(2, 10, 7, 'seru');
    g.m.start(g.at());
    expect(g.m.announce).toBeNull();
    const seen: (string | null)[] = [];
    for (let i = 0; i < 9; i++) {
      playWord(g, [1, 2], [1, 2]);
      g.step(TIMING.revealMs + 50);
      seen.push(g.m.announce);
    }
    expect(seen).toContain('sedang');
    expect(seen).toContain('sulit');
    expect(seen[seen.length - 1]).toBe('maut');
    expect(seen.filter((a) => a !== null)).toHaveLength(3);
  });
});

describe('Kata Maut', () => {
  function toLast(level: Level) {
    const g = make(2, 5, 7, level);
    g.m.start(g.at());
    for (let i = 0; i < 4; i++) {
      expect(g.m.maut).toBe(false);
      playWord(g, [1, 2], [1, 2]);
      g.step(TIMING.revealMs + 50);
    }
    return g;
  }

  it('makes the last word triple, a trap word on Seru', () => {
    const g = toLast('seru');
    expect(g.m.maut).toBe(true);
    expect(g.m.tier).toBe(3);
    expect(g.m.multiplier).toBe(MAUT_MULTIPLIER);
    expect(g.m.word!.trap).toBe(true);
    openWord(g);
    const before = g.m.seat(2)!.score;
    g.m.submit(1, g.m.word!.word, g.at());
    g.m.submit(2, 'qqq', g.at());
    expect(g.m.seat(1)!.gained).toBe((POINTS.correct + POINTS.fastest) * MAUT_MULTIPLIER);
    expect(g.m.seat(2)!.lost).toBe(EJA_RULES.seru.mautPenalty);
    expect(g.m.seat(2)!.score).toBe(before - EJA_RULES.seru.mautPenalty);
  });

  it('costs no points on Santai and never takes the score below zero', () => {
    const g = toLast('santai');
    expect(g.m.maut).toBe(true);
    playWord(g, [], [1, 2]);
    expect(g.m.seat(1)!.lost).toBe(0);
    const z = toLast('gila');
    openWord(z);
    z.m.seat(2)!.score = 1;
    z.m.submit(1, z.m.word!.word, z.at());
    z.m.submit(2, 'qqq', z.at());
    expect(z.m.seat(2)!.lost).toBe(1);
    expect(z.m.seat(2)!.score).toBe(0);
  });

  it('is never dealt solo', () => {
    const g = make(1, 4, 7, 'gila');
    g.m.start(g.at());
    for (let i = 0; i < 5; i++) {
      expect(g.m.maut).toBe(false);
      playWord(g, [1], [1]);
      g.step(TIMING.revealMs + 50);
    }
  });
});
