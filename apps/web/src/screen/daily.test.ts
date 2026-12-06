import { describe, expect, it } from 'vitest';
import { GAMES } from '../shared/games';
import {
  completeDaily,
  DAILY_POOL,
  type DailyChallenge,
  type DailyStore,
  dailyChallenge,
  dailyStatus,
  goalMet,
  jakartaDate,
  previousDate,
} from './daily';

function memory(): DailyStore & { data: Map<string, unknown> } {
  const data = new Map<string, unknown>();
  return {
    data,
    get: <T>(key: string, fallback: T) => (data.has(key) ? (data.get(key) as T) : fallback),
    set: (key, value) => data.set(key, value),
  };
}

describe('dates', () => {
  it('follows WIB (UTC+7): a new day starts at 17.00 UTC', () => {
    expect(jakartaDate(Date.UTC(2026, 11, 6, 16, 59))).toBe('2026-12-06');
    expect(jakartaDate(Date.UTC(2026, 11, 6, 17, 0))).toBe('2026-12-07');
    expect(previousDate('2026-12-01')).toBe('2026-11-30');
    expect(previousDate('2027-01-01')).toBe('2026-12-31');
    expect(previousDate('nope')).toBe('');
  });
});

describe('dailyChallenge', () => {
  it('is the same for a date everywhere and changes from day to day', () => {
    expect(dailyChallenge('2026-12-06')).toEqual(dailyChallenge('2026-12-06'));
    let changes = 0;
    let prev = dailyChallenge('2026-12-01');
    for (let d = 2; d <= 28; d++) {
      const next = dailyChallenge(`2026-12-${String(d).padStart(2, '0')}`);
      if (next.game !== prev.game || next.level !== prev.level) changes++;
      prev = next;
    }
    expect(changes).toBe(27);
  });

  it('visits every entry of the pool once per cycle', () => {
    const seen = new Set<number>();
    const start = Date.UTC(2026, 0, 1);
    for (let i = 0; i < DAILY_POOL.length; i++) {
      const c = dailyChallenge(jakartaDate(start + i * 86_400_000));
      seen.add(DAILY_POOL.findIndex((t) => t.game === c.game && t.level === c.level && t.goal === c.goal));
    }
    expect(seen.size).toBe(DAILY_POOL.length);
  });

  it('only uses available games with levels that one person can play', () => {
    for (const t of DAILY_POOL) {
      const g = GAMES[t.game];
      expect(g.available, t.game).toBe(true);
      expect(g.levels, t.game).toBe(true);
      expect(g.minPlayers, t.game).toBe(1);
      if (t.goal.kind === 'streak') expect(t.game).toBe('kuis');
    }
  });
});

describe('goalMet', () => {
  const win: DailyChallenge = { date: '2026-12-06', game: 'tarik', level: 'gila', goal: { kind: 'win' } };
  const streak: DailyChallenge = {
    date: '2026-12-06',
    game: 'kuis',
    level: 'seru',
    goal: { kind: 'streak', min: 4 },
  };
  const humans = new Set([1, 2]);

  it('needs the same game and level', () => {
    const ranking = [
      { playerId: 1, score: 5, rank: 1 },
      { playerId: -1, score: 2, rank: 2 },
    ];
    expect(goalMet(win, 'tarik', 'gila', { ranking }, humans)).toBe(true);
    expect(goalMet(win, 'tarik', 'seru', { ranking }, humans)).toBe(false);
    expect(goalMet(win, 'karung', 'gila', { ranking }, humans)).toBe(false);
    expect(goalMet(win, 'tarik', undefined, { ranking }, humans)).toBe(false);
  });

  it("counts a win only for this screen's players, with someone below", () => {
    const cpuWins = [
      { playerId: -1, score: 5, rank: 1 },
      { playerId: 1, score: 2, rank: 2 },
    ];
    expect(goalMet(win, 'tarik', 'gila', { ranking: cpuWins }, humans)).toBe(false);
    const alone = [{ playerId: 1, score: 5, rank: 1 }];
    expect(goalMet(win, 'tarik', 'gila', { ranking: alone }, humans)).toBe(false);
    const allTied = [
      { playerId: 1, score: 5, rank: 1 },
      { playerId: -1, score: 5, rank: 1 },
    ];
    expect(goalMet(win, 'tarik', 'gila', { ranking: allTied }, humans)).toBe(false);
  });

  it('judges a streak from the reported stats only', () => {
    const ranking = [{ playerId: 1, score: 5000, rank: 1 }];
    expect(
      goalMet(streak, 'kuis', 'seru', { ranking, stats: [{ playerId: 1, bestStreak: 4 }] }, humans),
    ).toBe(true);
    expect(
      goalMet(streak, 'kuis', 'seru', { ranking, stats: [{ playerId: 1, bestStreak: 3 }] }, humans),
    ).toBe(false);
    expect(goalMet(streak, 'kuis', 'seru', { ranking }, humans)).toBe(false);
    expect(
      goalMet(streak, 'kuis', 'seru', { ranking, stats: [{ playerId: 7, bestStreak: 9 }] }, humans),
    ).toBe(false);
  });
});

describe('streak storage', () => {
  it('starts at zero, counts days in a row and resets after a missed day', () => {
    const s = memory();
    expect(dailyStatus(s, '2026-12-06')).toEqual({ done: false, streak: 0 });
    expect(completeDaily(s, '2026-12-06')).toBe(1);
    expect(completeDaily(s, '2026-12-06')).toBe(1);
    expect(dailyStatus(s, '2026-12-06')).toEqual({ done: true, streak: 1 });
    // The next day the streak still shows until it is done again.
    expect(dailyStatus(s, '2026-12-07')).toEqual({ done: false, streak: 1 });
    expect(completeDaily(s, '2026-12-07')).toBe(2);
    expect(completeDaily(s, '2026-12-08')).toBe(3);
    // A missed day breaks it.
    expect(dailyStatus(s, '2026-12-10')).toEqual({ done: false, streak: 0 });
    expect(completeDaily(s, '2026-12-10')).toBe(1);
  });

  it('ignores broken stored values', () => {
    const s = memory();
    s.set('daily.done', 42);
    s.set('daily.streak', 'lots');
    expect(dailyStatus(s, '2026-12-06')).toEqual({ done: false, streak: 0 });
    s.set('daily.done', '2026-12-06');
    expect(dailyStatus(s, '2026-12-06')).toEqual({ done: true, streak: 1 });
  });
});
