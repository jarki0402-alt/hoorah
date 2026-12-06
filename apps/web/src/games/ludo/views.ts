/** Phone controller views for Ludo. Pure builders; the driver decides who gets what. */
import type { ControllerView, ViewStat } from '@hoorah/protocol';
import { SWATCH } from './colors';
import {
  type BoardSpec,
  type BonusWhy,
  type ColorId,
  type LudoRules,
  type MoveOption,
  pickId,
} from './logic';
import { STR } from './strings';

const REMATCH = [{ id: 'rematch', label: STR.phoneRematch, style: 'primary' as const }];

export function rollView(
  color: ColorId,
  bonus: boolean,
  needSix: boolean,
  deadline: number,
  rules?: LudoRules,
  why: BonusWhy | null = null,
): ControllerView {
  const name = STR.color(color);
  return {
    kind: 'button',
    eyebrow: bonus ? STR.phoneBonusEyebrow(name, why ?? 'six') : STR.phoneTurnEyebrow(name),
    title: bonus ? STR.phoneBonusTitle : STR.phoneRollTitle,
    label: STR.phoneRollLabel,
    hint: STR.phoneRollHint(needSix, rules),
    deadline: Math.round(deadline),
  };
}

/** What a move does, in a few words. */
export function moveLabel(board: BoardSpec, o: MoveOption, victimNames: (o: MoveOption) => string): string {
  if (o.captures.length) return STR.pickCapture(victimNames(o));
  if (o.home) return STR.pickHome;
  if (o.exit) return STR.pickExit;
  if (o.to > board.lastTrack) return STR.pickToHome(board.home - o.to);
  if (o.jump) return STR.pickJump(o.die);
  if (o.shield) return STR.pickShield(o.die);
  if (o.safe) return STR.pickSafe(o.to - o.from);
  return STR.pickStep(o.to - o.from);
}

/** The pick prompt: one die, two dice to choose from (Seru), both to use (Gila) or the one left. */
export function pickPrompt(rolled: readonly number[], left: readonly number[], both: boolean): string {
  const [a = 1, b] = rolled;
  if (b === undefined) return STR.phonePickTitle(a);
  if (left.length === 1) return STR.phonePickRest(left[0]!);
  return both ? STR.phonePickBoth(a, b) : STR.phonePickOne(a, b);
}

export function pickView(
  board: BoardSpec,
  color: ColorId,
  prompt: string,
  options: readonly MoveOption[],
  victimNames: (o: MoveOption) => string,
  deadline: number,
  twoDice = false,
): ControllerView {
  const s = SWATCH[color];
  return {
    kind: 'choice',
    title: STR.phoneTurnEyebrow(STR.color(color)),
    prompt,
    deadline: Math.round(deadline),
    options: options.map((o) => ({
      id: pickId(o, twoDice),
      label: moveLabel(board, o, victimNames),
      color: s.main,
      dark: s.dark,
    })),
  };
}

/** The dice of a roll in words ("6", "6 & 3"). */
export function diceText(rolled: readonly number[]): string {
  return rolled.join(' & ');
}

/** The roller while the dice tumble or the pawn walks. */
export function rolledView(rolled: readonly number[] | null): ControllerView {
  const [a, b] = rolled ?? [];
  return {
    kind: 'message',
    eyebrow: STR.phoneRolledEyebrow,
    title:
      a === undefined
        ? STR.phoneRollingSub
        : b === undefined
          ? STR.phoneRolled(a)
          : STR.phoneRolledPair(a, b),
    subtitle: a === undefined ? undefined : STR.phoneMovingSub,
    tone: 'good',
  };
}

export function passView(reason: 'none' | 'triple', needSix: boolean): ControllerView {
  return reason === 'triple'
    ? { kind: 'message', title: STR.phoneTripleTitle, subtitle: STR.phoneTripleSub, tone: 'bad' }
    : { kind: 'message', title: STR.phoneNoneTitle, subtitle: STR.toastNoneSub(needSix), tone: 'warn' };
}

export interface WatchInfo {
  rollerId: number;
  rollerName: string;
  rollerColor: ColorId;
  doing: string;
  myColor: ColorId | null;
  myHome: number;
  pawns: number;
}

export function watchView(w: WatchInfo): ControllerView {
  const stats: ViewStat[] = [];
  if (w.myColor !== null) {
    stats.push({ label: STR.phoneYourColor, value: STR.color(w.myColor) });
    stats.push({ label: STR.phoneHome, value: `${w.myHome}/${w.pawns}` });
  }
  return {
    kind: 'message',
    eyebrow: STR.phoneWatchEyebrow(STR.color(w.rollerColor)),
    title: w.rollerName,
    subtitle: w.doing,
    avatarOf: w.rollerId,
    stats,
  };
}

export function introView(color: ColorId | null): ControllerView {
  if (color === null) return spectatorView();
  const name = STR.color(color);
  return {
    kind: 'message',
    eyebrow: STR.phoneIntroEyebrow,
    title: STR.phoneIntroTitle,
    subtitle: STR.phoneIntroSub(name),
    tone: 'neutral',
  };
}

export function spectatorView(): ControllerView {
  return { kind: 'message', title: STR.phoneSpectator, subtitle: STR.phoneSpectatorSub, tone: 'neutral' };
}

export interface FinalInfo {
  rank: number;
  headline: string;
  home: number;
  pawns: number;
  captures: number;
  sixes: number;
}

export function finalView(f: FinalInfo): ControllerView {
  const win = f.rank === 1;
  return {
    kind: 'result',
    tone: win ? 'win' : 'neutral',
    title: win ? STR.phoneWinTitle : STR.phoneRank(f.rank),
    big: `${f.home}/${f.pawns}`,
    subtitle: STR.phoneFinalSub(f.headline),
    stats: [
      { label: STR.phoneCaptures, value: String(f.captures) },
      { label: STR.phoneSixes, value: String(f.sixes) },
    ],
    actions: REMATCH,
  };
}
