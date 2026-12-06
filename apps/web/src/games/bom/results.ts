/**
 * End of a Bom Oper session: the platform result (most lives first, then who lasted longer, then
 * less time holding a bomb) and one title for every runner, picked from their session stats. A
 * place decided by a tie-break says so (labels, subtitle, the phone's result), never silently.
 */
import type { PlayerInfo } from '@hoorah/protocol';
import type { GameAward, GameIcon, GameResult } from '@hoorah/sdk';
import { assignTitles, type TitleRule } from '../../shared/kotak/titles';
import type { BomMatch, Runner } from './logic';
import { STR } from './strings';

type AwardKey = keyof typeof STR.awards;

const ICONS: Record<AwardKey, GameIcon> = {
  champ: 'crown',
  passer: 'zap',
  slippery: 'star',
  near: 'fire',
  panic: 'zap',
  tough: 'heart',
  escaper: 'fire',
  streak: 'star',
  magnet: 'target',
  brave: 'heart',
};

function awardFor(key: AwardKey, r: Runner): GameAward {
  const s = r.stats;
  const a = STR.awards;
  const desc: Record<AwardKey, string> = {
    champ: a.champ.desc(r.lives),
    passer: a.passer.desc(s.passes),
    slippery: a.slippery.desc(Math.round(s.holdTime)),
    near: a.near.desc(s.nearMisses),
    panic: a.panic.desc(Math.round(s.distance)),
    tough: a.tough.desc(),
    escaper: a.escaper.desc(s.escapes),
    streak: a.streak.desc(s.bestStreak),
    magnet: a.magnet.desc(s.caught),
    brave: a.brave.desc(),
  };
  return { playerId: r.id, title: a[key].title, desc: desc[key], icon: ICONS[key] };
}

/** One title per runner: the winner first, then the best fit for everyone else. */
export function pickAwards(m: BomMatch): GameAward[] {
  const order = m.standings();
  const top = order[0];
  const by = new Map(m.runners.map((r) => [r.id, r]));
  const r = (id: number) => by.get(id)!;
  const rules: TitleRule<AwardKey>[] = [
    { key: 'champ', score: (id) => (top && id === top.id && r(id).lives > 0 ? 1 : null) },
    { key: 'near', score: (id) => (r(id).stats.nearMisses >= 1 ? r(id).stats.nearMisses : null) },
    { key: 'passer', score: (id) => (r(id).stats.passes >= 2 ? r(id).stats.passes : null) },
    { key: 'tough', score: (id) => (r(id).lives === 1 && !r(id).out ? 1 : null) },
    { key: 'escaper', score: (id) => (r(id).stats.escapes >= 2 ? r(id).stats.escapes : null) },
    { key: 'streak', score: (id) => (r(id).stats.bestStreak >= 3 ? r(id).stats.bestStreak : null) },
    { key: 'slippery', score: (id) => (r(id).stats.caught <= 1 ? -r(id).stats.holdTime : null) },
    { key: 'magnet', score: (id) => (r(id).stats.caught >= 3 ? r(id).stats.caught : null) },
    { key: 'panic', score: (id) => (r(id).stats.distance >= 40 ? r(id).stats.distance : null) },
  ];
  const titles = assignTitles(
    m.runners.map((x) => x.id),
    rules,
    'brave',
  );
  return m.runners.map((x) => awardFor(titles.get(x.id) ?? 'brave', x));
}

/** Hold time as shown (one decimal): equal shown seconds are a real tie. */
const shown = (s: number): number => Math.round(s * 10) / 10;

/** How `a` and `b` (same lives) were split: who lasted longer, or less time with a bomb, or not at all. */
function splitBy(a: Runner, b: Runner): 'later' | 'hold' | null {
  if (a.stats.outRound !== b.stats.outRound) return 'later';
  return shown(a.stats.holdTime) !== shown(b.stats.holdTime) ? 'hold' : null;
}

/**
 * Why the runner at `i` of `order` (standings) is placed against a neighbour with the same lives,
 * phrased for their own phone; null when lives alone decided it.
 */
export function placeWhy(order: readonly Runner[], i: number): string | null {
  const me = order[i];
  if (!me) return null;
  const above = order[i - 1];
  const below = order[i + 1];
  const other = above && above.lives === me.lives ? above : below && below.lives === me.lives ? below : null;
  if (!other) return null;
  const won = other === below;
  const how = splitBy(me, other);
  if (how === 'later') return STR.whyLater(won, other.name);
  if (how === 'hold') return STR.whyHold(won, other.name, me.stats.holdTime, other.stats.holdTime);
  return null;
}

/** The winner's tie-break in one line for the result screen, null when they simply had more lives. */
export function tieNote(order: readonly Runner[]): string | null {
  const [a, b] = order;
  if (!a || !b || a.lives !== b.lives) return null;
  const how = splitBy(a, b);
  if (how === 'later') return STR.tieLater(a.name, b.name);
  if (how === 'hold') return STR.tieHold(a.name, b.name, a.stats.holdTime, b.stats.holdTime);
  return null;
}

export function buildResult(m: BomMatch, awards: GameAward[], cpus: PlayerInfo[]): GameResult {
  const order = m.standings();
  let rank = 0;
  let prevKey = '';
  const ranking = order.map((r, i) => {
    const key = `${r.lives}:${r.stats.outRound}:${shown(r.stats.holdTime)}`;
    if (key !== prevKey) rank = i + 1;
    prevKey = key;
    const tied = order.some((o) => o !== r && o.lives === r.lives);
    const label = !tied
      ? STR.rankLabel(r.lives)
      : r.out
        ? STR.rankOut(r.stats.outRound)
        : STR.rankHold(r.lives, r.stats.holdTime);
    return { playerId: r.id, score: r.lives, rank, label };
  });
  const top = order[0];
  const result: GameResult = {
    title: top ? STR.winner(top.name) : STR.gameTitle,
    subtitle: tieNote(order) ?? STR.winnerSub(m.arena.id, m.roundNo + 1),
    ranking,
    awards,
  };
  const used = cpus.filter((c) => order.some((r) => r.id === c.id));
  if (used.length > 0) result.cpuPlayers = used;
  return result;
}
