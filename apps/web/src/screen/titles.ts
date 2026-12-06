/**
 * Gelar pemain (PRD 6.6), pure part: fun titles at the end of a match, each one earned from a fact
 * the game measured and reported in `GameResult.stats`. No stat, no title: a game that reports
 * nothing gets none, and nobody gets praise the numbers do not back. One title per player, one
 * holder per title (ties go to the better-ranked player).
 *
 * The result may come from a far-away Host's packet, so every stat is checked here before use.
 */
import type { GameResult, PlayerStats } from '@hoorah/sdk';
import { TITLES } from './strings';

export type TitleId = 'comeback' | 'surprise' | 'nekat' | 'petir';

export interface PlayerTitle {
  playerId: number;
  id: TitleId;
  title: string;
  desc: string;
}

/** Titles shown at most (the results page has room for this many chips). */
export const MAX_TITLES = 6;
/** Tangan Petir only for a reaction that is really quick. */
export const PETIR_MAX_MS = 1500;
/** Si Paling Nekat only after a few real gambles. */
export const NEKAT_MIN = 2;

const STAT_KEYS = ['worstRank', 'fastestMs', 'bestStreak', 'risks', 'risksWon', 'surpriseWins'] as const;
const MAX_STATS = 64;

const isNat = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0;

/** Valid stats only: a known player id once, non-negative finite numbers; anything else dropped. */
export function cleanStats(v: unknown): PlayerStats[] {
  if (!Array.isArray(v)) return [];
  const out: PlayerStats[] = [];
  const seen = new Set<number>();
  for (const x of v.slice(0, MAX_STATS)) {
    if (typeof x !== 'object' || x === null) continue;
    const o = x as Record<string, unknown>;
    const id = o.playerId;
    if (typeof id !== 'number' || !Number.isInteger(id) || Math.abs(id) > 255 || seen.has(id)) continue;
    seen.add(id);
    const s: PlayerStats = { playerId: id };
    for (const k of STAT_KEYS) if (isNat(o[k])) s[k] = o[k] as number;
    out.push(s);
  }
  return out;
}

const seconds = (ms: number): string => (Math.round(ms / 100) / 10).toLocaleString('id-ID');

interface Rule {
  id: TitleId;
  /** Candidates and how good they are (higher is better); null = not earned. */
  score: (s: PlayerStats, rank: number, lastRank: number) => number | null;
  text: (s: PlayerStats) => { title: string; desc: string };
}

const RULES: readonly Rule[] = [
  {
    id: 'comeback',
    score: (s, rank, lastRank) =>
      rank === 1 && lastRank > 1 && s.worstRank !== undefined && s.worstRank >= lastRank ? 1 : null,
    text: () => ({ title: TITLES.comeback, desc: TITLES.comebackDesc }),
  },
  {
    id: 'surprise',
    score: (s) => (s.surpriseWins !== undefined && s.surpriseWins >= 1 ? s.surpriseWins : null),
    text: (s) => ({ title: TITLES.surprise, desc: TITLES.surpriseDesc(s.surpriseWins ?? 1) }),
  },
  {
    id: 'nekat',
    score: (s) =>
      s.risks !== undefined && s.risks >= NEKAT_MIN ? s.risks * 100 + Math.min(99, s.risksWon ?? 0) : null,
    text: (s) => ({ title: TITLES.nekat, desc: TITLES.nekatDesc(s.risks ?? 0, s.risksWon ?? 0) }),
  },
  {
    id: 'petir',
    score: (s) => (s.fastestMs !== undefined && s.fastestMs <= PETIR_MAX_MS ? -s.fastestMs : null),
    text: (s) => ({ title: TITLES.petir, desc: TITLES.petirDesc(seconds(s.fastestMs ?? 0)) }),
  },
];

/** The titles a finished match earns, in rule order. */
export function pickTitles(result: Pick<GameResult, 'ranking' | 'stats'>): PlayerTitle[] {
  const ranking = Array.isArray(result.ranking) ? result.ranking : [];
  const order = new Map<number, number>();
  const rankOf = new Map<number, number>();
  ranking.forEach((r, i) => {
    if (!order.has(r.playerId)) order.set(r.playerId, i);
    rankOf.set(r.playerId, r.rank);
  });
  const lastRank = Math.max(1, ...ranking.map((r) => r.rank));
  const stats = cleanStats(result.stats).filter((s) => order.has(s.playerId));
  const titled = new Set<number>();
  const out: PlayerTitle[] = [];
  for (const rule of RULES) {
    let best: { s: PlayerStats; v: number } | null = null;
    for (const s of stats) {
      if (titled.has(s.playerId)) continue;
      const v = rule.score(s, rankOf.get(s.playerId) ?? lastRank, lastRank);
      if (v === null) continue;
      const better =
        best === null ||
        v > best.v ||
        (v === best.v && (order.get(s.playerId) ?? 0) < (order.get(best.s.playerId) ?? 0));
      if (better) best = { s, v };
    }
    if (!best) continue;
    titled.add(best.s.playerId);
    out.push({ playerId: best.s.playerId, id: rule.id, ...rule.text(best.s) });
    if (out.length >= MAX_TITLES) break;
  }
  return out;
}
