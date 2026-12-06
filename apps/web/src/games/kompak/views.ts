/**
 * Declarative phone screens for each phase. Pure: derived from the match only, so the driver can
 * recompute them at any time (e.g. when a phone reconnects) and send only what changed.
 */

import type { ControllerView } from '@hoorah/protocol';
import { BETS, type Bet, coopTitle, isBet, type KompakMatch, type SceneOutcome } from './logic';
import { formatNumber, LETTERS, STR } from './strings';

export interface OptionColor {
  color: string;
  dark: string;
}

/** Option colours A–D, shared by the main screen cards and phone buttons (ink text on all). */
export const OPTION_COLORS: readonly OptionColor[] = [
  { color: '#FF8A3D', dark: '#C25A1C' },
  { color: '#3FC489', dark: '#22875A' },
  { color: '#FFC928', dark: '#C99A12' },
  { color: '#5AB4F0', dark: '#2C80BA' },
];

/** Displayed option index from a phone action id ('A'..'D'); -1 if not an option. */
export function optionIndex(id: string | undefined): number {
  if (!id) return -1;
  return (LETTERS as readonly string[]).indexOf(id.trim().toUpperCase());
}

/** Phone colours of the three bets: calm grey, yellow, hot orange. */
export const BET_COLORS: readonly OptionColor[] = [
  { color: '#C4C7CC', dark: '#8C9096' },
  { color: '#FFC928', dark: '#C99A12' },
  { color: '#FF8A3D', dark: '#C25A1C' },
];

/** Action id of a bet button ("×2"). */
export const betKey = (bet: Bet) => `×${bet}`;

/** The bet a phone action names ("×1".."×3", or a bare "1".."3"); null if not a bet. */
export function betFromAction(id: string | undefined): Bet | null {
  if (!id) return null;
  const n = Number(id.trim().replace(/^[×xX]/, ''));
  return isBet(n) ? n : null;
}

/** Chips explaining a paying outcome: base, bonus, bet. */
function paidChips(
  o: SceneOutcome & { bonus: number },
  label: (n: number) => string,
  bonusLabel: (n: number) => string,
): string[] {
  const chips = [label(o.points - o.bonus)];
  if (o.bonus > 0) chips.push(bonusLabel(o.bonus));
  if (o.bet > 1) chips.push(STR.chipBet(o.bet));
  return chips;
}

/** Chips explaining a loss: plain miss or a lost bet. */
function lossChips(o: SceneOutcome): string[] | undefined {
  if (o.points >= 0) return undefined;
  return [o.bet > 1 ? STR.chipBetLost(o.bet, -o.points) : STR.chipLoss(-o.points)];
}

const bigOf = (points: number) => (points < 0 ? formatNumber(points) : `+${formatNumber(points)}`);

export function viewFor(match: KompakMatch, playerId: number, now: number): ControllerView | null {
  const rec = match.record(playerId);
  if (!rec?.present) return null;
  const n = match.round + 1;
  const total = match.total;
  const q = match.prompt;
  const coop = match.coop;
  const title = match.finalRound ? STR.finalQuestion : STR.questionOf(n, total);
  const spectator = (): ControllerView => ({
    kind: 'message',
    eyebrow: title,
    title: STR.spectatorTitle,
    subtitle: STR.spectatorText,
    avatarOf: playerId,
    tone: 'neutral',
  });

  switch (match.phase) {
    case 'start':
      return {
        kind: 'message',
        eyebrow: STR.phoneStartEyebrow,
        title: STR.phoneStartTitle,
        subtitle: coop ? STR.phoneStartCoop(total) : STR.phoneStartGroup(total),
        avatarOf: playerId,
        tone: 'neutral',
      };

    case 'intro': {
      const banner = match.banner;
      if (match.beda) {
        return {
          kind: 'message',
          eyebrow: title,
          title: STR.bedaTitle,
          subtitle: coop ? STR.bedaTextCoop : STR.bedaTextGroup,
          avatarOf: playerId,
          tone: 'warn',
        };
      }
      return {
        kind: 'message',
        eyebrow: title,
        title: banner ? STR.bannerTitle[banner] : q.category,
        subtitle: banner ? STR.bannerText[banner] : STR.phoneIntroText,
        avatarOf: playerId,
        tone: banner ? 'warn' : 'neutral',
      };
    }

    case 'bet': {
      if (!match.isParticipant(playerId)) return spectator();
      const mine = match.bets.get(playerId);
      if (mine === undefined) {
        return {
          kind: 'choice',
          title: STR.betChoiceTitle(title),
          prompt: STR.betPrompt(q.category),
          progress: { done: match.round, total },
          deadline: Math.round(match.clock.server(match.phaseEnd, now)),
          streak: rec.streak,
          options: BETS.map((bet) => ({
            id: betKey(bet),
            label: STR.betOption(bet, match.lossFor(bet)),
            color: BET_COLORS[bet - 1]!.color,
            dark: BET_COLORS[bet - 1]!.dark,
          })),
        };
      }
      return {
        kind: 'locked',
        label: STR.betOption(mine, match.lossFor(mine)),
        key: betKey(mine),
        color: BET_COLORS[mine - 1]!.color,
        dark: BET_COLORS[mine - 1]!.dark,
        title: STR.betLockedTitle,
        chips: [STR.betLockedChip],
        waitingFor: match.waitingForBets(),
      };
    }

    case 'question': {
      if (!match.isParticipant(playerId)) return spectator();
      const bet = match.betOf(playerId);
      const mine = match.answers.get(playerId);
      if (!mine) {
        let heading = match.beda ? STR.questionBeda(title) : title;
        if (match.betRound) heading = STR.questionWithBet(heading, bet);
        return {
          kind: 'choice',
          title: heading,
          prompt: q.q,
          progress: { done: match.round, total },
          deadline: Math.round(match.deadlineServer(now)),
          streak: rec.streak,
          options: q.options.map((label, i) => ({
            id: LETTERS[i]!,
            label,
            color: OPTION_COLORS[i]!.color,
            dark: OPTION_COLORS[i]!.dark,
          })),
        };
      }
      const chips: string[] = [
        match.beda ? STR.lockedChipBeda : coop ? STR.lockedChipCoop : STR.lockedChipGroup,
      ];
      if (bet > 1) chips.push(STR.chipBet(bet));
      return {
        kind: 'locked',
        label: q.options[mine.option] ?? '',
        key: LETTERS[mine.option] ?? '',
        color: OPTION_COLORS[mine.option]!.color,
        dark: OPTION_COLORS[mine.option]!.dark,
        title: STR.lockedTitle,
        chips,
        waitingFor: match.waitingFor(),
      };
    }

    case 'reveal': {
      const o = match.outcomeOf(playerId);
      const result = match.result;
      if (!o || !result) {
        return {
          kind: 'message',
          eyebrow: title,
          title: STR.spectatorRevealTitle,
          subtitle: STR.spectatorRevealText,
          avatarOf: playerId,
          tone: 'neutral',
        };
      }
      const label = o.option !== null ? (q.options[o.option] ?? '') : '';
      const top = result.winners[0];
      const topLine = top !== undefined ? STR.resultTopPick(q.options[top] ?? '') : STR.resultNoTop;
      const stats =
        result.mode === 'sehati'
          ? [
              { label: STR.statMeter, value: STR.meterValue(match.coopPercent) },
              { label: STR.statKompak, value: STR.statKompakValue(match.coopHits, match.coopRounds) },
            ]
          : [
              {
                label: STR.statRank,
                value: STR.statRankValue(match.rankOf(playerId)?.rank ?? 1, match.roster.length),
              },
              { label: STR.statKompak, value: STR.statKompakValue(rec.hits, rec.played) },
            ];
      const chips = lossChips(o);
      const bad = (heading: string, subtitle: string): ControllerView => ({
        kind: 'result',
        tone: 'bad',
        title: heading,
        big: bigOf(o.points),
        subtitle,
        ...(chips ? { chips } : {}),
        stats,
      });
      const picked = result.counts[o.option ?? 0] ?? 1;
      switch (o.kind) {
        case 'kompak':
          return {
            kind: 'result',
            tone: 'good',
            title: o.bonus > 0 ? STR.resultAll : STR.resultKompak,
            big: bigOf(o.points),
            subtitle: STR.resultYourPick(label, picked),
            chips: paidChips(o, STR.chipKompak, STR.chipAll),
            stats,
          };
        case 'sehati':
          return {
            kind: 'result',
            tone: 'good',
            title: STR.resultSehati,
            big: bigOf(o.points),
            subtitle: STR.resultBothPick(label),
            chips: paidChips(o, STR.chipSehati, STR.chipAll),
            stats,
          };
        case 'beda':
          return {
            kind: 'result',
            tone: 'good',
            title: result.mode === 'sehati' ? STR.resultBedaCoop : STR.resultBeda,
            big: bigOf(o.points),
            subtitle: STR.resultYourPick(label, picked),
            chips: paidChips(o, STR.chipBeda, STR.chipLone),
            stats,
          };
        case 'ikut':
          return result.mode === 'sehati'
            ? bad(STR.resultKembar, STR.resultBothPick(label))
            : bad(STR.resultIkut, STR.resultYourPick(label, picked));
        case 'apart': {
          const partner = result.outcomes.find((x) => x.playerId !== playerId);
          const theirs = partner?.option != null ? (q.options[partner.option] ?? '') : '';
          return bad(STR.resultApart, theirs ? STR.resultPartnerPick(theirs) : STR.resultYourPick(label, 1));
        }
        case 'alone':
        case 'minority':
          return bad(
            o.kind === 'alone' ? STR.resultAlone : STR.resultMinority,
            o.kind === 'alone' ? STR.resultYourPick(label, 1) : topLine,
          );
        case 'solo':
          return {
            kind: 'result',
            tone: 'neutral',
            title: STR.resultSolo,
            big: '+0',
            subtitle: STR.resultSoloText,
          };
        default:
          return bad(STR.resultMissed, topLine);
      }
    }

    case 'final':
    case 'ended': {
      const betStat =
        rec.betsWon + rec.betsLost > 0
          ? [{ label: STR.statBets, value: STR.statBetsValue(rec.betsWon, rec.betsLost) }]
          : [];
      if (coop && match.coopRounds > 0) {
        const pct = match.coopPercent;
        const t = coopTitle(pct);
        return {
          kind: 'result',
          tone: pct >= 50 ? 'win' : 'neutral',
          title: t.title,
          big: STR.meterValue(pct),
          subtitle: t.text,
          stats: [
            { label: STR.statKompak, value: STR.statKompakValue(match.coopHits, match.coopRounds) },
            { label: STR.statCoopStreak, value: String(match.coopBestStreak) },
            { label: STR.finalTotal, value: formatNumber(rec.score) },
            ...betStat,
          ],
        };
      }
      const ranking = match.ranking();
      const rank = ranking.find((r) => r.playerId === playerId)?.rank ?? 1;
      const win = rank === 1 && rec.score > 0;
      const gap = Math.max(0, (ranking[0]?.score ?? 0) - rec.score);
      return {
        kind: 'result',
        tone: win ? 'win' : 'lose',
        title: win ? STR.finalWin : STR.finalRank(rank),
        big: formatNumber(rec.score),
        subtitle: win || gap === 0 ? STR.finalTotal : STR.finalGap(gap),
        stats: [
          { label: STR.statRank, value: STR.statRankValue(rank, match.roster.length) },
          { label: STR.statKompak, value: STR.statKompakValue(rec.hits, rec.played) },
          { label: STR.statBestStreak, value: String(rec.bestStreak) },
          ...betStat,
        ],
      };
    }
  }
}
