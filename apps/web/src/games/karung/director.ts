/**
 * Glue between the Hoorah SDK, the pure match logic, the Phaser world and the DOM HUD.
 * Owns the paused-aware game clock, the music restart that puts the song on the beat grid,
 * phone view throttling, sound cues and commentary.
 *
 * Races that leave the song's tempo (Seru's later races, every Gila race) cannot keep the song on
 * the beat: the SDK has no tempo control yet. For those the song stops at the countdown and a
 * woodblock click marks every beat of the race's own grid instead (silent on rest beats).
 *
 * Computer racers (PRD 6.4): a lone player races three opponents, and in a race of two or more
 * people the same brain hops for a lane whose phone dropped until it reconnects. Brain taps go
 * through exactly the same `KarungMatch.input` path as phone taps.
 *
 * Long-distance play: while a far-away main screen watches, the board is published about 14 times
 * a second during a race (4 otherwise, at once on events and pauses), see `mirror.ts`.
 */
import type { PlayerInfo, RelayedInput } from '@hoorah/protocol';
import type { GameResult, HoorahGame } from '@hoorah/sdk';
import type * as Phaser from 'phaser';
import { celebrate } from '../../shared/confetti';
import { cpuSkill, isCpu, reportSoloResult, soloOpponents } from '../common/cpu';
import { type Level, levelFrom } from '../common/level';
import { fieldSkills, HopBrain, TAKEOVER_SKILL } from './brain';
import { GameClock } from './clock';
import { Commentator } from './commentary';
import { StageEffects } from './effects';
import { type BoardRow, type Hud, type HudState, type Overlay, type Plate, plateBox } from './hud';
import {
  buildResult,
  KarungMatch,
  type MatchEvent,
  parseRounds,
  type Racer,
  type StumbleReason,
} from './logic';
import { MirrorMarks, toMirror } from './mirror';
import { onSongTempo } from './rules';
import type { KarungScene, RosterEntry } from './scene';
import { formatClock, formatTime, STR } from './strings';
import type { BeatChart } from './tempo';
import { viewFor } from './views';

const HUD_MS = 100;
/** Phone 'tap' views: at most 4 per second per player. */
const VIEW_MS = 250;
const COMMENT_MS = 300;
const JUMP_SFX_MS = 90;
const STUMBLE_SFX_MS = 200;
const RING_SYNC_MS = 5000;
const GO_OVERLAY_MS = 900;
const HINT_MS = 12_000;
/**
 * Long-distance play: publish interval during a race (every 4th frame at 60 fps, about 15 a
 * second; not 50 ms, because the shell holds each publish 50 ms and closer states would merge and
 * halve the rate), and otherwise.
 */
const MIRROR_LIVE_MS = 60;
const MIRROR_IDLE_MS = 250;
/** Opponents for someone playing alone: four sacks in the race. */
const SOLO_OPPONENTS = 3;
/** HAMPIR! callouts on the main screen at most this often. */
const NEAR_FX_MS = 300;
/** Beat clicks go out this early (frame and bridge delay), so they land on the beat. */
const CLICK_LEAD_MS = 10;
/** The TAHAN! cue on the main screen shows from one beat before a rest. */
const REST_AHEAD_BEATS = 1;
const NEAR_COLOR = '#FFE08A';
const LEAP_COLOR = '#7CE38B';

export class Director {
  private readonly match: KarungMatch;
  private readonly clock = new GameClock();
  private readonly commentator = new Commentator();
  /** Last view sent to each phone, serialized, so unchanged views are not re-sent. */
  private readonly sent = new Map<number, string>();
  private readonly online = new Set<number>();
  private result: GameResult | null = null;
  private ended = false;
  private lastHud = Number.NEGATIVE_INFINITY;
  private lastViews = Number.NEGATIVE_INFINITY;
  private lastComment = Number.NEGATIVE_INFINITY;
  private lastRingSync = Number.NEGATIVE_INFINITY;
  private lastJumpSfx = Number.NEGATIVE_INFINITY;
  private lastStumbleSfx = Number.NEGATIVE_INFINITY;
  private lastNearFx = Number.NEGATIVE_INFINITY;
  /** This race runs off the song's tempo: beats are clicked instead. */
  private clicking = false;
  private clickBeat = Number.NEGATIVE_INFINITY;
  private readonly level: Level;
  private finishers = 0;
  private readonly fx: StageEffects;
  /** Long-distance play: running counters a far-away screen replays. */
  private readonly marks = new MirrorMarks();
  private lastMirror = Number.NEGATIVE_INFINITY;
  /** Computer opponents added because exactly one person started the game. */
  private readonly cpus: PlayerInfo[];
  /** Brain per computer-played lane: the opponents plus any dropped phone being covered. */
  private readonly brains = new Map<number, HopBrain>();
  /** People whose phone dropped mid-game; their lane is raced by a brain until they return. */
  private readonly takeover = new Set<number>();
  /** The first countdown has started. */
  private started = false;
  private reported = false;

  constructor(
    private readonly game: HoorahGame,
    private readonly scene: KarungScene,
    private readonly hud: Hud,
    private readonly phaser: Phaser.Game,
  ) {
    this.fx = new StageEffects(scene, hud);
    this.level = levelFrom(game.settings);
    this.match = new KarungMatch({
      rounds: parseRounds(game.settings.rounds),
      level: this.level,
      seed: Math.floor(Math.random() * 2 ** 31),
    });
    scene.trackLength = this.match.tuning.trackLength;
    scene.hopMs = this.match.tuning.hopMs;
    this.cpus = soloOpponents(game.players, SOLO_OPPONENTS);
    const skills = fieldSkills(cpuSkill(game.gameId), this.cpus.length);
    this.cpus.forEach((cpu, i) => {
      this.brains.set(cpu.id, new HopBrain(skills[i] ?? 0.5, this.level));
    });
  }

  start(): void {
    this.game.on('players', () => this.onPlayers());
    this.game.on('input', (input) => this.onInput(input));
    this.game.on('pause', (paused) => this.setHold('shell', paused));
    this.game.on('mirrors', (on) => {
      if (on) this.publishMirror(this.clock.now(), true);
    });
    this.phaser.events.on('hidden', () => this.setHold('hidden', true));
    this.phaser.events.on('visible', () => this.setHold('hidden', false));
    if (this.game.paused) this.setHold('shell', true);
    this.onPlayers();
    // The song starts with each countdown; play it now only if we are going to wait a while.
    if (this.match.connectedCount() < 2) this.game.music('karung');
    this.scene.onFrame = () => this.frame();
  }

  /* ------------------------------------------------------------------ SDK events */

  private setHold(reason: string, on: boolean): void {
    if (on) this.clock.hold(reason);
    else this.clock.release(reason);
    const paused = this.clock.paused;
    this.hud.setPaused(paused);
    if (paused) {
      this.phaser.pause();
    } else {
      this.phaser.resume();
      // The music kept playing during the pause: a countdown starts over on the beat.
      this.match.resync(this.clock.now(), this.game.now());
      if (this.match.phase === 'race') this.syncRing();
    }
    // No frames run while paused, so tell a far-away screen right here.
    this.publishMirror(this.clock.now(), true);
  }

  private onPlayers(): void {
    const all = this.game.allPlayers;
    this.updateTakeover(all);
    this.match.setPlayers(this.lineup(all));
    const present = new Set<number>();
    for (const p of all) {
      present.add(p.id);
      if (p.connected && !this.online.has(p.id)) {
        this.online.add(p.id);
        // (Re)connected: show them where we are right now.
        this.sendView(p.id, true);
      } else if (!p.connected) {
        this.online.delete(p.id);
      }
    }
    for (const id of this.online) if (!present.has(id)) this.online.delete(id);
    this.syncRoster();
    this.lastHud = Number.NEGATIVE_INFINITY;
  }

  private onInput(input: RelayedInput & { atMs: number }): void {
    if (this.ended) return;
    if (this.clock.paused) {
      this.match.absorb(input.from, input.taps);
      return;
    }
    this.applyTap(input.from, input.taps, input.atMs, this.clock.now(), this.game.now());
  }

  /** One tap frame, from a phone or a brain: the same rules, the same effects. */
  private applyTap(from: number, taps: number, atMs: number, t: number, server: number): void {
    const r = this.match.input(from, taps, atMs, t, server);
    const id = r.playerId;
    switch (r.kind) {
      case 'none':
        // First tap of a double hop: a computer racer adds the half-beat second tap.
        if (!Number.isNaN(r.leapDue)) this.brains.get(id)?.leap(r.leapDue);
        return;
      case 'stumble':
        this.onStumble(id, r.reason ?? 'mash', t);
        return;
      default: {
        this.scene.hop(id, r.kind, r.to);
        this.marks.hop(id, r.kind);
        if (t - this.lastJumpSfx >= JUMP_SFX_MS) {
          this.lastJumpSfx = t;
          this.game.sfx('jump');
        }
        const m = this.match.racer(id);
        if (r.kind === 'super') this.onSuper(id, t);
        else if (r.kind === 'leap') {
          this.fx.callout(id, STR.leapFloat, LEAP_COLOR);
          if (m) this.comment({ type: 'leap', name: m.name }, t);
        } else if (r.streak >= 6 && r.streak % 6 === 0) {
          if (m) this.comment({ type: 'streak', name: m.name, streak: r.streak }, t);
        }
        if (r.near) {
          if (t - this.lastNearFx >= NEAR_FX_MS) {
            this.lastNearFx = t;
            this.fx.callout(id, STR.nearFloat, NEAR_COLOR);
          }
          this.sendView(id, false);
        }
      }
    }
  }

  /** Down: mashing, tapping through a rest, or into a hole. The text says which. */
  private onStumble(id: number, reason: StumbleReason, t: number): void {
    const text = reason === 'hole' ? STR.fallFloat : reason === 'rest' ? STR.restFloat : STR.stumbleFloat;
    this.fx.stumble(id, this.match.rules.stumbleMs, text);
    this.marks.stumble(id);
    this.buzz(id, [90, 50, 160]);
    if (t - this.lastStumbleSfx >= STUMBLE_SFX_MS) {
      this.lastStumbleSfx = t;
      this.game.sfx('hit');
    }
    const m = this.match.racer(id);
    if (m) {
      const type = reason === 'hole' ? 'fall' : reason === 'rest' ? 'restHit' : 'stumble';
      this.comment({ type, name: m.name }, t);
    }
    this.sendView(id, false);
  }

  private onSuper(id: number, t: number): void {
    const m = this.match.racer(id);
    this.fx.superHop(id, m?.color ?? null);
    this.game.sfx('super');
    this.buzz(id, 40);
    if (m) this.comment({ type: 'super', name: m.name }, t);
  }

  /* ------------------------------------------------------------------ computer lanes */

  /** Players for the match: the room (dropped phones that a brain covers stay in), then opponents. */
  private lineup(all: readonly PlayerInfo[]): PlayerInfo[] {
    const people = all.map((p) => (this.takeover.has(p.id) ? { ...p, connected: true } : p));
    return this.cpus.length ? [...people, ...this.cpus] : people;
  }

  /** People taking part in this match (raced, or have a lane now). */
  private humans(): Racer[] {
    return this.match.all().filter((r) => !isCpu(r.id) && (r.lane !== null || r.races > 0));
  }

  private grid(): BeatChart {
    return this.match.tempo;
  }

  /** Start or stop covering dropped phones. Only once racing started and only with 2+ people. */
  private updateTakeover(all: readonly PlayerInfo[]): void {
    const present = new Set<number>();
    for (const p of all) {
      present.add(p.id);
      if (p.connected) {
        if (this.takeover.delete(p.id)) this.brains.delete(p.id);
        continue;
      }
      if (this.takeover.has(p.id) || !this.started || !this.match.racer(p.id)) continue;
      if (this.humans().length < 2) continue;
      const brain = new HopBrain(TAKEOVER_SKILL, this.level);
      const phase = this.match.phase;
      if (phase === 'countdown' || phase === 'race') brain.startRace(this.grid(), this.game.now());
      this.takeover.add(p.id);
      this.brains.set(p.id, brain);
    }
    for (const id of this.takeover) {
      if (present.has(id)) continue;
      this.takeover.delete(id);
      this.brains.delete(id);
    }
  }

  /** Feed the brains' taps for this frame into the match. */
  private driveBrains(t: number, server: number): void {
    const match = this.match;
    for (const [id, brain] of this.brains) {
      const r = match.racer(id);
      if (!r || r.lane === null || r.finishAt !== null) continue;
      for (const at of brain.update(server)) {
        if (this.ended || match.phase !== 'race' || r.finishAt !== null) break;
        this.applyTap(id, (Math.max(0, r.lastTaps) + 1) & 0xffff, at, t, server);
      }
    }
  }

  /** Shown as connected: a dropped phone keeps its marker even while a brain covers the lane. */
  private shownConnected(r: Racer): boolean {
    return r.connected && !this.takeover.has(r.id);
  }

  /** Vibrate a real, connected phone (never a computer lane or a dropped phone). */
  private buzz(id: number, pattern: number | number[]): void {
    if (this.online.has(id)) this.game.vibrate(id, pattern);
  }

  private finalResult(): GameResult {
    const result = buildResult(this.match);
    const ids = new Set(result.ranking.map((r) => r.playerId));
    const cpus = this.cpus.filter((c) => ids.has(c.id));
    return cpus.length ? { ...result, cpuPlayers: cpus } : result;
  }

  /** Teach the remembered skill how the lone player did, once per match. */
  private reportSolo(result: GameResult): void {
    if (this.reported || this.cpus.length === 0) return;
    const people = this.humans();
    if (people.length !== 1) return;
    const me = result.ranking.find((r) => r.playerId === people[0]!.id);
    if (!me) return;
    this.reported = true;
    const shared = result.ranking.filter((r) => r.rank === 1).length > 1;
    reportSoloResult(this.game.gameId, me.rank !== 1 ? 'lose' : shared ? 'draw' : 'win');
  }

  /* ------------------------------------------------------------------ frame */

  private frame(): void {
    if (this.ended) return;
    const t = this.clock.now();
    const server = this.game.now();
    const match = this.match;
    match.advance(t, server);
    let events = match.drainEvents();
    for (let i = 0; i < events.length; i++) this.onEvent(events[i]!, t, server);
    if (this.ended) return;
    if (match.phase === 'race' && this.brains.size > 0) {
      this.driveBrains(t, server);
      events = match.drainEvents();
      for (let i = 0; i < events.length; i++) this.onEvent(events[i]!, t, server);
      if (this.ended) return;
    }

    const phase = match.tempo.beatAt(server);
    this.scene.beatPhase = phase - Math.floor(phase);
    if (this.clicking && (match.phase === 'countdown' || match.phase === 'race')) this.click(server);

    if (match.phase === 'race') {
      if (t - this.lastViews >= VIEW_MS) {
        this.lastViews = t;
        this.sendViews(false);
      }
      if (t - this.lastComment >= COMMENT_MS) {
        this.lastComment = t;
        this.sampleCommentary(t);
      }
      if (t - this.lastRingSync >= RING_SYNC_MS) this.syncRing();
    }
    if (t - this.lastHud >= HUD_MS) {
      this.lastHud = t;
      this.hud.setState(this.hudState(t));
    }
    this.publishMirror(t, false);
  }

  private onEvent(e: MatchEvent, t: number, server: number): void {
    const match = this.match;
    this.lastHud = Number.NEGATIVE_INFINITY;
    this.lastMirror = Number.NEGATIVE_INFINITY;
    switch (e.type) {
      case 'roster':
        this.syncRoster();
        return;
      case 'waiting':
        this.game.music('karung');
        this.sendViews(true);
        return;
      case 'countdown':
        this.started = true;
        for (const brain of this.brains.values()) brain.startRace(this.grid());
        // Restart the song so its beat 0 lands on the race's beat 0 (anchor), or click the beats
        // of a race the song cannot follow.
        this.game.music(null);
        this.clicking = !onSongTempo(match.raceRules);
        this.clickBeat = Number.NEGATIVE_INFINITY;
        if (!this.clicking) this.game.music('karung');
        this.scene.setHoles(match.holes);
        this.finishers = 0;
        this.marks.newRace();
        this.syncRoster();
        this.scene.resetRace();
        this.commentator.resetRace();
        this.hud.syncRing(e.anchor, match.tempo.beatMsAt(0), server);
        this.lastRingSync = t;
        this.sendViews(true);
        return;
      case 'count':
        this.game.sfx('count');
        this.sendViews(true);
        return;
      case 'go':
        this.game.sfx('go');
        this.scene.go();
        this.syncRing();
        this.sendViews(true);
        this.comment(
          {
            type: 'start',
            race: e.race,
            final: match.isFinalRace() && match.totalRaces > 1,
            ...(e.race > 1 && match.act > 1 ? { bpm: e.bpm } : {}),
          },
          t,
        );
        return;
      case 'faster':
        // The ring follows the new tempo at once; phones got it a beat ahead.
        this.syncRing();
        this.sendViews(false);
        this.comment({ type: 'faster', bpm: e.bpm }, t);
        return;
      case 'fall':
        this.onStumble(e.id, 'hole', t);
        return;
      case 'finish': {
        this.finishers++;
        const first = this.finishers === 1;
        this.fx.finish(e.id, e.place, first);
        this.marks.finish(e.id, e.place);
        const m = match.racer(e.id);
        this.game.sfx(first ? 'win' : 'ding');
        this.buzz(e.id, first ? [60, 40, 60, 40, 160] : [60, 40, 120]);
        if (e.close) {
          this.scene.flash();
          this.marks.flash();
          this.game.sfx('reveal');
          this.comment({ type: 'photo' }, t);
        } else if (m) {
          this.comment({ type: 'finish', name: m.name, first }, t);
        }
        this.sendView(e.id, true);
        return;
      }
      case 'lastCall':
        this.game.sfx('tension');
        this.comment({ type: 'lastCall' }, t);
        return;
      case 'warning':
        this.game.sfx('tension');
        this.comment({ type: 'warning' }, t);
        return;
      case 'raceEnd': {
        this.game.sfx('whistle');
        // A clicked race: the song comes back for the standings.
        if (this.clicking) {
          this.clicking = false;
          this.game.music('karung');
        }
        window.setTimeout(() => this.game.sfx('cheer'), 350);
        this.scene.raceEnd(match.lastOrder);
        if (e.photo) this.scene.flash();
        for (const r of match.field()) this.buzz(r.id, r.place === 1 ? [70, 50, 140] : 200);
        const winner = e.winner === null ? null : match.racer(e.winner);
        this.comment({ type: 'raceEnd', name: winner?.name ?? null, race: e.race }, t);
        this.sendViews(true);
        return;
      }
      case 'standings':
        this.sendViews(true);
        return;
      case 'matchEnd':
        this.result = this.finalResult();
        this.reportSolo(this.result);
        this.game.sfx('win');
        celebrate();
        this.sendViews(true);
        return;
      case 'done':
        this.publishMirror(t, true);
        this.ended = true;
        this.game.end(this.result ?? this.finalResult());
        return;
    }
  }

  private comment(e: Parameters<Commentator['event']>[0], t: number): void {
    if (this.commentator.event(e, t)) this.hud.setTicker(this.commentator.current);
  }

  private sampleCommentary(t: number): void {
    const order = this.match
      .order()
      .filter((r) => r.connected)
      .map((r) => ({ id: r.id, name: r.name, dist: r.dist }));
    if (this.commentator.sample({ order }, t)) this.hud.setTicker(this.commentator.current);
  }

  private syncRing(): void {
    this.lastRingSync = this.clock.now();
    const server = this.game.now();
    const ring = this.match.tempo.ringAt(server);
    this.hud.syncRing(ring.start, ring.period, server);
  }

  /** Woodblock on every beat of a race off the song's tempo: high on bar starts, none on rests. */
  private click(server: number): void {
    const tempo = this.match.tempo;
    const beat = Math.floor(tempo.beatAt(server + CLICK_LEAD_MS));
    if (beat <= this.clickBeat) return;
    this.clickBeat = beat;
    if (beat < 0 || tempo.isRest(beat)) return;
    this.game.sfx((beat - tempo.goBeat) % 4 === 0 ? 'tick' : 'tock');
  }

  /* ------------------------------------------------------------------ phones */

  /** Only real, connected phones get views (never a computer lane or a dropped phone). */
  private sendViews(force: boolean): void {
    for (const id of this.online) this.sendView(id, force);
  }

  private sendView(id: number, force: boolean): void {
    if (!this.online.has(id)) return;
    const view = viewFor(this.match, id, this.game.now(), this.result);
    if (!view) return;
    const key = JSON.stringify(view);
    if (!force && this.sent.get(id) === key) return;
    this.sent.set(id, key);
    this.game.setView(id, view);
  }

  /* ------------------------------------------------------------------ world + HUD state */

  /** Racers on the track: the race field, or (before the first race) everyone connected. */
  private shownRacers(): Racer[] {
    const field = this.match.field();
    if (field.length > 0) return field;
    return this.match
      .all()
      .filter((r) => r.connected)
      .slice(0, this.match.tuning.maxRacers);
  }

  private syncRoster(): void {
    const entries: RosterEntry[] = this.shownRacers().map((r) => ({
      id: r.id,
      look: r.look,
      color: r.color,
      connected: this.shownConnected(r),
      dist: r.dist,
    }));
    this.scene.setRoster(entries);
  }

  private plates(): Plate[] {
    const list = this.shownRacers();
    const { centers, spacing } = this.scene.lanes;
    const order = this.match.phase === 'race' || this.match.phase === 'raceEnd' ? this.match.order() : [];
    const server = this.game.now();
    return list.map((r, i) => {
      const idx = order.findIndex((x) => x.id === r.id);
      const moved = r.dist > 0 || r.finishAt !== null;
      return {
        id: r.id,
        name: r.name,
        look: r.look,
        color: r.color,
        connected: this.shownConnected(r),
        place: this.match.phase === 'raceEnd' ? (r.place ?? 0) : idx >= 0 && moved ? idx + 1 : 0,
        streak: this.match.streakOf(r.id, server),
        finished: r.finishAt !== null,
        stumble: this.match.stumbling(r.id, server),
        ...plateBox(i, centers, spacing, this.hud.origin),
      };
    });
  }

  private boardRows(): BoardRow[] {
    const list = this.match.standings();
    let rank = 0;
    return list.map((r, i) => {
      const prev = list[i - 1];
      if (!prev || prev.points !== r.points || prev.wins !== r.wins) rank = i + 1;
      return {
        id: r.id,
        name: r.name,
        look: r.look,
        color: r.color,
        rank,
        racePlace: r.place,
        plus: r.racePoints,
        total: r.points,
      };
    });
  }

  private overlay(t: number): Overlay {
    const m = this.match;
    switch (m.phase) {
      case 'waiting':
        if (m.connectedCount() >= 2) return { kind: 'none' };
        return {
          kind: 'waiting',
          players: m
            .all()
            .filter((x) => x.connected)
            .map((x) => ({ id: x.id, look: x.look, color: x.color })),
        };
      case 'countdown':
        return { kind: 'count', value: Math.max(1, m.countValue), label: this.countLabel() };
      case 'race':
        return t - m.raceStartT < GO_OVERLAY_MS ? { kind: 'go' } : { kind: 'none' };
      case 'raceEnd': {
        const id = m.lastOrder[0];
        const w = id === undefined ? undefined : m.racer(id);
        if (!w || w.racePoints === 0) {
          return {
            kind: 'raceEnd',
            title: STR.notFinished,
            sub: STR.raceNoFinish(m.race),
            look: null,
            color: '#FFC928',
            photo: false,
          };
        }
        const time = m.finishTime(w);
        const second = m.lastOrder[1] === undefined ? undefined : m.racer(m.lastOrder[1]);
        let sub = time === null ? STR.raceNoFinish(m.race) : STR.raceWinnerSub(m.race, formatTime(time));
        if (m.lastPhoto && second?.finishAt != null && w.finishAt !== null) {
          sub = STR.photoGap(formatTime(second.finishAt - w.finishAt));
        }
        return {
          kind: 'raceEnd',
          title: STR.raceWinner(w.name),
          sub,
          look: w.look,
          color: w.color,
          photo: m.lastPhoto,
        };
      }
      case 'standings':
        return {
          kind: 'standings',
          eyebrow: STR.boardEyebrow(m.race, m.totalRaces),
          rows: this.boardRows(),
          next: m.isFinalRace()
            ? STR.boardLast
            : m.surpriseOf(m.race + 1) === 'dobel'
              ? STR.boardDouble
              : STR.boardNext(m.race + 1),
        };
      case 'matchEnd':
      case 'done': {
        const res = this.result ?? buildResult(m);
        const winners = res.ranking
          .filter((r) => r.rank === 1)
          .map((r) => m.racer(r.playerId))
          .filter((r): r is Racer => r !== undefined)
          .slice(0, 4)
          .map((r) => ({ id: r.id, look: r.look, color: r.color }));
        return { kind: 'matchEnd', title: res.title, sub: res.subtitle ?? '', winners };
      }
    }
  }

  /** Countdown label: the race, plus what got harder (faster tempo, the final race). */
  private countLabel(): string {
    const m = this.match;
    const bpm = m.tempo.bpmAt(m.raceStartServer);
    if (m.surprise === 'dobel') return STR.countDouble(m.race, m.totalRaces, bpm);
    if (m.race > 1 && m.isFinalRace()) return STR.countFinal(m.race, m.totalRaces, bpm);
    if (m.race > 1 && m.act > 1 && !onSongTempo(m.raceRules))
      return STR.countFaster(m.race, m.totalRaces, bpm);
    return STR.raceOf(m.race, m.totalRaces);
  }

  private hudState(t: number): HudState {
    const m = this.match;
    const racing = m.phase === 'race';
    const grace = m.graceLeft();
    const server = this.game.now();
    return {
      live: m.phase === 'countdown' || racing || m.phase === 'raceEnd' || m.phase === 'standings',
      raceLabel: racing
        ? STR.raceTempo(m.race, m.totalRaces, m.bpmAt(server))
        : STR.raceOf(m.race, m.totalRaces),
      timer: formatClock(m.elapsed()),
      grace: grace === null ? null : STR.graceLeft(Math.ceil(grace / 1000)),
      prompt: racing || m.phase === 'countdown',
      rest: racing && m.restNear(server, REST_AHEAD_BEATS),
      hint: m.race === 1 && (m.phase === 'countdown' || (racing && t - m.raceStartT < HINT_MS)),
      plates: this.plates(),
      overlay: this.overlay(t),
    };
  }

  /* ------------------------------------------------------------------ long-distance play */

  /** Beat grid for a far-away screen: beat 0 in the countdown, the current tempo step after. */
  private mirrorGrid(): { anchor: number; beatMs: number } {
    const m = this.match;
    if (m.phase !== 'race') return { anchor: m.anchor, beatMs: m.tempo.beatMsAt(0) };
    const ring = m.tempo.ringAt(this.game.now());
    return { anchor: ring.start, beatMs: ring.period };
  }

  /** The board for a far-away screen, throttled unless `now` is set. */
  private publishMirror(t: number, now: boolean): void {
    if (!this.game.mirrored) return;
    const m = this.match;
    if (!now && t - this.lastMirror < (m.phase === 'race' ? MIRROR_LIVE_MS : MIRROR_IDLE_MS)) return;
    this.lastMirror = t;
    this.game.publish(
      toMirror({
        server: this.game.now(),
        phase: m.phase,
        race: m.race,
        totalRaces: m.totalRaces,
        elapsed: m.elapsed(),
        grace: m.graceLeft(),
        ...this.mirrorGrid(),
        holes: m.holes,
        startAt: m.raceStartServer,
        trackLength: m.tuning.trackLength,
        hopMs: m.tuning.hopMs,
        stumbleMs: m.rules.stumbleMs,
        hud: this.hudState(t),
        dist: (id) => m.racer(id)?.dist ?? 0,
        marks: this.marks,
        lastOrder: m.lastOrder,
        ticker: this.commentator.current,
        held: this.clock.paused,
      }),
    );
  }
}
