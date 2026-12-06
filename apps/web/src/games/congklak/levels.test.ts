import { describe, expect, it } from 'vitest';
import { LEVELS } from '../common/level';
import {
  applyStep,
  type CongklakEvent,
  CongklakMatch,
  farPick,
  holeHints,
  holeNumber,
  INTRO_MS,
  newBoard,
  type RosterEntry,
  rulesFor,
  type Side,
  STAGE_AT,
  sow,
  sowFast,
  stageOf,
  storeOf,
  TURN_MS,
  validHoles,
} from './logic';
import { PEEK_ID, turnView } from './views';

const total = (b: readonly number[]) => b.reduce((s, n) => s + n, 0);

function board(side0: number[], side1: number[], store0 = 0, store1 = 0): number[] {
  return [...side0, store0, ...side1, store1];
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A random-ish position reached by playing `n` legal moves. */
function midgame(n: number, seed: number): { b: number[]; side: Side } {
  const r = rng(seed);
  let b = newBoard();
  let side: Side = 0;
  for (let i = 0; i < n; i++) {
    const holes = validHoles(b, side);
    if (holes.length === 0) break;
    const t = sow(b, side, holes[Math.floor(r() * holes.length)]!);
    b = t.after;
    if (t.outcome !== 'store') side = side === 0 ? 1 : 0;
  }
  return { b, side };
}

const roster = (...ids: number[]): RosterEntry[] => ids.map((id) => ({ id, connected: true }));

describe('level rules', () => {
  it('Santai keeps the classic rules; Seru and Gila are clearly harder', () => {
    const s = rulesFor('santai');
    expect(s.turnMs).toEqual([TURN_MS, TURN_MS, TURN_MS]);
    expect(s.burn).toBeNull();
    expect(s.timeoutFar).toBe(false);
    expect(s.hintsAlways).toBe(true);
    const seru = rulesFor('seru');
    const gila = rulesFor('gila');
    expect(seru.hintsAlways).toBe(false);
    expect(seru.peeks).toBeGreaterThan(0);
    expect(gila.peeks).toBe(0);
    expect(gila.burn!.store).toBeGreaterThan(seru.burn!.store);
    for (const r of [seru, gila]) {
      expect(r.timeoutFar).toBe(true);
      expect(r.turnMs[0]).toBeGreaterThan(r.turnMs[1]);
      expect(r.turnMs[1]).toBeGreaterThan(r.turnMs[2]);
    }
    for (let i = 0; i < 3; i++) expect(gila.turnMs[i]!).toBeLessThan(seru.turnMs[i]!);
  });

  it('stage follows how full the stores are; the deciding round starts at the rise', () => {
    expect(stageOf(newBoard(), false)).toBe(0);
    expect(stageOf(newBoard(), true)).toBe(1);
    const at = (share: number) => {
      const inStores = Math.ceil(98 * share);
      const b = newBoard(0);
      b[7] = inStores;
      b[0] = 98 - inStores;
      return b;
    };
    expect(stageOf(at(STAGE_AT[0]), false)).toBe(1);
    expect(stageOf(at(STAGE_AT[1]), false)).toBe(2);
    expect(stageOf(at(STAGE_AT[1]), true)).toBe(2);
  });
});

describe('hangus', () => {
  // Hole 7 of side 0 has 3 seeds: store, hole 1 of side 1, then the empty hole 2 of side 1.
  const b = board([0, 0, 0, 0, 0, 0, 3], [0, 0, 0, 0, 0, 0, 5], 4, 0);

  it('Santai: the last seed just stays', () => {
    const t = sow(b, 0, 6);
    expect(t.outcome).toBe('empty-opp');
    expect(t.burned).toBe(0);
    expect(t.after[9]).toBe(1);
  });

  it('Seru: a counted move ending in an empty opponent hole gives that seed away', () => {
    const t = sow(b, 0, 6, rulesFor('seru').burn);
    expect(t.burned).toBe(1);
    expect(t.after[9]).toBe(0);
    expect(t.after[storeOf(1)]).toBe(1);
    expect(t.after[storeOf(0)]).toBe(5);
    expect(t.steps.at(-1)).toEqual({ t: 'burn', pos: 9, store: 0 });
  });

  it('Gila: one more seed leaves the own store, never more than it holds', () => {
    const t = sow(b, 0, 6, rulesFor('gila').burn);
    expect(t.burned).toBe(2);
    expect(t.after[storeOf(0)]).toBe(4);
    expect(t.after[storeOf(1)]).toBe(2);
    // Own store empty before the move, and the move passes it once: only that seed can go.
    const poor = board([0, 0, 0, 0, 0, 0, 3], [0, 0, 0, 0, 0, 0, 5], 0, 0);
    const p = sow(poor, 0, 6, rulesFor('gila').burn);
    expect(p.burned).toBe(2);
    expect(p.after[storeOf(0)]).toBe(0);
  });

  it('only counted moves burn, seeds are never lost, and the steps replay to the same board', () => {
    const r = rng(9);
    let burns = 0;
    for (const level of ['seru', 'gila'] as const) {
      const burn = rulesFor(level).burn;
      for (let k = 0; k < 300; k++) {
        const { b: start, side } = midgame(Math.floor(r() * 30), k + 1);
        for (const pit of validHoles(start, side)) {
          const t = sow(start, side, pit, burn);
          expect(total(t.after)).toBe(total(start));
          if (t.relays > 0) expect(t.burned).toBe(0);
          if (t.outcome === 'empty-opp' && t.relays === 0) expect(t.burned).toBeGreaterThan(0);
          if (t.burned > 0) burns++;
          const replay = start.slice();
          let hand = 0;
          for (const s of t.steps) hand = applyStep(replay, hand, s, side);
          expect(replay).toEqual(t.after);
        }
      }
    }
    expect(burns).toBeGreaterThan(0);
  });
});

describe('fast sowing for the brain', () => {
  it('matches sow on every rule set', () => {
    for (const burn of [null, { store: 0 }, { store: 1 }]) {
      for (let k = 0; k < 200; k++) {
        const { b, side } = midgame(k % 40, k + 100);
        for (const pit of validHoles(b, side)) {
          const t = sow(b, side, pit, burn);
          const fast = b.slice();
          const extra = sowFast(fast, side, pit, burn);
          expect(fast).toEqual(t.after);
          expect(extra).toBe(t.outcome === 'store');
        }
      }
    }
  });
});

describe('hints and timeouts', () => {
  it('hints tell where each hole ends, as sow does', () => {
    const { b, side } = midgame(12, 5);
    const burn = rulesFor('seru').burn;
    for (const h of holeHints(b, side, burn)) {
      const t = sow(b, side, h.pos, burn);
      expect(h.outcome).toBe(t.outcome);
      expect(h.burned).toBe(t.burned);
      expect(h.gain).toBe(t.after[storeOf(side)]! - b[storeOf(side)]!);
    }
  });

  it('the farthest hole is the first non-empty one of the side', () => {
    expect(farPick(board([0, 0, 2, 1, 0, 0, 4], [1, 1, 1, 1, 1, 1, 1]), 0)).toBe(2);
    expect(farPick(board([1, 1, 1, 1, 1, 1, 1], [0, 0, 0, 3, 0, 0, 1]), 1)).toBe(11);
  });

  it('the phone shows the hints, or a Terawang button while uses are left', () => {
    const holes = [
      { pos: 0, seeds: 3 },
      { pos: 6, seeds: 1 },
    ];
    const plain = turnView(holes, 1000, false, null, 2);
    expect(plain.kind).toBe('choice');
    if (plain.kind !== 'choice') return;
    expect(plain.options.map((o) => o.id)).toEqual(['1', '7', PEEK_ID]);
    const none = turnView(holes, 1000, false, null, 0);
    if (none.kind !== 'choice') return;
    expect(none.options.map((o) => o.id)).toEqual(['1', '7']);
    const hinted = turnView(
      [{ pos: 6, seeds: 1, outcome: 'store', gain: 1, burned: 0 }],
      1000,
      false,
      null,
      2,
    );
    if (hinted.kind !== 'choice') return;
    expect(hinted.options.map((o) => o.id)).toEqual(['7']);
    expect(hinted.options[0]!.label).toContain('jalan lagi');
  });
});

describe('match on each level', () => {
  function events(m: CongklakMatch): CongklakEvent[] {
    return m.drain();
  }

  it('Santai: hints always, 15 s turns, no tempo change', () => {
    const m = new CongklakMatch({ rounds: 1, roster: roster(1, 2), now: 0 });
    m.tick(INTRO_MS);
    expect(m.hintsShown).toBe(true);
    expect(m.turnLen).toBe(TURN_MS);
    expect(m.peek(1)).toBe(false);
    m.board = board([0, 0, 0, 0, 0, 0, 9], [1, 1, 1, 1, 1, 1, 1], 40, 41);
    m.pick(1, 7, INTRO_MS + 10);
    m.tick(INTRO_MS + 60_000);
    expect(events(m).some((e) => e.type === 'tempo')).toBe(false);
  });

  for (const level of LEVELS.filter((l) => l !== 'santai')) {
    it(`${level}: turns shrink as the stores fill and the timeout picks the farthest hole`, () => {
      const rules = rulesFor(level);
      const m = new CongklakMatch({ rounds: 1, roster: roster(1, 2), now: 0, rules });
      m.tick(INTRO_MS);
      expect(m.turnLen).toBe(rules.turnMs[0]);
      const turn = events(m).find((e) => e.type === 'turn');
      expect(turn && turn.type === 'turn' && turn.ms).toBe(rules.turnMs[0]);
      // Nobody picks: the farthest hole goes.
      const far = farPick(m.board, m.turnSide);
      m.tick(INTRO_MS + rules.turnMs[0]);
      expect(m.move?.trace.pit).toBe(far);
      expect(m.move?.auto).toBe(true);
      expect(m.stats.get(1)!.timeouts).toBe(1);
      // Stores past the climax mark: the next turn announces it and is shorter.
      const now = m.phaseEnd;
      m.board = board([1, 1, 1, 1, 1, 1, 1], [1, 1, 1, 1, 1, 1, 1], 42, 42);
      m.move!.trace.outcome = 'empty-own';
      m.tick(now);
      const ev = events(m);
      const tempo = ev.find((e) => e.type === 'tempo');
      expect(tempo && tempo.type === 'tempo' && tempo.stage).toBe(2);
      expect(m.turnLen).toBe(rules.turnMs[2]);
      expect(m.deadline).toBe(now + rules.turnMs[2]);
    });
  }

  it('Seru: Terawang is limited per side and per round, only for the player on turn', () => {
    const m = new CongklakMatch({ rounds: 2, roster: roster(1, 2), now: 0, rules: rulesFor('seru') });
    m.tick(INTRO_MS);
    expect(m.hintsShown).toBe(false);
    expect(m.peek(2)).toBe(false);
    expect(m.peek(1)).toBe(true);
    expect(m.hintsShown).toBe(true);
    expect(m.peek(1)).toBe(false);
    expect(m.peeksLeft).toEqual([1, 2]);
    // A new turn hides the hints again.
    const pos = validHoles(m.board, 0)[0]!;
    m.pick(1, holeNumber(pos), INTRO_MS + 1);
    m.tick(m.phaseEnd);
    expect(m.hintsShown).toBe(false);
  });

  it('Gila: no Terawang at all', () => {
    const m = new CongklakMatch({ rounds: 1, roster: roster(1, 2), now: 0, rules: rulesFor('gila') });
    m.tick(INTRO_MS);
    expect(m.peek(1)).toBe(false);
  });

  it('a whole Gila match keeps every seed and counts hangus', () => {
    const m = new CongklakMatch({ rounds: 2, roster: roster(1, 2), now: 0, rules: rulesFor('gila') });
    const r = rng(3);
    let now = 0;
    for (let i = 0; i < 4000 && m.phase !== 'ended'; i++) {
      now += 100;
      if (m.phase === 'turn' && m.current !== null) {
        const holes = validHoles(m.board, m.turnSide);
        m.pick(m.current, holeNumber(holes[Math.floor(r() * holes.length)]!), now);
      }
      m.tick(now);
      if (m.phase === 'turn' || m.phase === 'sowing') expect(total(m.board)).toBe(98);
    }
    expect(m.phase).toBe('ended');
    const burns = (m.stats.get(1)?.burns ?? 0) + (m.stats.get(2)?.burns ?? 0);
    expect(burns).toBeGreaterThan(0);
  });
});
