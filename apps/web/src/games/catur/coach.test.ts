import { describe, expect, it } from 'vitest';
import { parseFen, START_FEN } from './chess';
import { COSTLY_DROP, Coach, flatScore, hangingPiece, type JudgedMove, moveWords } from './coach';
import { type Analysis, MATE } from './engine';
import { STR } from './strings';

const a = (score: number, best = 'e2e4', mate: number | null = null): Analysis => ({
  best,
  score,
  mate,
  depth: 5,
});
const mv = (ply: number, over: Partial<JudgedMove> = {}): JudgedMove => ({
  ply,
  uci: 'a2a3',
  color: ply % 2 === 0 ? 'w' : 'b',
  by: [ply % 2 === 0 ? 1 : 2],
  human: true,
  mated: false,
  ...over,
});

describe('coach', () => {
  it('judges a move only once both analyses are known, in any order', () => {
    const c = new Coach();
    expect(c.onEval(0, a(30), 'w')).toEqual([]);
    expect(c.onMove(mv(0))).toEqual([]);
    // White dropped from +30 to -300: costly.
    const ev = c.onEval(1, a(300), 'b');
    expect(ev).toEqual([{ type: 'costly', color: 'w', by: [1], best: 'e2e4', drop: 330, ply: 0 }]);
    // Never twice.
    expect(c.onEval(1, a(300), 'b')).toEqual([]);

    const d = new Coach();
    d.onMove(mv(0));
    d.onEval(1, a(300), 'b');
    expect(d.onEval(0, a(30), 'w').map((e) => e.type)).toEqual(['costly']);
  });

  it('calls a missed mate in one, but not when the mate was played', () => {
    const c = new Coach();
    c.onEval(0, a(MATE - 1, 'd1h5', 1), 'w');
    c.onMove(mv(0, { uci: 'a2a3' }));
    const ev = c.onEval(1, a(-50), 'b');
    expect(ev[0]).toMatchObject({ type: 'missedMate', best: 'd1h5', color: 'w' });

    const d = new Coach();
    d.onEval(0, a(MATE - 1, 'd1h5', 1), 'w');
    expect(d.onMove(mv(0, { uci: 'd1h5', mated: true }))).toEqual([]);
  });

  it('counts strong moves in a row and announces 3 and 5', () => {
    const c = new Coach();
    const calls: number[] = [];
    for (let ply = 0; ply < 10; ply++) {
      const white = ply % 2 === 0;
      // White always plays the engine's move; black's moves keep the score level.
      c.onEval(ply, a(white ? 20 : -20, 'a2a3'), white ? 'w' : 'b');
      for (const e of c.onMove(mv(ply))) if (e.type === 'streak' && e.color === 'w') calls.push(e.count);
      for (const e of c.onEval(ply + 1, a(white ? -20 : 20), white ? 'b' : 'w')) {
        if (e.type === 'streak' && e.color === 'w') calls.push(e.count);
      }
    }
    expect(calls).toEqual([3, 5]);
  });

  it('a weak move resets the streak', () => {
    const c = new Coach();
    let got = 0;
    for (let ply = 0; ply < 12; ply += 2) {
      c.onEval(ply, a(0, 'a2a3'), 'w');
      const weak = ply === 4;
      c.onMove(mv(ply, { uci: weak ? 'h2h3' : 'a2a3' }));
      const ev = c.onEval(ply + 1, a(weak ? 100 : 0), 'b');
      got += ev.filter((e) => e.type === 'streak').length;
      c.onMove(mv(ply + 1, { human: false }));
    }
    // Two strong, one weak (100 cp: not costly), then three strong: one call at 3.
    expect(got).toBe(1);
  });

  it('never judges computer moves', () => {
    const c = new Coach();
    c.onEval(0, a(0), 'w');
    c.onMove(mv(0, { human: false }));
    expect(c.onEval(1, a(900), 'b')).toEqual([]);
  });

  it('calls a comeback from clearly behind to ahead', () => {
    const c = new Coach();
    // White is behind (-300) and plays well; black blunders; white is ahead after its next move.
    c.onEval(0, a(-300, 'a2a3'), 'w');
    c.onMove(mv(0));
    c.onEval(1, a(300, 'a7a6'), 'b');
    c.onMove(mv(1, { human: false }));
    c.onEval(2, a(250, 'a3a4'), 'w');
    c.onMove(mv(2, { uci: 'a3a4' }));
    const ev = c.onEval(3, a(-250), 'b');
    expect(ev.map((e) => e.type)).toContain('comeback');
    expect(c.scoreOf('w')).toBe(250);
  });

  it('does not call a costly move when already lost or still crushing', () => {
    const lost = new Coach();
    lost.onEval(0, a(-900), 'w');
    lost.onMove(mv(0));
    expect(lost.onEval(1, a(900 + COSTLY_DROP), 'b')).toEqual([]);
    const crushing = new Coach();
    crushing.onEval(0, a(1500), 'w');
    crushing.onMove(mv(0));
    expect(crushing.onEval(1, a(-1000), 'b')).toEqual([]);
  });

  it('flattens mate scores', () => {
    expect(flatScore(a(MATE - 3))).toBe(3000);
    expect(flatScore(a(-MATE + 3))).toBe(-3000);
    expect(flatScore(a(42))).toBe(42);
  });
});

describe('hints', () => {
  it('finds the most valuable piece the opponent can win now', () => {
    expect(hangingPiece(parseFen(START_FEN))).toBeNull();
    // White queen on d4 attacked by the knight on c6, defended by nothing.
    expect(hangingPiece(parseFen('r1bqkbnr/pppppppp/2n5/8/3Q4/8/PPP1PPPP/RNB1KBNR w KQkq - 0 3'))).toEqual({
      piece: 'q',
      square: 'd4',
    });
    // A defended knight attacked only by a rook is fine; attacked by a pawn it is not.
    expect(hangingPiece(parseFen('4k3/8/3r4/8/3N4/4P3/8/4K3 w - - 0 1'))).toBeNull();
    expect(hangingPiece(parseFen('4k3/8/8/2p5/3N4/4P3/8/4K3 w - - 0 1'))).toEqual({
      piece: 'n',
      square: 'd4',
    });
  });

  it('puts a move into words', () => {
    const start = parseFen(START_FEN);
    expect(STR.moveText(moveWords(start, 'g1f3')!)).toBe('Kuda g1 ke f3');
    const take = parseFen('4k3/8/8/3r4/8/8/8/3QK3 w - - 0 1');
    expect(STR.moveText(moveWords(take, 'd1d5')!)).toBe('Menteri d1 makan Benteng di d5');
    const castle = parseFen('4k3/8/8/8/8/8/8/4K2R w K - 0 1');
    expect(STR.moveText(moveWords(castle, 'e1g1')!)).toBe('Rokade pendek');
    const promo = parseFen('4k3/P7/8/8/8/8/8/4K3 w - - 0 1');
    expect(STR.moveText(moveWords(promo, 'a7a8q')!)).toBe('Pion a7 ke a8, jadi Menteri');
    expect(moveWords(start, 'e2e5')).toBeNull();
  });

  it('keeps coach lines short enough for the phone', () => {
    const long = STR.moveText({ piece: 'q', from: 'd1', to: 'd8', captured: 'r' });
    for (const line of [
      STR.hintMate(long),
      `${STR.hintThreat('q', 'd4')} ${STR.hintIdea(long)}`,
      STR.noteMissedMate(long),
      STR.noteCostly(long),
      STR.noteSoftCostly(long),
    ]) {
      expect(line.length).toBeLessThanOrEqual(90);
      expect(line).not.toContain('—');
    }
  });
});
