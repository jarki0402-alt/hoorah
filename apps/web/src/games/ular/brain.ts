/**
 * The computer opponent for Ular Tangga (PRD 6.4). It plays a solo human's opponent and takes over
 * a seat whose phone dropped mid-game. On Santai rolling has no strategy, so its "skill" is how fast
 * it taps in the duel kilat. On Seru and Gila it also picks a die (looking at ladders, snakes and
 * kotak kejutan) and plays its kartu rahasia when they are worth it. Pure.
 */
import type { PlayerInfo } from '@hoorah/protocol';
import { bySkill, pickWithSlips, soloOpponents, thinkMs, wobble } from '../common/cpu';
import { DUEL_MS, HAND_MAX, HAND_STEPS, MAX_TAP_RATE, type Standing, type UlarLogic, walk } from './logic';

/** Solo play: one opponent; two or more humans: none. */
export function ularOpponents(humans: readonly PlayerInfo[], rnd: () => number = Math.random): PlayerInfo[] {
  return soloOpponents(humans, 1, rnd);
}

/** Pause before the computer rolls (ms). Takeover seats keep a steady 1.5–3 s pace. */
export function rollDelay(skill: number, takeover: boolean, rnd: () => number = Math.random): number {
  if (takeover) return Math.round(1500 + rnd() * 1500);
  return thinkMs(skill, 700, 1800, rnd);
}

/** Average taps per second for a duel at this skill: about 3.6 (easy to beat) up to 8.6 (a fight). */
export function duelRate(skill: number, rnd: () => number = Math.random): number {
  const r = bySkill(skill, 3.6, 8.6) * (1 + 0.1 * wobble(rnd));
  return Math.min(MAX_TAP_RATE - 2, Math.max(2, r));
}

/**
 * Taps for one duelist over the 5 s window: a short reaction delay, then an uneven rhythm that
 * tires a little towards the end. `advance(now)` returns the new whole taps since the last call.
 */
export class DuelTapper {
  private readonly rate: number;
  private readonly begin: number;
  private last: number;
  private acc = 0;

  constructor(
    skill: number,
    private readonly start: number,
    private readonly rnd: () => number = Math.random,
  ) {
    this.rate = duelRate(skill, rnd);
    this.begin = start + bySkill(skill, 420, 200) + rnd() * 160;
    this.last = this.begin;
  }

  advance(now: number): number {
    if (now <= this.last) return 0;
    const from = this.last;
    this.last = now;
    const elapsed = (from - this.start) / DUEL_MS;
    const tired = 1 - 0.12 * Math.min(1, Math.max(0, elapsed));
    const burst = 1 + 0.25 * wobble(this.rnd);
    this.acc += (this.rate * tired * burst * (now - from)) / 1000;
    const whole = Math.floor(this.acc);
    this.acc -= whole;
    return whole;
  }
}

/** A solo game's outcome from the human's side. */
export function soloOutcome(
  standings: readonly Standing[],
  winner: number | null,
  human: number,
): 'win' | 'lose' | 'draw' {
  if (winner !== null) return winner === human ? 'win' : 'lose';
  const me = standings.find((s) => s.id === human);
  return me?.rank === 1 ? 'draw' : 'lose';
}

/** How good walking with a die looks: the square it ends on, plus a kartu rahasia from a kotak kejutan. */
export function dieValue(L: UlarLogic, id: number, die: number): number {
  const w = L.preview(id, die);
  const p = L.player(id)!;
  const card = L.rules.hand && !w.jump && L.board.surprises.includes(w.landed) && p.hand.length < HAND_MAX;
  return w.to + (card ? 3 : 0) + die * 0.01;
}

/** The die the computer walks with (two dice thrown), with slips that get rarer as skill rises. */
export function chooseDie(L: UlarLogic, id: number, skill: number, rnd: () => number = Math.random): number {
  const [a, b] = L.pair ?? [1, 1];
  const ranked = [a, b].sort((x, y) => dieValue(L, id, y) - dieValue(L, id, x));
  return pickWithSlips(ranked, skill, rnd);
}

/** A card play the computer considers: hand slot, target, and its worth in squares. */
export interface CardPlan {
  slot: number;
  target: number | null;
  value: number;
}

/** Worth of each playable kartu rahasia right now (best target for cards that hit someone). */
export function cardPlans(L: UlarLogic, id: number): CardPlan[] {
  const me = L.player(id)!;
  const lead = Math.max(...[...L.players.values()].filter((p) => p.id !== id).map((p) => p.pos), 0);
  const out: CardPlan[] = [];
  for (const slot of L.playable(id)) {
    const card = me.hand[slot]!;
    switch (card) {
      case 'maju': {
        out.push({ slot, target: null, value: L.preview(id, HAND_STEPS).to - me.pos });
        break;
      }
      case 'dorong':
      case 'tukar': {
        for (const t of L.targetsFor(id, card)) {
          const o = L.player(t)!;
          const leader = o.pos === lead && o.pos > me.pos ? 2 : 0;
          const value =
            card === 'dorong'
              ? o.pos - walk(L.board, o.pos, -HAND_STEPS, o.shield).to + leader
              : o.pos - me.pos + leader;
          out.push({ slot, target: t, value });
        }
        break;
      }
      case 'perisai': {
        if (me.shield) break;
        // Snakes within the next two rolls, weighted by how far they drop.
        let risk = 0;
        for (const j of L.board.snakes) {
          if (j.from > me.pos && j.from <= me.pos + 12) risk += (j.from - j.to) / 8;
        }
        out.push({ slot, target: null, value: Math.min(8, risk) });
        break;
      }
      case 'ulang':
        out.push({ slot, target: null, value: 3.5 });
        break;
    }
  }
  return out.sort((a, b) => b.value - a.value);
}

/**
 * The card the computer plays before rolling, or null to just roll. A card is played when it is
 * worth enough; a full hand (the next kotak kejutan would be a random event) or the last round
 * lowers the bar. Sharper opponents slip less.
 */
export function planCard(
  L: UlarLogic,
  id: number,
  skill: number,
  rnd: () => number = Math.random,
): CardPlan | null {
  const plans = cardPlans(L, id);
  if (!plans.length) return null;
  const me = L.player(id)!;
  const late = L.round >= L.maxRounds - 1 || me.pos >= L.last * 0.75;
  const bar = me.hand.length >= HAND_MAX ? 1 : late ? 0.5 : 3;
  const roll: CardPlan = { slot: -1, target: null, value: bar };
  const ranked = [...plans, roll].sort((a, b) => b.value - a.value);
  const pick = pickWithSlips(ranked, skill, rnd);
  return pick.slot < 0 ? null : pick;
}

/** Pause before picking a die (ms), never before the dice have settled on the main screen. */
export function chooseDelay(skill: number, rnd: () => number = Math.random): number {
  return thinkMs(skill, 700, 1700, rnd);
}
