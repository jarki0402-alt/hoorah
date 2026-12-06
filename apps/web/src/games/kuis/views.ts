/**
 * Declarative phone screens for each phase. Pure: derived from the match only, so the driver
 * can recompute them at any time (e.g. when a phone reconnects) and send only what changed.
 */

import type { ControllerView } from '@hoorah/protocol';
import { SURPRISE } from '../common/surprise-strings';
import { BETS, type Bet, computeAwards, isBet, type KuisMatch, SCORING, type SoloRecord } from './logic';
import { formatNumber, formatSeconds, LETTERS, STR } from './strings';

export interface OptionColor {
  color: string;
  dark: string;
}

/** Answer colors A–D, shared by TV tiles and phone buttons. */
export const OPTION_COLORS: readonly OptionColor[] = [
  { color: '#FF8A3D', dark: '#C9601E' },
  { color: '#5AA9FF', dark: '#2F7FD6' },
  { color: '#FFC928', dark: '#C99A12' },
  { color: '#2DD4BF', dark: '#15A08F' },
];

/** Displayed option index from a phone action id ('A'..'D'); -1 if not an option. */
export function optionIndex(id: string | undefined): number {
  if (!id) return -1;
  return (LETTERS as readonly string[]).indexOf(id.trim().toUpperCase());
}

/** Progress toward the capped streak bonus (+100 per correct in a row, up to +300). */
function streakMeter(streak: number): { done: number; total: number; label: string } {
  const total = SCORING.streakFull;
  if (streak <= 0) return { done: 0, total, label: STR.streakBroken };
  if (streak >= total) return { done: total, total, label: STR.streakHot };
  return {
    done: streak,
    total,
    label: STR.streakNeed(Math.min(SCORING.streakCap, SCORING.streakStep * streak)),
  };
}

/** Phone colours of the three bets: calm grey, yellow, hot orange. */
export const BET_COLORS: readonly OptionColor[] = [
  { color: '#C4C7CC', dark: '#8C9096' },
  { color: '#FFC928', dark: '#C99A12' },
  { color: '#FF8A3D', dark: '#C9601E' },
];

/** Action id of a bet button ("×2"). */
export const betKey = (bet: Bet) => `×${bet}`;

/** The bet a phone action names ("×1".."×3", or a bare "1".."3"); null if not a bet. */
export function betFromAction(id: string | undefined): Bet | null {
  if (!id) return null;
  const n = Number(id.trim().replace(/^[×xX]/, ''));
  return isBet(n) ? n : null;
}

/** Points the winner is ahead of this player; 0 for the winner. */
function gapToTop(match: KuisMatch, playerId: number): number {
  const ranking = match.ranking();
  const top = ranking[0]?.score ?? 0;
  const mine = ranking.find((r) => r.playerId === playerId)?.score ?? 0;
  return Math.max(0, top - mine);
}

/**
 * The view a given player should see right now, or null if they are unknown to the match.
 * `record` is the solo record line, once a solo match has reached its final card.
 */
export function viewFor(
  match: KuisMatch,
  playerId: number,
  now: number,
  record: SoloRecord | null = null,
): ControllerView | null {
  const rec = match.record(playerId);
  if (!rec?.present) return null;
  const n = match.round + 1;
  const total = match.total;
  const q = match.question;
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
        subtitle: STR.phoneStartText(total),
        avatarOf: playerId,
        tone: 'neutral',
      };

    case 'intro': {
      const banner = match.banner;
      const surprise = match.surprise;
      return {
        kind: 'message',
        eyebrow: surprise ? `${SURPRISE.eyebrow} · ${title}` : title,
        title: banner ? STR.bannerTitle[banner] : surprise ? STR.surpriseTitle[surprise] : q.category,
        subtitle: banner
          ? STR.bannerText[banner]
          : surprise
            ? STR.surpriseText[surprise]
            : STR.phoneIntroText,
        tone: banner || surprise ? 'warn' : 'neutral',
      };
    }

    case 'bet': {
      if (!match.isParticipant(playerId)) return spectator();
      const mine = match.bets.get(playerId);
      const loss = match.rules.loss;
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
            label: STR.betOption(bet, loss[bet - 1] ?? 0),
            color: BET_COLORS[bet - 1]!.color,
            dark: BET_COLORS[bet - 1]!.dark,
          })),
        };
      }
      return {
        kind: 'locked',
        label: STR.betOption(mine, loss[mine - 1] ?? 0),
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
        return {
          kind: 'choice',
          title: match.betRound ? STR.questionWithBet(title, bet) : title,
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
      const chips = [STR.seconds(formatSeconds(mine.timeMs))];
      if (match.participants.length > 1 && match.fastestAnswer() === playerId) chips.push(STR.fastestSoFar);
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
      const outcome = match.outcomes.find((o) => o.playerId === playerId);
      if (!outcome) {
        return {
          kind: 'message',
          eyebrow: title,
          title: STR.spectatorRevealTitle,
          subtitle: STR.spectatorRevealText,
          avatarOf: playerId,
          tone: 'neutral',
        };
      }
      const rank = match.rankOf(playerId);
      const stats = [
        match.solo
          ? { label: STR.finalTotal, value: formatNumber(rec.score) }
          : { label: STR.statRank, value: STR.statRankValue(rank?.rank ?? 1, match.roster.length) },
        { label: STR.statStreak, value: STR.statStreakValue(rec.streak) },
      ];
      const s = outcome.score;
      if (s.correct && match.surprise === 'rebutan' && s.total === 0) {
        // Rebutan: right, but someone was quicker. The streak still counts.
        return {
          kind: 'result',
          tone: 'neutral',
          title: STR.resultCorrect,
          big: '+0',
          chips: [STR.surpriseLost],
          stats,
          streak: streakMeter(rec.streak),
        };
      }
      if (s.correct) {
        const chips = [STR.chipBase(s.base), STR.chipSpeed(s.speed)];
        if (match.surprise) chips.push(STR.surpriseTitle[match.surprise]);
        if (s.streakBonus > 0) chips.push(STR.chipStreak(s.streakBonus));
        if (s.bet > 1) chips.push(STR.chipBet(s.bet));
        // Near miss, honestly measured: how far behind the fastest correct answer this one was.
        const fastest = match.outcomes.find((o) => o.playerId === match.fastestCorrect);
        if (match.outcomes.length > 1 && fastest && outcome.timeMs !== null && fastest.timeMs !== null) {
          chips.push(
            fastest.playerId === playerId
              ? STR.chipFastest
              : STR.chipBehind(formatSeconds(outcome.timeMs - fastest.timeMs)),
          );
        }
        return {
          kind: 'result',
          tone: 'good',
          title: STR.resultCorrect,
          big: `+${formatNumber(s.total)}`,
          chips,
          stats,
          streak: streakMeter(rec.streak),
        };
      }
      const chips: string[] = [];
      if (s.penalty > 0) chips.push(s.bet > 1 ? STR.chipBetLost(s.bet, s.penalty) : STR.chipLoss(s.penalty));
      return {
        kind: 'result',
        tone: 'bad',
        title: outcome.option === null ? STR.resultMissed : STR.resultWrong,
        big: s.total < 0 ? formatNumber(s.total) : '+0',
        subtitle: STR.resultAnswer(LETTERS[q.answer] ?? '', q.options[q.answer] ?? ''),
        ...(chips.length ? { chips } : {}),
        stats,
        streak: streakMeter(rec.streak),
      };
    }

    case 'final':
    case 'ended': {
      const rank = match.rankOf(playerId)?.rank ?? 1;
      const awards = computeAwards(match.awardStats()).filter((a) => a.playerId === playerId);
      const betStat =
        rec.betsWon + rec.betsLost > 0
          ? [{ label: STR.statBets, value: STR.statBetsValue(rec.betsWon, rec.betsLost) }]
          : [];
      if (match.solo && record) {
        return {
          kind: 'result',
          tone: record.isNew ? 'win' : 'good',
          title: STR.phoneSoloDone,
          big: formatNumber(rec.score),
          subtitle: record.text,
          chips: awards.map((a) => a.title),
          stats: [
            { label: STR.statCorrect, value: STR.statCorrectValue(rec.correct, rec.asked) },
            { label: STR.statBestStreak, value: String(rec.bestStreak) },
            ...betStat,
          ],
        };
      }
      const gap = gapToTop(match, playerId);
      return {
        kind: 'result',
        tone: rank === 1 ? 'win' : 'lose',
        title: rank === 1 ? STR.finalWin : STR.finalRank(rank),
        big: formatNumber(rec.score),
        subtitle: rank === 1 || gap === 0 ? STR.finalTotal : STR.finalGap(gap),
        chips: awards.map((a) => a.title),
        stats: [
          { label: STR.statRank, value: STR.statRankValue(rank, match.roster.length) },
          { label: STR.statCorrect, value: STR.statCorrectValue(rec.correct, rec.asked) },
          { label: STR.statBestStreak, value: String(rec.bestStreak) },
          ...betStat,
        ],
      };
    }
  }
}
