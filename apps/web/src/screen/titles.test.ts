import type { GameResult } from '@hoorah/sdk';
import { describe, expect, it } from 'vitest';
import { cleanStats, MAX_TITLES, pickTitles } from './titles';

const ranking = (...ids: number[]): GameResult['ranking'] =>
  ids.map((playerId, i) => ({ playerId, score: 100 - i, rank: i + 1 }));

describe('pickTitles', () => {
  it('gives nothing when the game reports no stats', () => {
    expect(pickTitles({ ranking: ranking(1, 2, 3) })).toEqual([]);
    expect(pickTitles({ ranking: ranking(1, 2), stats: [] })).toEqual([]);
  });

  it('crowns a comeback only for a winner who was once last', () => {
    const t = pickTitles({
      ranking: ranking(1, 2, 3),
      stats: [
        { playerId: 1, worstRank: 3 },
        { playerId: 2, worstRank: 3 },
        { playerId: 3, worstRank: 3 },
      ],
    });
    expect(t).toEqual([expect.objectContaining({ playerId: 1, id: 'comeback', title: 'Raja Comeback' })]);
    // Second-to-last at worst is no comeback from the bottom.
    expect(pickTitles({ ranking: ranking(1, 2, 3), stats: [{ playerId: 1, worstRank: 2 }] })).toEqual([]);
    // Alone: nobody to come back against.
    expect(pickTitles({ ranking: ranking(1), stats: [{ playerId: 1, worstRank: 1 }] })).toEqual([]);
  });

  it('gives one title per player and one holder per title, best numbers first', () => {
    const t = pickTitles({
      ranking: ranking(1, 2, 3, 4),
      stats: [
        { playerId: 1, risks: 3, risksWon: 1, fastestMs: 600, surpriseWins: 2 },
        { playerId: 2, risks: 4, risksWon: 0, fastestMs: 900 },
        { playerId: 3, risks: 1, fastestMs: 700 },
        { playerId: 4, fastestMs: 2500 },
      ],
    });
    expect(t.map((x) => [x.playerId, x.id])).toEqual([
      [1, 'surprise'],
      [2, 'nekat'],
      [3, 'petir'],
    ]);
    expect(t[1]?.desc).toBe('Ambil risiko besar 4 kali, 0 berhasil');
    expect(t[2]?.desc).toBe('Reaksi benar tercepat: 0,7 detik');
    expect(t[0]?.desc).toBe('Juara di 2 ronde kejutan');
  });

  it('never praises below the thresholds', () => {
    const t = pickTitles({
      ranking: ranking(1, 2),
      stats: [
        { playerId: 1, risks: 1, fastestMs: 1600, surpriseWins: 0 },
        { playerId: 2, risks: 0, fastestMs: 5000 },
      ],
    });
    expect(t).toEqual([]);
  });

  it('breaks ties by ranking order and ignores players outside the ranking', () => {
    const t = pickTitles({
      ranking: ranking(5, 6),
      stats: [
        { playerId: 9, fastestMs: 100 },
        { playerId: 6, fastestMs: 500 },
        { playerId: 5, fastestMs: 500 },
      ],
    });
    expect(t).toEqual([expect.objectContaining({ playerId: 5, id: 'petir' })]);
  });

  it('stays within the cap', () => {
    const t = pickTitles({
      ranking: ranking(1, 2, 3, 4, 5, 6, 7, 8),
      stats: Array.from({ length: 8 }, (_, i) => ({
        playerId: i + 1,
        worstRank: 8,
        surpriseWins: 1,
        risks: 5,
        fastestMs: 300,
      })),
    });
    expect(t.length).toBeLessThanOrEqual(MAX_TITLES);
    expect(new Set(t.map((x) => x.playerId)).size).toBe(t.length);
  });
});

describe('cleanStats', () => {
  it('drops broken entries and fields from an untrusted packet', () => {
    expect(cleanStats('x')).toEqual([]);
    expect(
      cleanStats([
        null,
        { playerId: 'a' },
        { playerId: 1, fastestMs: -5, risks: 2, bestStreak: Number.NaN, extra: 1 },
        { playerId: 1, risks: 9 },
        { playerId: 999 },
      ]),
    ).toEqual([{ playerId: 1, risks: 2 }]);
  });
});
