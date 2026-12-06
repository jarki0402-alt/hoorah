import { lookOfFruit } from '@hoorah/protocol';
import { describe, expect, it } from 'vitest';
import { biomeOf, Cell, COLS, LEVELS } from './levels';
import {
  CLEAR_S,
  HINT_IDLE_S,
  INTRO_S,
  isOpen,
  NEAR_S,
  NEXT_S,
  needsPass,
  PAR_WARN_S,
  type Person,
  parOf,
  resumeLevel,
  SKIP_AFTER_S,
  scoreStage,
  secondLook,
  votesNeeded,
  WarnaMatch,
  warnaConfig,
  worldNeedsPass,
  worldStars,
  zoneOf,
} from './logic';
import { buildResult, pickAwards } from './results';
import { hiddenGems, TUNE } from './world';

const P = (id: number, connected = true): Person => ({
  id,
  name: `P${id}`,
  fruit: 'jeruk',
  look: lookOfFruit('jeruk'),
  color: '#2F8CFF',
  connected,
});

function play(m: WarnaMatch, seconds: number): void {
  for (let t = 0; t < seconds; t += 1 / 60) m.update(1 / 60);
}

/** Picks the world's resume stage and starts. */
function begin(m: WarnaMatch): void {
  m.toLevels();
  m.start();
}

/** Puts every character on a door of its colour. */
function toDoors(m: WarnaMatch): void {
  const w = m.sim!;
  for (const c of w.chars) {
    const door = w.level.exits.find((e) => e.slot % w.colors === c.slot)!;
    c.x = door.x + (1 - TUNE.charW) / 2;
    c.y = door.y + 1 - TUNE.charH;
    c.cpX = c.x;
    c.cpY = c.y;
  }
}

describe('session', () => {
  it('runs world picker, level picker, intro and play for the chosen stages', () => {
    const m = new WarnaMatch();
    m.setPeople([P(1), P(2)]);
    expect(m.pickWorld('gurun')).toBe(false);
    expect(m.pickWorld('gua')).toBe(true);
    expect(m.pickLevel('gua-1')).toBe(false);
    expect(m.toLevels()).toBe(true);
    expect(LEVELS[m.pick]?.id).toBe('gua-1');
    expect(m.pickLevel('gua-2')).toBe(false);
    expect(m.toWorlds()).toBe(true);
    expect(m.pickWorld('hutan')).toBe(true);
    m.toLevels();
    expect(m.pickLevel('hutan-1')).toBe(true);
    m.start();
    expect(m.order).toEqual([0]);
    expect(m.phase).toBe('intro');
    expect(m.sim?.chars).toHaveLength(2);
    play(m, INTRO_S + 0.1);
    expect(m.phase).toBe('play');
  });

  it('gives a lone player two characters and swaps between them', () => {
    const m = new WarnaMatch();
    m.setPeople([P(7)]);
    begin(m);
    play(m, INTRO_S + 0.1);
    expect(m.solo).toBe(true);
    expect(m.sim?.chars.map((c) => c.slot)).toEqual([0, 1]);
    expect(m.charOf(7)).toBe(0);
    m.setStick(7, 1, false);
    expect(m.sim!.chars[0]!.inX).toBe(1);
    m.swap(7);
    expect(m.charOf(7)).toBe(1);
    expect(m.sim!.chars[0]!.inX).toBe(0);
    expect(m.sim!.chars[1]!.inX).toBe(1);
  });

  it('restarts after enough votes (solo: a double tap)', () => {
    expect(votesNeeded(1)).toBe(1);
    expect(votesNeeded(2)).toBe(2);
    expect(votesNeeded(5)).toBe(3);
    const m = new WarnaMatch();
    m.setPeople([P(1), P(2), P(3)]);
    begin(m);
    play(m, INTRO_S + 0.1);
    const before = m.sim;
    m.restart(1);
    expect(m.votes.size).toBe(1);
    m.restart(1);
    expect(m.sim).toBe(before);
    m.restart(2);
    expect(m.sim).not.toBe(before);
    expect(m.phase).toBe('play');

    const s = new WarnaMatch();
    s.setPeople([P(9)]);
    begin(s);
    play(s, INTRO_S + 0.1);
    const w = s.sim;
    s.restart(9);
    expect(s.sim).toBe(w);
    s.restart(9);
    expect(s.sim).not.toBe(w);
  });

  it('scores a stage: clear, all gems, under par', () => {
    const lv = LEVELS[0]!;
    expect(scoreStage(lv, lv.par - 1, 4, 4).stars).toBe(3);
    expect(scoreStage(lv, lv.par + 1, 3, 4).stars).toBe(1);
    expect(scoreStage(lv, lv.par + 1, 4, 4).stars).toBe(2);
  });

  it('clears a stage when everyone stands at a door of their colour, and records it', () => {
    const m = new WarnaMatch();
    m.setPeople([P(1), P(2)]);
    begin(m);
    play(m, INTRO_S + 0.1);
    toDoors(m);
    play(m, 1);
    expect(m.phase).toBe('clear');
    expect(m.scores).toHaveLength(1);
    expect(m.progress['hutan-1']).toBeGreaterThanOrEqual(1);
    play(m, 6);
    // The Host chooses now; nobody choosing plays on with the next level.
    expect(m.phase).toBe('next');
    expect(m.nextLevel()?.id).toBe('hutan-2');
    expect(m.nextLeft()).toBeGreaterThan(0);
    play(m, NEXT_S + 0.1);
    expect(m.phase).toBe('intro');
    expect(m.level.id).toBe('hutan-2');
    expect(m.order).toEqual([0, 1]);
    // Pick another level from the map, then end: the result keeps the finished level.
    play(m, INTRO_S + 0.1);
    m.skip();
    play(m, SKIP_AFTER_S);
    expect(m.skip()).toBe(true);
    play(m, CLEAR_S + 0.1);
    expect(m.phase).toBe('next');
    expect(m.toMap()).toBe(true);
    expect(m.phase).toBe('select');
    expect(m.pickStep).toBe('level');
    expect(m.finish()).toBe(true);
    expect(m.phase).toBe('done');
    expect(m.maxStars()).toBe(6);
    const res = buildResult(m, [1, 2]);
    expect(res.ranking.every((r) => r.rank === 1)).toBe(true);
    expect(new Set(res.awards?.map((a) => a.playerId))).toEqual(new Set([1, 2]));
  });
});

describe('worlds and progress', () => {
  it('opens stages in order and resumes at the first unfinished one', () => {
    const hutan = biomeOf('hutan').levels;
    expect(isOpen(hutan[0]!, {})).toBe(true);
    expect(isOpen(hutan[1]!, {})).toBe(false);
    expect(isOpen(hutan[1]!, { 'hutan-1': 0 })).toBe(true);
    expect(resumeLevel('hutan', {})?.id).toBe('hutan-1');
    expect(resumeLevel('hutan', { 'hutan-1': 3, 'hutan-2': 1 })?.id).toBe('hutan-3');
    expect(worldStars('hutan', { 'hutan-1': 3, 'hutan-2': 1 })).toEqual({ got: 4, of: 90 });
    const m = new WarnaMatch({ 'hutan-1': 2 });
    expect(LEVELS[m.pick]?.id).toBe('hutan-2');
    m.toLevels();
    expect(m.pickLevel('hutan-3')).toBe(false);
    expect(m.pickLevel('hutan-1')).toBe(true);
  });

  it('keeps only Hutan 1-5 open on a free main screen (limited), everything open otherwise', () => {
    const hutan = biomeOf('hutan').levels;
    expect(needsPass(hutan[4]!, true)).toBe(false);
    expect(needsPass(hutan[5]!, true)).toBe(true);
    expect(needsPass(hutan[5]!, false)).toBe(false);
    expect(worldNeedsPass('hutan', true)).toBe(false);
    expect(worldNeedsPass('gua', true)).toBe(true);
    expect(worldNeedsPass('gua', false)).toBe(false);

    const done = { 'hutan-1': 1, 'hutan-2': 1, 'hutan-3': 1, 'hutan-4': 1, 'hutan-5': 1 };
    expect(resumeLevel('hutan', done, true)?.id).toBe('hutan-5');
    expect(resumeLevel('hutan', done, false)?.id).toBe('hutan-6');

    const free = new WarnaMatch(done, true);
    expect(LEVELS[free.pick]?.id).toBe('hutan-5');
    expect(free.pickWorld('gua')).toBe(false);
    expect(free.toLevels()).toBe(true);
    expect(free.pickLevel('hutan-6')).toBe(false);
    expect(free.pickLevel('hutan-5')).toBe(true);
    free.setPeople([P(1), P(2)]);
    free.start();
    expect(free.level.id).toBe('hutan-5');
    expect(free.nextLevel()).toBeUndefined();
    expect(free.nextNeedsPass()).toBe(true);

    const full = new WarnaMatch(done);
    expect(full.limited).toBe(false);
    expect(full.pickWorld('gua')).toBe(true);
  });

  it('lets the Host skip after a long time: no stars, the next stage opens', () => {
    const m = new WarnaMatch();
    m.setPeople([P(1), P(2)]);
    begin(m);
    play(m, INTRO_S + 0.1);
    expect(m.skip()).toBe(false);
    play(m, SKIP_AFTER_S);
    expect(m.canSkip()).toBe(true);
    expect(m.skip()).toBe(true);
    expect(m.phase).toBe('clear');
    expect(m.lastScore()?.skipped).toBe(true);
    expect(m.progress['hutan-1']).toBe(0);
    expect(isOpen(LEVELS[1]!, m.progress)).toBe(true);
  });

  it('gives staged hints and pulses the hint button when nothing moves forward', () => {
    const lv = biomeOf('hutan').levels[3]!;
    const m = new WarnaMatch({ 'hutan-1': 1, 'hutan-2': 1, 'hutan-3': 1 });
    m.setPeople([P(1), P(2)]);
    m.toLevels();
    expect(m.pickLevel(lv.id)).toBe(true);
    m.start();
    play(m, INTRO_S + 0.1);
    expect(m.currentHint()).toBeNull();
    m.hint(1);
    const h1 = m.currentHint();
    expect(h1?.level).toBe(1);
    expect(h1?.kind).toBe('plate');
    m.hint(2);
    expect(m.currentHint()?.level).toBe(2);
    expect(m.currentHint()?.from).not.toBeNull();
    expect(m.hintPulse()).toBe(false);
    play(m, HINT_IDLE_S + 0.5);
    expect(m.hintPulse()).toBe(true);
    expect(m.currentHint()).toBeNull();
  });
});

describe('awards', () => {
  it('gives every player a title', () => {
    const base = { jumps: 0, deaths: 0, gems: 0, pushed: 0, helped: 0, firstIn: 0 };
    const awards = pickAwards(
      [
        { ...base, id: 1, pushed: 12, gems: 3 },
        { ...base, id: 2, gems: 4 },
        { ...base, id: 3, jumps: 3 },
        { ...base, id: 4 },
      ],
      [1, 2, 3, 4],
    );
    expect(awards.map((a) => a.playerId).sort()).toEqual([1, 2, 3, 4]);
    expect(awards.find((a) => a.playerId === 1)?.title).toBe('Pendorong Andal');
    expect(awards.find((a) => a.playerId === 2)?.title).toBe('Pemburu Permata');
  });
});

describe('looks', () => {
  it("keeps each person's look", () => {
    const m = new WarnaMatch();
    m.setPeople([{ ...P(1), look: { c: 'ayu', hc: 3 } }, P(2)]);
    expect(m.person(1)?.look).toEqual({ c: 'ayu', hc: 3 });
  });

  it('gives the solo second character a different cast member', () => {
    for (const look of [lookOfFruit('semangka'), lookOfFruit('nanas'), { c: 'opa' as const }, undefined]) {
      expect(secondLook(look).c).not.toBe(look?.c);
    }
  });
});

describe('difficulty (PRD 6.6)', () => {
  /** A stage with at least one gem of slot A and one of slot B, played by `people`. */
  function gemStage(
    difficulty: 'santai' | 'seru' | 'gila',
    people: Person[],
    extra: (l: (typeof LEVELS)[number]) => boolean = () => true,
  ): WarnaMatch {
    const lv = LEVELS.find(
      (l) =>
        l.biome === 'hutan' &&
        l.gems.some((g) => g.slot === 0) &&
        l.gems.some((g) => g.slot === 1) &&
        extra(l),
    )!;
    const all = Object.fromEntries(LEVELS.map((l) => [l.id, 3]));
    const m = new WarnaMatch(all, false, difficulty);
    m.setPeople(people);
    m.pickWorld('hutan');
    m.toLevels();
    expect(m.pickLevel(lv.id)).toBe(true);
    m.start();
    play(m, INTRO_S + 0.05);
    expect(m.phase).toBe('play');
    return m;
  }

  it('keeps Santai as the original game and makes Seru and Gila harder', () => {
    const s = warnaConfig('santai');
    expect([s.fallPenaltyS, s.parScale, s.hints, s.assistDeaths, s.hiddenPerSlot, s.skipAfterS]).toEqual([
      0,
      1,
      'free',
      TUNE.assistDeaths,
      0,
      SKIP_AFTER_S,
    ]);
    const seru = warnaConfig('seru');
    const gila = warnaConfig('gila');
    expect(seru.fallPenaltyS).toBeGreaterThan(0);
    expect(gila.fallPenaltyS).toBeGreaterThan(seru.fallPenaltyS);
    expect(gila.parScale).toBeLessThan(1);
    expect(seru.hints).toBe('cost');
    expect(gila.hints).toBe('off');
    expect(gila.assistDeaths).toBe(0);
    expect(gila.hiddenPerSlot).toBeGreaterThan(seru.hiddenPerSlot);
  });

  it('scores a hint as one star less, never below one, and flags a near miss honestly', () => {
    const lv = LEVELS[0]!;
    expect(scoreStage(lv, lv.par - 1, 3, 3, { hinted: true }).stars).toBe(2);
    expect(scoreStage(lv, lv.par + 60, 0, 3, { hinted: true }).stars).toBe(1);
    const near = scoreStage(lv, lv.par + NEAR_S - 0.5, 3, 3);
    expect(near.starTime).toBe(false);
    expect(near.near).toBe(true);
    expect(scoreStage(lv, lv.par + NEAR_S + 1, 3, 3).near).toBe(false);
    expect(scoreStage(lv, lv.par - 1, 3, 3).near).toBe(false);
    // Gila's tighter time star.
    expect(parOf(lv, warnaConfig('gila'))).toBeLessThan(lv.par);
  });

  it('hides the last gems of every colour and shows them to a character of that colour nearby', () => {
    const row = (x: number, slot: 0 | 1) => ({ x, y: 0, slot });
    const list = [row(2, 0), row(10, 1), row(20, 0), row(5, 1), row(15, 0)];
    // Farthest per colour from the start; the gem right next to it never hides.
    expect([...hiddenGems(list, 1, [{ x: 0, y: 0 }])].sort()).toEqual([1, 2]);
    expect([...hiddenGems(list, 2, [{ x: 0, y: 0 }])].sort()).toEqual([1, 2, 3, 4]);
    expect(hiddenGems(list, 0, [{ x: 0, y: 0 }]).size).toBe(0);
    const m = gemStage('seru', [P(1), P(2)]);
    const w = m.sim!;
    const hidden = w.gems.filter((g) => g.hidden);
    expect(hidden.length).toBeGreaterThanOrEqual(2);
    const g = hidden.find((x) => x.slot === 0)!;
    const c = w.chars.find((x) => x.slot === 0)!;
    c.x = g.x + 0.12;
    c.y = g.y + 0.05;
    c.vx = 0;
    c.vy = 0;
    play(m, 0.05);
    expect(g.hidden).toBe(false);
    expect(gemStage('santai', [P(1), P(2)]).sim!.gems.every((x) => !x.hidden)).toBe(true);
  });

  it("whispers a hidden gem only to a teammate's phone (a lone player hears all)", () => {
    const m = gemStage('seru', [P(1), P(2)]);
    const w = m.sim!;
    const ownerOf = (slot: number) => w.chars.find((c) => c.slot === slot)!.owner;
    const toB = m.whispers(ownerOf(1));
    const toA = m.whispers(ownerOf(0));
    expect(toB.length).toBeGreaterThan(0);
    expect(toB.every((x) => x.slot === 0)).toBe(true);
    expect(toA.every((x) => x.slot === 1)).toBe(true);
    const solo = gemStage('gila', [P(1)]);
    const slots = new Set(solo.whispers(1).map((x) => x.slot));
    expect(slots.has(0) && slots.has(1)).toBe(true);
    expect(zoneOf(1, 1)).toEqual({ h: 'kiri', v: 'atas' });
    expect(zoneOf(30, 16)).toEqual({ h: 'kanan', v: 'bawah' });
  });

  it('adds seconds for every fall and warns before the time star runs out', () => {
    const m = gemStage('seru', [P(1), P(2)], (l) =>
      l.cells.some((c, i) => c === Cell.Pool && l.meta[i] === 1),
    );
    const w = m.sim!;
    const lv = w.level;
    const c = w.chars[0]!;
    const enemy = lv.cells.findIndex(
      (cell, i) => cell === Cell.Pool && (lv.meta[i] ?? 0) % w.colors !== c.slot,
    );
    expect(enemy).toBeGreaterThanOrEqual(0);
    c.x = (enemy % COLS) + (1 - TUNE.charW) / 2;
    c.y = Math.floor(enemy / COLS) - TUNE.charH + 0.4;
    c.vy = 2;
    play(m, 0.3);
    expect(m.penalty).toBe(warnaConfig('seru').fallPenaltyS);
    expect(m.clockT).toBeCloseTo(m.playT + m.penalty, 5);
    m.drainEvents();
    m.playT = m.par - PAR_WARN_S - m.penalty + 0.5;
    play(m, 0.1);
    expect(m.parLeft()).not.toBeNull();
    expect(m.drainEvents().some((e) => e.type === 'parWarn')).toBe(true);
  });

  it('Gila has no hints and waits longer before a skip; Seru charges a star for one', () => {
    const gila = gemStage('gila', [P(1), P(2)]);
    expect(gila.hintsOn()).toBe(false);
    gila.hint(1);
    expect(gila.hintLevel).toBe(0);
    gila.playT = SKIP_AFTER_S + 1;
    expect(gila.canSkip()).toBe(false);
    gila.playT = warnaConfig('gila').skipAfterS;
    expect(gila.canSkip()).toBe(true);
    const seru = gemStage('seru', [P(1), P(2)]);
    seru.hint(1);
    expect(seru.hinted).toBe(true);
    toDoors(seru);
    play(seru, 1);
    expect(seru.phase).toBe('clear');
    expect(seru.lastScore()?.hinted).toBe(true);
    expect(seru.lastScore()!.stars).toBeLessThanOrEqual(2);
  });

  it('counts 3-star stages in a row', () => {
    const m = gemStage('santai', [P(1), P(2)]);
    expect(m.streak()).toBe(0);
    const three = { ...scoreStage(LEVELS[0]!, 1, 1, 1) };
    m.scores.push(three, three);
    expect(m.streak()).toBe(2);
    m.scores.push({ ...three, stars: 2 });
    expect(m.streak()).toBe(0);
  });
});
