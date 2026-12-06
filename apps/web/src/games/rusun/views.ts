/** Phone controller views for Rusun. Pure builders; the driver decides who gets what. */
import type { ControllerView, ViewAction } from '@hoorah/protocol';
import type { BalanceZone, PlayerStats } from './logic';
import type { SoloRecord, Standing } from './results';
import type { Wind } from './rules';
import { STR } from './strings';

const REACTIONS: ViewAction[] = [
  { id: 'cheer', label: STR.phoneCheer, style: 'yellow' },
  { id: 'boo', label: STR.phoneBoo, style: 'secondary' },
];

const AGAIN: ViewAction[] = [{ id: 'rematch', label: STR.phoneAgain, style: 'primary' }];
const REMATCH: ViewAction[] = [{ id: 'rematch', label: STR.phoneRematch, style: 'primary' }];

/**
 * Deadline is server ms. No position indicator: players watch the crane on the main screen. The
 * wind (Seru/Gila) is told here; on Gila only this phone knows its direction and strength.
 */
export function turnView(
  floorNumber: number,
  deadline: number,
  wind: Wind | null = null,
  secret = false,
): ControllerView {
  const windy = wind !== null && wind.power !== 0;
  return {
    kind: 'button',
    eyebrow: windy ? STR.phoneTurnWindEyebrow(wind.power) : STR.phoneTurnEyebrow,
    title: STR.phoneTurnTitle(floorNumber),
    label: STR.phoneTurnLabel,
    hint: windy ? STR.phoneTurnWindHint(STR.windLabel(wind.power), secret) : STR.phoneTurnHint,
    deadline: Math.round(deadline),
  };
}

export function watchView(
  currentId: number,
  currentName: string,
  height: number,
  zone: BalanceZone,
): ControllerView {
  return {
    kind: 'message',
    eyebrow: STR.phoneWaitEyebrow,
    title: currentName,
    avatarOf: currentId,
    stats: [
      { label: STR.phoneHeight, value: STR.phoneHeightValue(height) },
      { label: STR.phoneBalance, value: STR.balance[zone] },
    ],
    actions: REACTIONS,
  };
}

export function introView(round: number, rounds: number, firstName: string | null): ControllerView {
  return {
    kind: 'message',
    eyebrow: STR.phoneIntroEyebrow(round, rounds),
    title: STR.phoneIntroTitle,
    subtitle: firstName ? STR.introFirst(firstName) : STR.phoneNoPlayers,
    tone: 'neutral',
  };
}

/** Heads-up for whoever goes next while the crane fetches the floor. */
export function readyView(id: number): ControllerView {
  return {
    kind: 'message',
    eyebrow: STR.phoneNextEyebrow,
    title: STR.phoneIntroTitle,
    avatarOf: id,
    tone: 'warn',
  };
}

export function idleView(): ControllerView {
  return { kind: 'message', title: STR.phoneNoPlayers, tone: 'warn' };
}

export function missView(strikes: number, max: number, penalty = 0, close = false): ControllerView {
  const chips = [STR.phoneMissChip(strikes, max)];
  if (penalty > 0) chips.push(STR.phoneMissPenalty(penalty));
  return {
    kind: 'result',
    tone: 'bad',
    title: close ? STR.shoutClose : STR.phoneMissTitle,
    subtitle: close && strikes < max - 1 ? STR.phoneMissClose : STR.phoneMissSub(strikes, max),
    chips,
  };
}

export function toppedView(s: PlayerStats, height: number): ControllerView {
  return {
    kind: 'result',
    tone: 'win',
    title: STR.phoneToppedTitle,
    big: STR.popupPoints(3),
    subtitle: STR.phoneToppedSub(height),
    stats: ownStats(s),
  };
}

/** How a landing went beyond PAS or not (Seru/Gila details). */
export interface LandNotes {
  lean: boolean;
  leanPenalty: number;
  bonus: number;
  climax: boolean;
  close: boolean;
}

const PLAIN: LandNotes = { lean: false, leanPenalty: 0, bonus: 0, climax: false, close: false };

export function landView(
  pas: boolean,
  points: number,
  streak: number,
  notes: LandNotes = PLAIN,
): ControllerView {
  const subtitle = notes.lean
    ? STR.phoneLeanSub(notes.leanPenalty)
    : notes.bonus > 0
      ? STR.phoneBonusSub(streak)
      : pas
        ? STR.phonePasSub(streak)
        : notes.close
          ? STR.phoneCloseSub
          : STR.phoneLandSub;
  return {
    kind: 'result',
    tone: notes.lean ? 'bad' : 'good',
    title: notes.lean ? STR.phoneLeanTitle : pas ? STR.phonePas : STR.phoneLanded,
    big: STR.popupPoints(points),
    subtitle,
    ...(notes.climax ? { chips: [STR.phoneClimaxChip] } : {}),
  };
}

function ownStats(s: PlayerStats) {
  return [
    { label: STR.phoneFloors, value: String(s.floors) },
    { label: STR.phonePasCount, value: String(s.pas) },
  ];
}

export interface CollapseViewContext {
  lastRound: boolean;
  solo: boolean;
  height: number;
  collapserName: string;
  /** Overall leader(s) after the bonus, shown on the final collapse. */
  winnerName: string | null;
}

export function collapserView(s: PlayerStats, ctx: CollapseViewContext): ControllerView {
  const subtitle = ctx.solo
    ? STR.phoneSoloLoseSub(ctx.height)
    : ctx.lastRound
      ? STR.phoneLoseSubFinal(ctx.winnerName)
      : STR.phoneLoseSubNext;
  return {
    kind: 'result',
    tone: 'lose',
    title: STR.phoneLoseTitle,
    subtitle,
    stats: ownStats(s),
    ...(ctx.lastRound ? { actions: ctx.solo ? AGAIN : REMATCH } : {}),
  };
}

export function survivorView(s: PlayerStats, ctx: CollapseViewContext): ControllerView {
  return {
    kind: 'result',
    tone: 'win',
    title: STR.phoneWinTitle,
    big: STR.popupPoints(3),
    subtitle: STR.phoneWinSub(ctx.collapserName),
    stats: ownStats(s),
  };
}

export function finalView(
  s: Standing,
  solo: boolean,
  headline: string,
  record: SoloRecord | null = null,
): ControllerView {
  return {
    kind: 'result',
    tone: s.rank === 1 ? 'win' : 'neutral',
    title: solo ? headline : s.rank === 1 ? STR.phoneFinalWin : STR.phoneFinalRank(s.rank),
    // Solo: the headline already gives the tower height (warung included); a second, smaller
    // floor count next to the record line only confuses.
    ...(solo && record ? {} : { big: solo ? STR.phoneFinalSolo(s.floors) : STR.phoneFinalScore(s.score) }),
    subtitle: solo ? record?.text : STR.phoneFinalSub(headline),
    stats: [...ownStats(s), { label: STR.phoneBestStreak, value: String(s.bestStreak) }],
    actions: solo && record ? AGAIN : REMATCH,
  };
}
