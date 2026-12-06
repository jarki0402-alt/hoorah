import { describe, expect, it } from 'vitest';
import type { Level } from '../common/level';
import {
  CARDS,
  circuitsFor,
  clueMsFor,
  clueProblem,
  impostorCount,
  KOSONG_MIN,
  MAX_VOTES,
  PenyusupMatch,
  POINTS,
  penyusupConfig,
  TIMING,
} from './logic';

const players = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i + 1, connected: true }));

function setup(
  n: number,
  opts: { mode?: 'lisan' | 'ketik'; kosong?: boolean; rounds?: number; seed?: number; level?: Level } = {},
) {
  let now = 1_000;
  const m = new PenyusupMatch({
    rounds: opts.rounds ?? 3,
    seed: opts.seed ?? 7,
    now,
    players: players(n),
    level: opts.level ?? 'santai',
  });
  const step = (ms: number) => {
    now += ms;
    return m.tick(now);
  };
  const at = () => now;
  m.pick('id');
  m.next(now);
  m.pick(opts.mode ?? 'lisan');
  m.next(now);
  if (opts.kosong) expect(m.pick('on')).toBe(true);
  m.next(now);
  return { m, step, at };
}

/** Run time forward in small steps (the clock caps one step at a second). */
function run(step: (ms: number) => unknown, ms: number) {
  for (let left = ms; left > 0; left -= 250) step(Math.min(250, left));
}

function toVote(m: PenyusupMatch, step: (ms: number) => unknown, at: () => number) {
  for (const s of m.table) m.ready(s.id, at());
  run(step, TIMING.dealMinMs + 300);
  expect(m.phase).toBe('clue');
  let guard = 0;
  while (m.phase === 'clue' && guard++ < 100) {
    run(step, TIMING.clueMinMs + 50);
    const id = m.speaker;
    if (id !== null) m.done(id, at());
  }
  expect(m.phase).toBe('vote');
}

function voteAll(m: PenyusupMatch, target: (voter: number) => number, at: () => number) {
  for (const s of m.voters) {
    m.vote(s.id, target(s.id), at());
    m.lock(s.id, at());
  }
}

describe('Penyusup rules', () => {
  it('scales impostors and circuits with the table', () => {
    expect(impostorCount(3)).toBe(1);
    expect(impostorCount(7)).toBe(1);
    expect(impostorCount(8)).toBe(2);
    expect(impostorCount(16)).toBe(3);
    expect(circuitsFor(4, true)).toBe(2);
    expect(circuitsFor(6, true)).toBe(1);
    expect(circuitsFor(4, false)).toBe(1);
  });

  it('refuses typed clues that give the own word away', () => {
    expect(clueProblem('kopi', 'Kopi')).toBe('own');
    expect(clueProblem('KOPIHITAM', 'Kopi')).toBe('own');
    expect(clueProblem('ayam', 'Mi Ayam')).toBe('own');
    expect(clueProblem('pahit', 'Kopi')).toBeNull();
    expect(clueProblem('a', 'Kopi')).toBe('empty');
    expect(clueProblem('apa saja', '')).toBeNull();
  });

  it('does not start under three players and keeps Si Kosong off for small tables', () => {
    const m = new PenyusupMatch({ rounds: 3, seed: 1, now: 0, players: players(2) });
    expect(m.start(0)).toEqual([]);
    expect(m.phase).toBe('setup');
    const four = new PenyusupMatch({ rounds: 3, seed: 1, now: 0, players: players(KOSONG_MIN - 1) });
    four.next(0);
    four.next(0);
    expect(four.pick('on')).toBe(false);
  });

  it('deals one word to the majority, another to the impostor, none to Si Kosong', () => {
    const { m } = setup(6, { kosong: true });
    expect(m.phase).toBe('deal');
    const roles = m.table.map((s) => s.role);
    expect(roles.filter((r) => r === 'penyusup')).toHaveLength(1);
    expect(roles.filter((r) => r === 'kosong')).toHaveLength(1);
    const warga = m.table.filter((s) => s.role === 'warga');
    expect(new Set(warga.map((s) => s.word)).size).toBe(1);
    const imp = m.table.find((s) => s.role === 'penyusup')!;
    expect(imp.word).not.toBe(warga[0]!.word);
    expect(m.table.find((s) => s.role === 'kosong')!.word).toBe('');
    // The first ronde draws an easy pair.
    expect(m.pair?.easy).toBe(true);
  });

  it('never lets Si Kosong open the first circuit', () => {
    for (let seed = 1; seed < 30; seed++) {
      const { m, step, at } = setup(5, { kosong: true, seed });
      for (const s of m.table) m.ready(s.id, at());
      run(step, TIMING.dealMinMs + 300);
      expect(m.seat(m.order[0]!)?.role).not.toBe('kosong');
    }
  });

  it('catching the impostor wins the ronde for the warga', () => {
    const { m, step, at } = setup(4);
    toVote(m, step, at);
    const imp = m.table.find((s) => s.role === 'penyusup')!;
    const anyWarga = m.table.find((s) => s.role === 'warga')!;
    voteAll(m, (v) => (v === imp.id ? anyWarga.id : imp.id), at);
    step(10);
    expect(m.phase).toBe('tally');
    expect(m.tally?.out).toBe(imp.id);
    run(step, TIMING.tallyMs + 100);
    expect(m.phase).toBe('reveal');
    run(step, TIMING.revealMs + 100);
    expect(m.phase).toBe('roundEnd');
    expect(m.outcome?.side).toBe('warga');
    expect(m.outcome?.reason).toBe('caught');
    // Each warga: correct vote + win + alive bonus.
    expect(anyWarga.score).toBe(POINTS.correctVote + POINTS.wargaWin + POINTS.wargaAlive);
    expect(imp.score).toBe(0);
  });

  it('the impostor wins when they outnumber the warga', () => {
    const { m, step, at } = setup(3);
    toVote(m, step, at);
    const imp = m.table.find((s) => s.role === 'penyusup')!;
    const victim = m.table.find((s) => s.role === 'warga')!;
    voteAll(m, (v) => (v === victim.id ? imp.id : victim.id), at);
    step(10);
    run(step, TIMING.tallyMs + TIMING.revealMs + 200);
    expect(m.phase).toBe('roundEnd');
    expect(m.outcome?.side).toBe('beda');
    expect(imp.score).toBe(POINTS.bedaWin + POINTS.bedaAlive);
  });

  it('a tie sends nobody home, and the impostor slips away after the last vote', () => {
    const { m, step, at } = setup(4);
    const ids = m.table.map((s) => s.id);
    for (let v = 0; v < MAX_VOTES; v++) {
      toVote(m, step, at);
      // Two pairs vote for each other: a tie.
      const alive = m.alive.map((s) => s.id);
      voteAll(m, (voter) => alive[(alive.indexOf(voter) + 1) % alive.length]!, at);
      step(10);
      expect(m.tally?.tie).toBe(true);
      run(step, TIMING.tallyMs + 100);
    }
    expect(m.phase).toBe('roundEnd');
    expect(m.outcome?.reason).toBe('escaped');
    expect(m.alive.map((s) => s.id).sort()).toEqual(ids.sort());
  });

  it('a caught Si Kosong steals the ronde with the right word', () => {
    const { m, step, at } = setup(5, { kosong: true, seed: 3 });
    toVote(m, step, at);
    const kos = m.table.find((s) => s.role === 'kosong')!;
    const other = m.table.find((s) => s.role === 'warga')!;
    voteAll(m, (v) => (v === kos.id ? other.id : kos.id), at);
    step(10);
    run(step, TIMING.tallyMs + TIMING.revealMs + 200);
    expect(m.phase).toBe('guess');
    m.guess(kos.id, m.wargaWord.toLowerCase().replace(/ /g, ''), at());
    expect(m.guessed?.correct).toBe(true);
    run(step, TIMING.guessShowMs + 100);
    expect(m.phase).toBe('roundEnd');
    expect(m.outcome?.side).toBe('kosong');
    expect(kos.score).toBe(POINTS.kosongSteal);
  });

  it('a wrong guess lets the ronde play on', () => {
    const { m, step, at } = setup(6, { kosong: true, seed: 5 });
    toVote(m, step, at);
    const kos = m.table.find((s) => s.role === 'kosong')!;
    const other = m.table.find((s) => s.role === 'warga')!;
    voteAll(m, (v) => (v === kos.id ? other.id : kos.id), at);
    step(10);
    run(step, TIMING.tallyMs + TIMING.revealMs + 200);
    m.guess(kos.id, 'salah', at());
    run(step, TIMING.guessShowMs + 100);
    expect(m.phase).toBe('clue');
    expect(kos.alive).toBe(false);
  });

  it('Ketik mode records clues, refuses the own word and moves on', () => {
    const { m, step, at } = setup(4, { mode: 'ketik' });
    for (const s of m.table) m.ready(s.id, at());
    run(step, TIMING.dealMinMs + 300);
    const id = m.speaker!;
    const seat = m.seat(id)!;
    expect(m.clue(id, seat.word, at()).problem).toBe('own');
    expect(m.clue(id, 'zzzz', at()).problem).toBeNull();
    expect(m.lastClue?.text).toBe('ZZZZ');
    run(step, TIMING.clueShowMs + 100);
    expect(m.speaker).not.toBe(id);
    // A silent turn leaves an empty card.
    const quiet = m.speaker!;
    run(step, TIMING.clueMs + 100);
    expect(m.clueWall.find((c) => c.id === quiet)?.text).toBe('');
  });

  it('pausing stops the clock', () => {
    const { m, step, at } = setup(3);
    m.setHeld(true, at());
    run(step, TIMING.dealMs * 2);
    expect(m.phase).toBe('deal');
    m.setHeld(false, at());
    run(step, TIMING.dealMs + 200);
    expect(m.phase).toBe('clue');
  });

  it('skips a speaker who left and doubles points in the final ronde', () => {
    const { m, step, at } = setup(4, { rounds: 1 });
    expect(m.isFinal).toBe(true);
    expect(m.multiplier).toBe(2);
    for (const s of m.table) m.ready(s.id, at());
    run(step, TIMING.dealMinMs + 300);
    const gone = m.speaker!;
    m.syncPlayers(
      players(4).map((p) => ({ ...p, connected: p.id !== gone })),
      at(),
    );
    step(10);
    expect(m.speaker).not.toBe(gone);
  });

  it('plays every ronde to the end', () => {
    const { m, step, at } = setup(4, { rounds: 2 });
    for (let r = 0; r < 2; r++) {
      toVote(m, step, at);
      const imp = m.table.find((s) => s.role === 'penyusup')!;
      const w = m.table.find((s) => s.role === 'warga')!;
      voteAll(m, (v) => (v === imp.id ? w.id : imp.id), at);
      step(10);
      run(step, TIMING.tallyMs + TIMING.revealMs + TIMING.roundEndMs + 400);
    }
    expect(m.phase).toBe('final');
    run(step, TIMING.finalMs + 100);
    expect(m.phase).toBe('ended');
    expect(m.played).toHaveLength(2);
    expect(new Set(m.played).size).toBe(2);
  });
});

describe('Penyusup levels (PRD 6.6)', () => {
  const roles = (m: PenyusupMatch) => {
    const imp = m.table.find((s) => s.role === 'penyusup')!;
    const [w1, w2, w3] = m.table.filter((s) => s.role === 'warga');
    return { imp, w1: w1!, w2: w2!, w3: w3! };
  };

  it('keeps Santai as the original game and makes Seru and Gila tighter', () => {
    const santai = penyusupConfig('santai');
    expect(santai.clueMs).toBe(TIMING.clueMs);
    expect(santai.voteMs).toBe(TIMING.voteMs);
    expect([santai.maxVotes, santai.finalMaxVotes]).toEqual([MAX_VOTES, MAX_VOTES]);
    expect(santai.cards).toBe(false);
    expect(santai.rumourTruth).toBe(0);
    expect(santai.wrongVote).toBe(0);
    const levels: Level[] = ['santai', 'seru', 'gila'];
    const v = levels.map((l) => penyusupConfig(l).voteMs);
    expect(v[0]!).toBeGreaterThan(v[1]!);
    expect(v[1]!).toBeGreaterThan(v[2]!);
    expect(penyusupConfig('gila').wrongVote).toBeGreaterThan(penyusupConfig('seru').wrongVote);
    // The clue clock shrinks every ronde on Seru and Gila (warm-up, rise, climax).
    expect([0, 1, 2, 3, 4].map((r) => clueMsFor('santai', r))).toEqual(Array(5).fill(20_000));
    expect([0, 1, 2, 3, 4].map((r) => clueMsFor('seru', r))).toEqual([
      18_000, 16_000, 14_000, 12_000, 12_000,
    ]);
    expect([0, 1, 2, 3].map((r) => clueMsFor('gila', r))).toEqual([15_000, 13_000, 11_000, 9_000]);
  });

  it('deals one secret card per player on Seru, none on Santai', () => {
    const seru = setup(4, { level: 'seru' });
    expect(seru.m.table.every((s) => s.card !== null && CARDS.includes(s.card))).toBe(true);
    const santai = setup(4, { level: 'santai' });
    expect(santai.m.table.every((s) => s.card === null)).toBe(true);
  });

  it('Suara Ganda counts twice and voting out a fellow warga costs points', () => {
    const { m, step, at } = setup(4, { level: 'seru', rounds: 3 });
    toVote(m, step, at);
    const { imp, w1, w2, w3 } = roles(m);
    w1.card = 'ganda';
    w1.score = 5;
    m.vote(w1.id, w2.id, at());
    expect(m.useCard(w1.id, at())).toEqual([{ type: 'card', id: w1.id, card: 'ganda' }]);
    // Once per game.
    expect(m.useCard(w1.id, at())).toEqual([]);
    m.lock(w1.id, at());
    m.vote(imp.id, w2.id, at());
    m.lock(imp.id, at());
    m.vote(w2.id, imp.id, at());
    m.lock(w2.id, at());
    m.vote(w3.id, imp.id, at());
    m.lock(w3.id, at());
    step(10);
    expect(m.phase).toBe('tally');
    expect(m.tally?.doubled).toEqual([w1.id]);
    expect(m.tally?.counts.find((c) => c.id === w2.id)?.votes).toBe(3);
    expect(m.tally?.out).toBe(w2.id);
    expect(w1.score).toBe(4);
    expect(w1.cost).toBe(1);
    expect(w1.stats.wrongVotes).toBe(1);
    // The impostor's vote on a warga is not a mistake for them.
    expect(imp.cost).toBe(0);
  });

  it('Santai never charges a wrong vote', () => {
    const { m, step, at } = setup(4, { level: 'santai' });
    toVote(m, step, at);
    const { imp, w1, w2, w3 } = roles(m);
    w1.score = 5;
    voteAll(m, (v) => (v === w2.id ? imp.id : v === w3.id ? imp.id : w2.id), at);
    step(10);
    expect(m.tally?.out === w2.id || m.tally?.tie).toBe(true);
    expect(w1.score).toBe(5);
    expect(m.useCard(w1.id, at())).toEqual([]);
  });

  it('Tameng cancels one vote and an impostor one vote short is a near miss', () => {
    const { m, step, at } = setup(4, { level: 'seru', rounds: 1 });
    expect(m.isFinal).toBe(true);
    expect(m.maxVotes).toBe(2);
    toVote(m, step, at);
    const { imp, w1, w2, w3 } = roles(m);
    imp.card = 'tameng';
    m.vote(imp.id, w1.id, at());
    expect(m.useCard(imp.id, at())).toHaveLength(1);
    m.lock(imp.id, at());
    m.vote(w1.id, imp.id, at());
    m.lock(w1.id, at());
    m.vote(w2.id, imp.id, at());
    m.lock(w2.id, at());
    m.vote(w3.id, w1.id, at());
    m.lock(w3.id, at());
    step(10);
    expect(m.tally?.shielded).toEqual([imp.id]);
    expect(m.tally?.counts.find((c) => c.id === imp.id)?.votes).toBe(1);
    expect(m.tally?.out).toBe(w1.id);
    run(step, TIMING.tallyMs + TIMING.revealMs + 400);
    // Second and last vote of the final ronde: a tie lets the impostor slip away.
    for (let guard = 0; m.phase === 'clue' && guard < 100; guard++) {
      run(step, TIMING.clueMinMs + 50);
      const id = m.speaker;
      if (id !== null) m.done(id, at());
    }
    expect(m.phase).toBe('vote');
    m.vote(imp.id, w2.id, at());
    m.lock(imp.id, at());
    m.vote(w2.id, w3.id, at());
    m.lock(w2.id, at());
    m.vote(w3.id, imp.id, at());
    m.lock(w3.id, at());
    step(10);
    expect(m.tally?.tie).toBe(true);
    run(step, TIMING.tallyMs + 300);
    expect(m.phase).toBe('roundEnd');
    expect(m.outcome?.side).toBe('beda');
    expect(m.outcome?.near).toBe(true);
  });

  it('Intip tells the player privately whether a pick shares their word', () => {
    const { m, step, at } = setup(4, { level: 'gila' });
    toVote(m, step, at);
    const { imp, w1, w2 } = roles(m);
    w1.card = 'intip';
    w2.card = 'intip';
    // Intip needs a pick first.
    expect(m.useCard(w1.id, at())).toEqual([]);
    m.vote(w1.id, imp.id, at());
    m.useCard(w1.id, at());
    expect(w1.peek).toEqual({ target: imp.id, same: false });
    m.vote(w2.id, w1.id, at());
    m.useCard(w2.id, at());
    expect(w2.peek).toEqual({ target: w1.id, same: true });
    // The card does not lock the vote: it can still change.
    expect(w1.locked).toBe(false);
  });

  it('spreads a rumour from the second ronde and tells the truth at the end', () => {
    const { m, step, at } = setup(4, { level: 'seru', rounds: 3 });
    toVote(m, step, at);
    expect(m.rumour).toBeNull();
    let { imp } = roles(m);
    voteAll(m, (v) => (v === imp.id ? roles(m).w1.id : imp.id), at);
    step(10);
    run(step, TIMING.tallyMs + TIMING.revealMs + 400);
    expect(m.phase).toBe('roundEnd');
    expect(m.table.filter((s) => s.role === 'warga').every((s) => s.streak === 1)).toBe(true);
    expect(imp.streak).toBe(0);
    run(step, TIMING.roundEndMs + 100);
    toVote(m, step, at);
    expect(m.rumour).not.toBeNull();
    expect(m.rumour?.truth).toBeNull();
    const named = m.seat(m.rumour!.id)!;
    imp = roles(m).imp;
    voteAll(m, (v) => (v === imp.id ? roles(m).w1.id : imp.id), at);
    step(10);
    run(step, TIMING.tallyMs + TIMING.revealMs + 400);
    expect(m.phase).toBe('roundEnd');
    expect(m.rumour?.truth).toBe(named.role !== 'warga');
    const twice = m.table.filter((s) => s.streak === 2);
    for (const s of twice) expect(s.stats.bestStreak).toBe(2);
  });
});
