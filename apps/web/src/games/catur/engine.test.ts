import { describe, expect, it } from 'vitest';
import {
  findMove,
  legalMoves,
  makeMove,
  parseFen,
  positionKey,
  START_FEN,
  statusOf,
  toFen,
  uci,
} from './chess';
import {
  ANALYSIS_PLAN,
  analyse,
  capPlan,
  chooseMove,
  Engine,
  evaluate,
  isEngineReply,
  MATE,
  planFor,
  runTask,
  type SearchPlan,
} from './engine';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/** A fake clock that advances 1 ms per call, so time budgets are deterministic. */
function fakeClock(): () => number {
  let t = 0;
  return () => t++;
}

function play(fen: string, moves: string[]) {
  let pos = parseFen(fen);
  for (const m of moves) {
    const mv = findMove(legalMoves(pos), m);
    if (!mv) throw new Error(`illegal ${m}`);
    pos = makeMove(pos, mv);
  }
  return pos;
}

describe('catur engine: board', () => {
  it('generates exactly the legal moves (perft matches the rules module)', () => {
    const e = new Engine();
    const cases: [string, number, number][] = [
      [START_FEN, 3, 8902],
      ['r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1', 3, 97862],
      ['8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1', 4, 43238],
      ['r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1', 3, 9467],
      ['rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8', 3, 62379],
    ];
    for (const [fen, depth, nodes] of cases) {
      e.load(parseFen(fen));
      expect(e.perft(depth)).toBe(nodes);
    }
  });

  it('keeps its incremental key equal to a fresh one through random games', () => {
    const e = new Engine();
    const r = rng(7);
    for (let g = 0; g < 4; g++) {
      let pos = parseFen(START_FEN);
      for (let ply = 0; ply < 80; ply++) {
        const moves = legalMoves(pos);
        if (statusOf(pos, moves) !== 'play') break;
        const m = moves[Math.floor(r() * moves.length)]!;
        e.load(pos);
        const code = e.legal().find((c) => e.uci(c) === uci(m));
        expect(code).toBeDefined();
        e.make(code!);
        expect(e.key).toEqual(e.freshKey());
        const after = makeMove(pos, m);
        expect(e.key).toEqual(new Engine().keyOf(after));
        e.unmake(code!);
        expect(e.key).toEqual(new Engine().keyOf(pos));
        pos = after;
      }
    }
  });
});

describe('catur engine: evaluation', () => {
  it('scores the start position level and material from the mover side', () => {
    expect(evaluate(parseFen(START_FEN))).toBe(0);
    const pos = parseFen('rnb1kbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1');
    expect(evaluate(pos)).toBeLessThan(-800);
  });

  it('is colour-symmetric', () => {
    const fens = [
      [
        'r1bqkb1r/pppp1ppp/2n2n2/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq - 4 4',
        'rnbqk2r/pppp1ppp/5n2/2b1p3/4P3/2N2N2/PPPP1PPP/R1BQKB1R b KQkq - 4 4',
      ],
      ['8/5k2/8/3P4/8/8/5K2/8 w - - 0 1', '8/5k2/8/8/3p4/8/5K2/8 b - - 0 1'],
    ];
    for (const [a, b] of fens) expect(evaluate(parseFen(a!))).toBe(evaluate(parseFen(b!)));
  });

  it('values a passed pawn and the pawn shield', () => {
    // Same material: white's pawn is passed in the first position only.
    const passed = evaluate(parseFen('4k3/8/8/3P4/8/8/8/4K3 w - - 0 1'));
    const blocked = evaluate(parseFen('4k3/3p4/8/3P4/8/8/8/4K3 w - - 0 1'));
    expect(passed).toBeGreaterThan(blocked + 50);
    const sheltered = evaluate(parseFen('r1bq1rk1/pppp1ppp/2n2n2/4p3/4P3/2N2N2/PPPP1PPP/R1BQ1RK1 w - - 0 1'));
    const bare = evaluate(parseFen('r1bq1rk1/pppp1ppp/2n2n2/4p3/4P3/2N2N2/PPPP2PP/R1BQ1RK1 w - - 0 1'));
    expect(sheltered).toBeGreaterThan(bare);
  });
});

describe('catur engine: plans', () => {
  it('maps level and skill onto search strength', () => {
    expect(planFor('santai', 0.05).depth).toBe(1);
    expect(planFor('santai', 0.5).depth).toBe(2);
    expect(planFor('santai', 0.95).depth).toBe(3);
    expect(planFor('santai', 0.95).margin).toBeLessThan(planFor('santai', 0.05).margin);
    expect(planFor('seru', 0.05).depth).toBeGreaterThan(planFor('santai', 0.95).depth - 1);
    expect(planFor('seru', 0.9).depth).toBe(5);
    const gila = planFor('gila', 0.5);
    expect(gila.slips).toBeNull();
    expect(gila.margin).toBe(0);
    expect(gila.maxMs).toBeGreaterThan(planFor('seru', 0.95).maxMs);
    expect(planFor('gila', 0.95).maxMs).toBeGreaterThan(planFor('gila', 0.05).maxMs);
  });

  it('caps the think time by the clock left', () => {
    const p = planFor('gila', 0.9);
    expect(capPlan(p, Number.POSITIVE_INFINITY)).toBe(p);
    expect(capPlan(p, 10_000).maxMs).toBe(400);
    expect(capPlan(p, 1_000).maxMs).toBe(150);
  });
});

describe('catur engine: search', () => {
  const mates = [
    { fen: '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', mate: 'a1a8' },
    { fen: 'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5Q2/PPPP1PPP/RNB1K1NR w KQkq - 4 4', mate: 'f3f7' },
    { fen: 'rnbqkbnr/pppp1ppp/8/4p3/6P1/5P2/PPPPP2P/RNBQKBNR b KQkq g3 0 2', mate: 'd8h4' },
  ];

  it('finds mate in one at every level and skill', () => {
    for (const c of mates) {
      for (const level of ['santai', 'seru', 'gila'] as const) {
        for (const skill of [0.05, 0.5, 0.95]) {
          const res = chooseMove(parseFen(c.fen), {
            plan: planFor(level, skill),
            rnd: rng(3),
            now: fakeClock(),
          });
          expect(res.move).toBe(c.mate);
          expect(res.score).toBeGreaterThan(MATE - 100);
        }
      }
    }
  });

  it('Gila finds a quiet mate in two (rook ladder)', () => {
    // 1. Ra7 (no check) Kg8 2. Rb8#. No mate in one exists.
    const fen = '7k/8/8/8/8/8/R7/1R4K1 w - - 0 1';
    const start = parseFen(fen);
    expect(legalMoves(start).some((m) => statusOf(makeMove(start, m)) === 'checkmate')).toBe(false);
    const res = chooseMove(parseFen(fen), { plan: { ...planFor('gila', 0.5), maxMs: 5_000 }, rnd: rng(1) });
    expect(res.score).toBeGreaterThan(MATE - 10);
    const after = makeMove(parseFen(fen), findMove(legalMoves(parseFen(fen)), res.move)!);
    // Every defence still allows mate next move.
    for (const reply of legalMoves(after)) {
      const p2 = makeMove(after, reply);
      const finish = legalMoves(p2).some((m) => statusOf(makeMove(p2, m)) === 'checkmate');
      expect(finish).toBe(true);
    }
  });

  it('wins material with a knight fork on Seru and Gila', () => {
    // Nc7+ forks king and rook.
    const fen = 'r3k3/pp6/8/1N6/8/8/PP6/4K3 w - - 0 1';
    for (const level of ['seru', 'gila'] as const) {
      const res = chooseMove(parseFen(fen), { plan: planFor(level, 0.6), rnd: rng(2) });
      expect(res.move).toBe('b5c7');
    }
  });

  it('does not grab a poisoned pawn on Gila', () => {
    // Qxd5 wins a pawn but loses the queen to cxd5.
    const fen = 'rnbqkbnr/pp3ppp/2p5/3p4/8/8/PPPQPPPP/RNB1KBNR w KQkq - 0 4';
    const res = chooseMove(parseFen(fen), { plan: planFor('gila', 0.3), rnd: rng(5) });
    expect(res.move).not.toBe('d2d5');
  });

  it('always returns a legal move through whole self-play games', () => {
    const engine = new Engine();
    for (let g = 0; g < 2; g++) {
      const r = rng(g + 11);
      let pos = parseFen(START_FEN);
      const seen: string[] = [];
      for (let ply = 0; ply < 40; ply++) {
        const moves = legalMoves(pos);
        if (statusOf(pos, moves) !== 'play') break;
        seen.push(positionKey(pos));
        const level = (['santai', 'seru', 'gila'] as const)[(ply + g) % 3]!;
        const plan: SearchPlan = { ...planFor(level, r()), maxMs: 30 };
        const res = chooseMove(pos, { plan, rnd: r, seen }, engine);
        const mv = findMove(moves, res.move);
        expect(mv).not.toBeNull();
        pos = makeMove(pos, mv!);
      }
    }
  });

  it('stops at the node budget and still answers', () => {
    const plan = { ...planFor('gila', 0.95), maxNodes: 50 };
    const res = chooseMove(parseFen(START_FEN), { plan, rnd: rng(1) });
    expect(res.depth).toBe(1);
    expect(legalMoves(parseFen(START_FEN)).map(uci)).toContain(res.move);
  });

  it('stays within its time budget', () => {
    const fen = 'r1bq1rk1/pp2bppp/2n1pn2/3p4/2PP4/2N1PN2/PP1B1PPP/R2QKB1R w KQ - 0 8';
    const plan = { ...planFor('gila', 0.95), maxMs: 200 };
    const t0 = performance.now();
    const res = chooseMove(parseFen(fen), { plan, rnd: rng(2) });
    // Budget plus the always-finished first ply; generous for slow CI machines.
    expect(performance.now() - t0).toBeLessThan(900);
    expect(res.depth).toBeGreaterThanOrEqual(2);
  });

  it('treats returning to a position already seen as a draw', () => {
    // White is a queen up: repeating would throw the win away.
    const fen = '4k3/8/8/8/8/8/8/Q3K3 w - - 0 1';
    const seenAfter = toFen(play(fen, ['a1a8']));
    const res = chooseMove(parseFen(fen), { plan: planFor('gila', 0.5), rnd: rng(4), seen: [seenAfter] });
    expect(res.move).not.toBe('a1a8');
  });
});

describe('catur engine: analysis and worker protocol', () => {
  it('reports the best move and the mate distance', () => {
    const a = analyse(parseFen('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1'), { plan: ANALYSIS_PLAN });
    expect(a.best).toBe('a1a8');
    expect(a.mate).toBe(1);
    const lost = analyse(parseFen('6k1/5ppp/8/8/8/8/5PPP/R5K1 b - - 0 1'), { plan: ANALYSIS_PLAN });
    expect(lost.mate).toBeNull();
  });

  it('runs requests and never throws', () => {
    const engine = new Engine();
    const ok = runTask(
      {
        id: 4,
        task: 'move',
        fen: START_FEN,
        seen: [],
        plan: { ...ANALYSIS_PLAN, maxMs: 30 },
        seed: 9,
        fresh: true,
      },
      engine,
    );
    expect(isEngineReply(ok)).toBe(true);
    expect(ok.id).toBe(4);
    if (!('result' in ok) || ok.task !== 'move') throw new Error('expected a move');
    expect(legalMoves(parseFen(START_FEN)).map(uci)).toContain(ok.result.move);
    const bad = runTask(
      { id: 5, task: 'analyse', fen: 'nonsense', seen: [], plan: ANALYSIS_PLAN, seed: 1 },
      engine,
    );
    expect('error' in bad).toBe(true);
    const mated = runTask(
      {
        id: 6,
        task: 'analyse',
        fen: 'R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 0 1',
        seen: [],
        plan: ANALYSIS_PLAN,
        seed: 1,
      },
      engine,
    );
    expect('error' in mated).toBe(true);
    expect(isEngineReply({ id: 1 })).toBe(false);
  });
});
