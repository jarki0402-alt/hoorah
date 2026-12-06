/** Phone controller views for Ular Tangga. Pure builders; the driver decides who gets what. */
import type { ControllerView, ViewAction, ViewStat } from '@hoorah/protocol';
import type { CardId, HandCardId, MovePlan, PlayerStats, Standing, Walk } from './logic';
import { CARD_TEXT, STR } from './strings';

const REACTIONS: ViewAction[] = [
  { id: 'cheer', label: STR.phoneCheer, style: 'yellow' },
  { id: 'boo', label: STR.phoneBoo, style: 'secondary' },
];

const REMATCH: ViewAction[] = [{ id: 'rematch', label: STR.phoneRematch, style: 'primary' }];

export interface Mine {
  pos: number;
  rank: number;
  total: number;
  /** Kartu rahasia in hand (Seru, Gila); left out on Santai. */
  hand?: readonly HandCardId[];
}

function mineStats(m: Mine): ViewStat[] {
  const out: ViewStat[] = [
    { label: STR.phonePos, value: STR.phonePosValue(m.pos) },
    { label: STR.phoneRank, value: STR.phoneRankValue(m.rank, m.total) },
  ];
  if (m.hand) out.push({ label: STR.phoneHand, value: handText(m.hand) });
  return out;
}

/** A hand in words for the phone: "Maju 3, Kebal ular 1x". */
export function handText(hand: readonly HandCardId[]): string {
  return hand.length ? hand.map((c) => CARD_TEXT[c].effect).join(', ') : STR.phoneHandNone;
}

/* Choice button colours: roll yellow, cards that help green, cards that hit someone orange. */
const ROLL_BTN = { color: '#FFD23F', dark: '#A87A00' };
const GOOD_BTN = { color: '#8BE06A', dark: '#2F7D39' };
const HIT_BTN = { color: '#FFB27A', dark: '#B8410F' };
const BACK_BTN = { color: '#FFF7EA', dark: '#8A5A2B' };

/** Your turn with kartu rahasia to play: roll, or play one card first. `deadline` is server ms. */
export function handRollView(
  pos: number,
  deadline: number,
  extra: boolean,
  hand: readonly HandCardId[],
  playable: readonly number[],
): ControllerView {
  return {
    kind: 'choice',
    title: extra ? STR.phoneRollEyebrowExtra : STR.phoneRollEyebrow,
    prompt: STR.phoneHandPrompt(pos),
    deadline: Math.round(deadline),
    options: [
      { id: 'roll', label: STR.phoneHandRoll, ...ROLL_BTN },
      ...playable.map((slot) => {
        const c = CARD_TEXT[hand[slot]!];
        return {
          id: `card${slot}`,
          label: STR.phoneHandCard(c.title, c.effect),
          ...(c.good ? GOOD_BTN : HIT_BTN),
        };
      }),
    ],
  };
}

/** What a die would do, for its button. */
export function chooseLabel(
  die: number,
  w: Walk,
  last: number,
  duelWith: string | null,
  card: boolean,
): string {
  if (w.to === last) return STR.phoneChooseWin(die);
  if (w.jump?.kind === 'ladder') return STR.phoneChooseLadder(die, w.landed, w.to);
  if (w.jump?.kind === 'snake') return STR.phoneChooseSnake(die, w.landed, w.to);
  if (w.blocked) return STR.phoneChooseBlocked(die, w.landed);
  if (duelWith) return STR.phoneChooseDuel(die, w.to, duelWith);
  if (card) return STR.phoneChooseCard(die, w.landed);
  return STR.phoneChoosePlain(die, w.to);
}

export interface DieChoice {
  die: number;
  label: string;
  /** Climbs a ladder (green) or slides down a snake (orange). */
  tone: 'good' | 'bad' | 'plain';
}

/** Two dice thrown: pick the one to walk with. */
export function chooseView(
  pair: readonly [number, number],
  choices: readonly DieChoice[],
  deadline: number,
): ControllerView {
  return {
    kind: 'choice',
    title: STR.phoneChooseTitle,
    prompt: STR.phoneChoosePrompt(pair[0], pair[1]),
    deadline: Math.round(deadline),
    options: choices.map((c) => ({
      id: `die${c.die}`,
      label: c.label,
      ...(c.tone === 'good' ? GOOD_BTN : c.tone === 'bad' ? HIT_BTN : ROLL_BTN),
    })),
  };
}

export interface TargetChoice {
  id: number;
  name: string;
  pos: number;
}

/** A card that hits someone: pick who (or keep the card). */
export function targetView(
  card: HandCardId,
  targets: readonly TargetChoice[],
  deadline: number,
): ControllerView {
  return {
    kind: 'choice',
    title: STR.phoneTargetTitle,
    prompt: STR.phoneTargetPrompt(CARD_TEXT[card].effect),
    deadline: Math.round(deadline),
    options: [
      ...targets.map((t) => ({ id: `t${t.id}`, label: STR.phoneTargetOption(t.name, t.pos), ...HIT_BTN })),
      { id: 'back', label: STR.phoneTargetBack, ...BACK_BTN },
    ],
  };
}

/** A new kartu rahasia, shown only on its owner's phone. */
export function drawView(card: HandCardId, full: boolean): ControllerView {
  const c = CARD_TEXT[card];
  return {
    kind: 'result',
    tone: 'good',
    title: STR.phoneDrawTitle,
    big: c.effect,
    subtitle: full ? `${STR.phoneDrawSub(c.text)} ${STR.phoneDrawFull}` : STR.phoneDrawSub(c.text),
    chips: [c.title],
  };
}

/** The card player while their card is on the main screen. */
export function playedView(card: HandCardId): ControllerView {
  const c = CARD_TEXT[card];
  return { kind: 'result', tone: 'good', title: STR.phonePlayedTitle, big: c.effect, subtitle: c.text };
}

/** Someone's card hit this player. */
export function hitView(card: HandCardId, byName: string): ControllerView {
  const c = CARD_TEXT[card];
  return { kind: 'result', tone: 'bad', title: STR.phoneHitTitle(byName), big: c.effect, subtitle: c.text };
}

export function introView(size: number, firstName: string | null): ControllerView {
  return {
    kind: 'message',
    eyebrow: STR.phoneIntroEyebrow(size),
    title: STR.phoneIntroTitle,
    subtitle: firstName ? STR.introFirst(firstName) : STR.phoneNoPlayers,
    tone: 'neutral',
  };
}

/** Your turn: one big LEMPAR button. `deadline` is server ms (auto-roll). */
export function rollView(
  pos: number,
  last: number,
  deadline: number,
  extra: boolean,
  pair = false,
): ControllerView {
  return {
    kind: 'button',
    eyebrow: extra ? STR.phoneRollEyebrowExtra : STR.phoneRollEyebrow,
    title: STR.phoneRollTitle(pos, last),
    label: STR.phoneRollLabel,
    hint: pair ? STR.phoneRollHintPair : STR.phoneRollHint,
    deadline: Math.round(deadline),
  };
}

export function watchView(currentId: number, currentName: string, mine: Mine): ControllerView {
  return {
    kind: 'message',
    eyebrow: STR.phoneWaitEyebrow,
    title: currentName,
    avatarOf: currentId,
    stats: mineStats(mine),
    actions: REACTIONS,
  };
}

/** Heads-up for whoever goes next. */
export function nextView(id: number, mine: Mine): ControllerView {
  return {
    kind: 'message',
    eyebrow: STR.phoneNextEyebrow,
    title: STR.phoneIntroTitle,
    avatarOf: id,
    tone: 'warn',
    stats: mineStats(mine),
  };
}

export function idleView(): ControllerView {
  return { kind: 'message', title: STR.phoneNoPlayers, tone: 'warn' };
}

/** The roller while the dice tumble and the token hops. */
export function movingView(id: number, dice: number): ControllerView {
  return {
    kind: 'message',
    eyebrow: STR.phoneMovingEyebrow,
    title: STR.phoneMovingTitle(dice),
    subtitle: STR.phoneMovingSub,
    avatarOf: id,
    tone: 'neutral',
  };
}

/** After a ladder, a snake or a blocked bite. Null when the move was plain. */
export function landView(plan: MovePlan): ControllerView | null {
  if (plan.jump?.kind === 'ladder') {
    return {
      kind: 'result',
      tone: 'good',
      title: STR.phoneLadder,
      big: STR.phoneLanded(plan.to),
      subtitle: STR.phoneLadderSub(plan.jump.from, plan.jump.to),
    };
  }
  if (plan.jump?.kind === 'snake') {
    return {
      kind: 'result',
      tone: 'bad',
      title: STR.phoneSnake,
      big: STR.phoneLanded(plan.to),
      subtitle: STR.phoneSnakeSub(plan.jump.from, plan.jump.to),
    };
  }
  if (plan.blocked) {
    return {
      kind: 'result',
      tone: 'good',
      title: STR.phoneBlocked,
      big: STR.phoneLanded(plan.to),
      subtitle: STR.phoneBlockedSub,
    };
  }
  return null;
}

export function cardView(card: CardId): ControllerView {
  const c = CARD_TEXT[card];
  return {
    kind: 'result',
    tone: c.good ? 'good' : 'bad',
    title: c.title,
    big: c.effect,
    subtitle: c.text,
    chips: [STR.phoneCardEyebrow],
  };
}

export function skipView(): ControllerView {
  return { kind: 'result', tone: 'bad', title: STR.phoneSkipTitle, subtitle: STR.phoneSkipSub };
}

export function duelCountView(
  value: number,
  color: string,
  opponentId: number,
  opponentName: string,
): ControllerView {
  return {
    kind: 'countdown',
    value: String(value),
    title: STR.phoneDuelCount,
    subtitle: STR.phoneDuelVs(opponentName),
    color,
    opponents: [opponentId],
  };
}

export function duelTapView(
  color: string,
  opponentName: string,
  secs: number,
  me: number,
  them: number,
  rate: number,
): ControllerView {
  return {
    kind: 'tap',
    teamName: STR.phoneDuelTeam,
    teamColor: color,
    label: STR.duelGo,
    round: STR.phoneDuelRound(opponentName, secs),
    rate: rate.toFixed(1).replace('.', ','),
    power: Math.round(Math.min(1, rate / 10) * 100) / 100,
    lead: STR.phoneDuelLead(me, them),
  };
}

export function duelWatchView(a: number, aName: string, bName: string, mine: Mine): ControllerView {
  return {
    kind: 'message',
    eyebrow: STR.phoneDuelEyebrow,
    title: STR.phoneDuelWatch(aName, bName),
    subtitle: STR.phoneDuelWatchSub,
    avatarOf: a,
    tone: 'warn',
    stats: mineStats(mine),
    actions: REACTIONS,
  };
}

export function duelResultView(
  outcome: 'win' | 'lose' | 'tie',
  me: number,
  them: number,
  opponentName: string,
  back: number,
): ControllerView {
  if (outcome === 'tie') {
    return {
      kind: 'result',
      tone: 'neutral',
      title: STR.phoneDuelTie,
      big: STR.phoneDuelScore(me, them),
      subtitle: STR.phoneDuelTieSub,
    };
  }
  const won = outcome === 'win';
  return {
    kind: 'result',
    tone: won ? 'win' : 'lose',
    title: won ? STR.phoneDuelWin : STR.phoneDuelLose,
    big: STR.phoneDuelScore(me, them),
    subtitle: won ? STR.phoneDuelWinSub(opponentName, back) : STR.phoneDuelLoseSub(back),
  };
}

function ownStats(s: PlayerStats): ViewStat[] {
  return [
    { label: STR.phoneLadders, value: String(s.ladders) },
    { label: STR.phoneSnakes, value: String(s.snakes) },
    { label: STR.phoneDuels, value: String(s.duelsWon) },
  ];
}

export function finalView(s: Standing, headline: string): ControllerView {
  return {
    kind: 'result',
    tone: s.rank === 1 ? 'win' : 'neutral',
    title: s.rank === 1 ? STR.phoneFinalWin : STR.phoneFinalRank(s.rank),
    big: s.finished ? STR.rankFinished : STR.phonePosValue(s.pos),
    subtitle: STR.phoneFinalSub(headline),
    stats: ownStats(s.stats),
    actions: REMATCH,
  };
}
