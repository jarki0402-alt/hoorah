import type { PlayerInfo } from '@hoorah/protocol';
import { lookOfFruit } from '@hoorah/protocol';
import { describe, expect, it } from 'vitest';
import type { Level } from '../common/level';
import {
  actDelay,
  type BoardView,
  chooseRenovate,
  chooseSiasat,
  dangerAhead,
  groupEffect,
  jailChoice,
  juraganOpponents,
  reserveFor,
  shouldBuy,
  shouldTakeover,
  shouldUpgrade,
  takeoverScore,
  visitsAhead,
} from './brain';
import {
  emptyTiles,
  JuraganLogic,
  type PlayerState,
  rng,
  rulesFor,
  type SiasatPlay,
  type TileState,
} from './logic';

const human = (id: number): PlayerInfo => ({
  id,
  name: `P${id}`,
  fruit: 'mangga',
  look: lookOfFruit('mangga'),
  color: '#F2453D',
  connected: true,
  isHost: id === 1,
});

function player(id: number, cash: number, pos = 0): PlayerState {
  return {
    id,
    seat: 0,
    cpu: id < 0,
    cash,
    pos,
    jailed: false,
    bankrupt: false,
    bankruptOrder: 0,
    hand: [],
    stats: {
      rentCollected: 0,
      rentPaid: 0,
      bought: 0,
      built: 0,
      takeovers: 0,
      lost: 0,
      salaries: 0,
      cards: 0,
    },
  };
}

/** Always takes the top-ranked option (sharp, no slips). */
const sure = () => 0;
/** Always slips to the other option. */
const slip = () => 0.99;
const SHARP = 0.95;
const GENTLE = 0.05;

/** Me (-1) and two rivals (2, 3) on `tiles`, `roundsLeft` putaran to go. */
function board(tiles: TileState[], me: PlayerState, roundsLeft = 10): BoardView {
  return { players: [me, player(2, 1500), player(3, 1500)], tiles, roundsLeft };
}

describe('opponents', () => {
  it('adds two computer players for a lone human and none otherwise', () => {
    const solo = juraganOpponents([human(1)], () => 0.3);
    expect(solo).toHaveLength(2);
    expect(solo.every((p) => p.id < 0)).toBe(true);
    expect(juraganOpponents([human(1), human(2)])).toEqual([]);
  });
});

describe('danger and reserve', () => {
  it('looks for the steepest rent within one roll', () => {
    const tiles = emptyTiles();
    const me = player(-1, 1000, 20);
    tiles[23] = { owner: 2, level: 4 };
    tiles[1] = { owner: -1, level: 4 };
    const view: BoardView = { players: [me], tiles };
    expect(dangerAhead(view, me)).toBe(1080);
    me.pos = 0;
    expect(dangerAhead(view, me)).toBe(0);
  });

  it('keeps more cash in hand when sharp and in danger', () => {
    const tiles = emptyTiles();
    tiles[23] = { owner: 2, level: 4 };
    const me = player(-1, 1000, 20);
    const view: BoardView = { players: [me], tiles };
    expect(reserveFor(view, me, 0.95)).toBeGreaterThan(reserveFor(view, me, 0.05));
    expect(reserveFor(view, me, 0.95)).toBeGreaterThan(900);
  });
});

describe('buying', () => {
  it('knows when a purchase completes or blocks an island', () => {
    const tiles = emptyTiles();
    const me = player(-1, 1000);
    tiles[1]!.owner = -1;
    const view: BoardView = { players: [me], tiles };
    expect(groupEffect(view, me, 3)).toBe('complete');
    tiles[19]!.owner = 5;
    tiles[21]!.owner = 5;
    expect(groupEffect(view, me, 23)).toBe('block');
    tiles[21]!.owner = 6;
    expect(groupEffect(view, me, 23)).toBe('none');
    expect(groupEffect(view, me, 8)).toBe('none');
  });

  it('buys with cash to spare and holds back when a big rent waits ahead', () => {
    const tiles = emptyTiles();
    const me = player(-1, 1500, 0);
    const view: BoardView = { players: [me], tiles };
    expect(shouldBuy(view, me, 4, SHARP, sure)).toBe(true);
    const poor = player(-1, 600, 13);
    tiles[19] = { owner: 2, level: 3 };
    tiles[21] = { owner: 2, level: 3 };
    tiles[23] = { owner: 2, level: 3 };
    expect(shouldBuy({ players: [poor], tiles }, poor, 16, SHARP, sure)).toBe(false);
  });

  it('dips into the reserve to complete an island', () => {
    const tiles = emptyTiles();
    tiles[1]!.owner = -1;
    tiles[16] = { owner: 2, level: 1 };
    tiles[17] = { owner: 2, level: 1 };
    const me = player(-1, 300, 6);
    const view: BoardView = { players: [me], tiles };
    expect(shouldBuy(view, me, 3, SHARP, sure)).toBe(true);
    expect(shouldBuy(view, me, 7, SHARP, sure)).toBe(false);
  });

  it('never buys what it cannot pay', () => {
    const me = player(-1, 100);
    expect(shouldBuy({ players: [me], tiles: emptyTiles() }, me, 23, SHARP, () => 0.99)).toBe(false);
  });
});

describe('upgrading', () => {
  it('upgrades with cash to spare and holds back when poor', () => {
    const tiles = emptyTiles();
    tiles[1] = { owner: -1, level: 1 };
    const rich = player(-1, 1500, 1);
    expect(shouldUpgrade(board(tiles, rich), rich, 1, SHARP, sure)).toBe(true);
    const poor = player(-1, 80, 1);
    expect(shouldUpgrade(board(tiles, poor), poor, 1, SHARP, sure)).toBe(false);
  });

  it('never upgrades a Hotel, a rival city or what it cannot pay', () => {
    const tiles = emptyTiles();
    tiles[1] = { owner: -1, level: 4 };
    tiles[3] = { owner: 2, level: 1 };
    const me = player(-1, 5000, 1);
    expect(shouldUpgrade(board(tiles, me), me, 1, SHARP, sure)).toBe(false);
    expect(shouldUpgrade(board(tiles, me), me, 3, SHARP, sure)).toBe(false);
    tiles[1]!.level = 1;
    const broke = player(-1, 40, 1);
    expect(shouldUpgrade(board(tiles, broke), broke, 1, GENTLE, slip)).toBe(false);
  });

  it('never slips into an upgrade that leaves less than half the rent waiting ahead', () => {
    const tiles = emptyTiles();
    tiles[13] = { owner: -1, level: 1 };
    tiles[23] = { owner: 2, level: 4 };
    const me = player(-1, 600, 13);
    expect(dangerAhead(board(tiles, me), me)).toBe(1080);
    // Ambon to Toko costs 110 and would leave 490, under half of Jakarta's Hotel rent.
    expect(shouldUpgrade(board(tiles, me), me, 13, GENTLE, slip)).toBe(false);
  });
});

describe('taking over', () => {
  it('expects fewer rival visits as the game runs out', () => {
    const me = player(-1, 1000);
    expect(visitsAhead(board(emptyTiles(), me, 12), me)).toBeCloseTo((2 * 12 * 1.17) / 24);
    expect(visitsAhead(board(emptyTiles(), me, 0), me)).toBe(0);
  });

  it('takes a rival city that completes its own island', () => {
    const tiles = emptyTiles();
    tiles[4] = { owner: 2, level: 2 };
    tiles[5] = { owner: -1, level: 2 };
    const me = player(-1, 1500, 4);
    expect(takeoverScore(board(tiles, me), me, 4, SHARP)).toBeGreaterThan(0);
    expect(shouldTakeover(board(tiles, me), me, 4, SHARP, sure)).toBe(true);
  });

  it('leaves a loose city alone when the game is nearly over', () => {
    const tiles = emptyTiles();
    tiles[7] = { owner: 2, level: 1 };
    const me = player(-1, 3000, 7);
    expect(shouldTakeover(board(tiles, me, 1), me, 7, SHARP, sure)).toBe(false);
  });

  it('is keener when gentle than when sharp', () => {
    const tiles = emptyTiles();
    tiles[7] = { owner: 2, level: 3 };
    const me = player(-1, 3000, 7);
    expect(shouldTakeover(board(tiles, me), me, 7, SHARP, sure)).toBe(false);
    expect(shouldTakeover(board(tiles, me), me, 7, GENTLE, sure)).toBe(true);
  });

  it('breaks a rival island worth more than the price', () => {
    const tiles = emptyTiles();
    for (const i of [19, 21, 23]) tiles[i] = { owner: 2, level: 3 };
    tiles[21]!.level = 2;
    const me = player(-1, 4000, 21);
    expect(shouldTakeover(board(tiles, me), me, 21, SHARP, sure)).toBe(true);
  });

  it('never takes a Hotel, an own city or more than the cash in hand', () => {
    const tiles = emptyTiles();
    tiles[4] = { owner: 2, level: 4 };
    tiles[5] = { owner: -1, level: 1 };
    tiles[7] = { owner: 2, level: 1 };
    const me = player(-1, 5000, 4);
    expect(shouldTakeover(board(tiles, me), me, 4, GENTLE, slip)).toBe(false);
    expect(shouldTakeover(board(tiles, me), me, 5, GENTLE, slip)).toBe(false);
    const poor = player(-1, 300, 7);
    expect(shouldTakeover(board(tiles, poor), poor, 7, GENTLE, slip)).toBe(false);
  });

  it('never slips into a takeover that leaves less than half the rent waiting ahead', () => {
    const tiles = emptyTiles();
    tiles[13] = { owner: 2, level: 1 };
    tiles[23] = { owner: 3, level: 4 };
    const me = player(-1, 900, 13);
    // Ambon costs 440 and would leave 460, under half of Jakarta's Hotel rent.
    expect(shouldTakeover(board(tiles, me), me, 13, GENTLE, slip)).toBe(false);
  });
});

describe('renovating', () => {
  it('picks the most rent, a new Hotel counting extra, and never a Hotel', () => {
    const tiles = emptyTiles();
    tiles[1] = { owner: -1, level: 4 };
    tiles[4] = { owner: -1, level: 3 };
    tiles[23] = { owner: -1, level: 2 };
    const me = player(-1, 1000);
    // Pontianak Gedung to Hotel: +220 (x1.5 for a Hotel) beats Jakarta Toko to Gedung: +280.
    expect(chooseRenovate(board(tiles, me), [1, 4, 23], SHARP, sure)).toBe(4);
    tiles[4]!.level = 1;
    expect(chooseRenovate(board(tiles, me), [4, 23], SHARP, sure)).toBe(23);
    expect(chooseRenovate(board(tiles, me), [1, 4], GENTLE, slip)).toBe(4);
  });
});

describe('Pos Tilang', () => {
  it('pays while the board is open and waits once it is full', () => {
    const tiles = emptyTiles();
    const me = player(-1, 1200, 6);
    expect(jailChoice({ players: [me], tiles }, me, SHARP, sure)).toBe('pay');
    tiles.forEach((s, i) => {
      if ([1, 3, 4, 5, 7, 8, 9, 11, 13, 14, 16, 17, 19, 20, 21, 23].includes(i)) s.owner = 9;
    });
    expect(jailChoice({ players: [me], tiles }, me, SHARP, sure)).toBe('wait');
  });
});

describe('pace', () => {
  it('pauses like a person, quicker when sharp, steady when taking over', () => {
    for (const r of [0, 0.5, 0.99]) {
      const rnd = () => r;
      expect(actDelay('roll', 0.5, false, rnd)).toBeGreaterThanOrEqual(400);
      expect(actDelay('buy', 0.5, false, rnd)).toBeLessThanOrEqual(2100);
      expect(actDelay('upgrade', 0.5, false, rnd)).toBeLessThanOrEqual(1800);
      expect(actDelay('takeover', 0.5, false, rnd)).toBeGreaterThanOrEqual(1100);
      const t = actDelay('jail', 0.5, true, rnd);
      expect(t).toBeGreaterThanOrEqual(1200);
      expect(t).toBeLessThanOrEqual(2400);
    }
    expect(actDelay('buy', 0.95, false, () => 0.5)).toBeLessThan(actDelay('buy', 0.05, false, () => 0.5));
  });
});

describe('Seru and Gila: the sneakier computer', () => {
  it('saves for the Musim Ramai rents still to come', () => {
    const tiles = emptyTiles();
    tiles[23] = { owner: 2, level: 4 };
    const me = player(-1, 1000, 20);
    const calm: BoardView = { players: [me], tiles };
    const season: BoardView = { players: [me], tiles, rentMult: 2 };
    expect(dangerAhead(season, me)).toBe(dangerAhead(calm, me) * 2);
    expect(reserveFor(season, me, SHARP)).toBeGreaterThan(reserveFor(calm, me, SHARP));
  });

  it('blocks the leader island as eagerly as completing its own', () => {
    const tiles = emptyTiles();
    tiles[16] = { owner: 2, level: 1 };
    tiles[13] = { owner: 2, level: 4 };
    tiles[14] = { owner: 2, level: 4 };
    const me = player(-1, 1000, 5);
    const rival = player(2, 3000);
    const view: BoardView = { players: [me, rival], tiles, roundsLeft: 8 };
    expect(groupEffect(view, me, 17)).toBe('block');
    expect(shouldBuy(view, me, 17, SHARP, sure)).toBe(false);
    expect(shouldBuy({ ...view, hunt: true }, me, 17, SHARP, sure)).toBe(true);
  });

  it('values breaking the leader more when hunting', () => {
    const tiles = emptyTiles();
    for (const i of [19, 21, 23]) tiles[i] = { owner: 2, level: 2 };
    const me = player(-1, 4000, 21);
    const rival = player(2, 5000);
    const view: BoardView = { players: [me, rival], tiles, roundsLeft: 6 };
    expect(takeoverScore({ ...view, hunt: true }, me, 21, SHARP)).toBeGreaterThan(
      takeoverScore(view, me, 21, SHARP),
    );
  });

  it('prices takeovers with the level multiple', () => {
    const tiles = emptyTiles();
    tiles[4] = { owner: 2, level: 1 };
    const me = player(-1, 260, 4);
    const view: BoardView = { players: [me, player(2, 1500)], tiles };
    expect(shouldTakeover(view, me, 4, GENTLE, () => 0.99)).toBe(false);
    expect(takeoverScore({ ...view, takeoverMult: 1.75 }, me, 4, SHARP)).toBeGreaterThan(
      takeoverScore(view, me, 4, SHARP),
    );
  });

  it('keeps its Kartu Siasat for the right moment', () => {
    const tiles = emptyTiles();
    const me = player(-1, 1500, 0);
    const rival = player(2, 1500);
    const view: BoardView = { players: [me, rival], tiles, roundsLeft: 8, hunt: true };
    expect(chooseSiasat(view, me, [], SHARP, sure)).toBeNull();
    // A cheap board: the party is not worth it yet.
    tiles[1] = { owner: -1, level: 1 };
    const pesta: SiasatPlay = { card: 'pesta', target: null, tile: null, amount: 20 };
    expect(chooseSiasat(view, me, [pesta], SHARP, sure)).toBeNull();
    // The end is near: use it.
    expect(chooseSiasat({ ...view, roundsLeft: 1 }, me, [pesta], SHARP, sure)).toBe('pesta');
  });

  it('audits a rich leader and seals the steep rent within reach', () => {
    const tiles = emptyTiles();
    tiles[23] = { owner: 2, level: 4 };
    const me = player(-1, 800, 20);
    const rival = player(2, 3000);
    const view: BoardView = { players: [me, rival], tiles, roundsLeft: 8, hunt: true };
    const audit: SiasatPlay = { card: 'audit', target: 2, tile: null, amount: 450 };
    expect(chooseSiasat(view, me, [audit], SHARP, sure)).toBe('audit');
    const segel: SiasatPlay = { card: 'segel', target: 2, tile: 23, amount: 1080 };
    expect(chooseSiasat(view, me, [segel], SHARP, sure)).toBe('segel');
    // Far behind the sealed city (it can't be reached this roll) and nobody leading: hold it.
    const far = player(-1, 800, 2);
    expect(
      chooseSiasat({ ...view, hunt: false, players: [far, rival] }, far, [segel], SHARP, sure),
    ).toBeNull();
  });

  it('pays a doubled Tilang fine only with cash to spare', () => {
    const tiles = emptyTiles();
    const me = player(-1, 260);
    expect(jailChoice({ players: [me], tiles }, me, SHARP, sure)).toBe('pay');
    expect(jailChoice({ players: [me], tiles, fine: 200 }, me, SHARP, sure)).toBe('wait');
  });
});

describe('whole games between computer players', () => {
  /** Three brains play every seat to the end, deciding like the driver does. */
  function playOut(level: Level, seed: number) {
    const rnd = rng(seed);
    const L = new JuraganLogic({
      roster: [
        { id: -1, connected: true, cpu: true },
        { id: -2, connected: true, cpu: true },
        { id: -3, connected: true, cpu: true },
      ],
      rounds: 12,
      now: 0,
      seed,
      level,
    });
    let now = 0;
    let maxHand = 0;
    let played = 0;
    for (let guard = 0; guard < 20_000 && L.phase !== 'ended'; guard++) {
      if (L.deciding) {
        const me = L.player;
        const view: BoardView = {
          players: L.players,
          tiles: L.tiles,
          roundsLeft: L.roundsLeft,
          rentMult: L.rentMultAhead,
          takeoverMult: L.rules.takeoverMult,
          hunt: level !== 'santai',
          fine: L.fine,
        };
        const tile = L.offerTile;
        const skill = 0.7;
        switch (L.phase) {
          case 'roll': {
            const plays = L.playableSiasat(me.id);
            const card = plays.length ? chooseSiasat(view, me, plays, skill, rnd) : null;
            if (card && L.play(me.id, card, now)) played++;
            else L.roll(me.id, now);
            break;
          }
          case 'buy':
            L.decide(me.id, tile !== null && shouldBuy(view, me, tile, skill, rnd) ? 'buy' : 'skip', now);
            break;
          case 'upgrade':
            L.decide(
              me.id,
              tile !== null && shouldUpgrade(view, me, tile, skill, rnd) ? 'upgrade' : 'skip',
              now,
            );
            break;
          case 'takeover':
            L.decide(
              me.id,
              tile !== null && shouldTakeover(view, me, tile, skill, rnd) ? 'takeover' : 'skip',
              now,
            );
            break;
          case 'renovate':
            L.decide(me.id, `renovate-${chooseRenovate(view, L.renovateOptions, skill, rnd)}`, now);
            break;
          default:
            L.decide(me.id, jailChoice(view, me, skill, rnd), now);
        }
      } else {
        now = Math.max(now, L.deadline);
        L.tick(now);
      }
      L.drain();
      for (const p of L.players) maxHand = Math.max(maxHand, p.hand.length);
    }
    return { L, maxHand, played };
  }

  for (const level of ['santai', 'seru', 'gila'] as const) {
    it(`finishes on ${level} with hands within the limit`, () => {
      let total = 0;
      for (const seed of [3, 11, 29]) {
        const { L, maxHand, played } = playOut(level, seed);
        expect(L.phase).toBe('ended');
        expect(maxHand).toBeLessThanOrEqual(rulesFor(level).hand);
        for (const p of L.players) expect(p.cash).toBeGreaterThanOrEqual(0);
        total += played;
      }
      // The computer uses its cards on Seru and Gila; Santai has none.
      if (level === 'santai') expect(total).toBe(0);
      else expect(total).toBeGreaterThan(0);
    });
  }
});
