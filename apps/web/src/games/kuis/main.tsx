/**
 * Kuis Nusantara entry: connects to the Hoorah shell, mounts the TV stage, and drives the pure
 * match logic from SDK events and a frame loop. Side effects (sound, vibration, confetti, phone
 * views) all happen here, in response to logic events.
 */

import type { ControllerToGame } from '@hoorah/protocol';
import { connect, type HoorahGame } from '@hoorah/sdk';
import { effect, type ReadonlySignal, signal } from '@preact/signals';
import { render } from 'preact';
import type { Sfx } from '../../shared/audio';
import { celebrate, confetti } from '../../shared/confetti';
import { levelFrom } from '../common/level';
import { readRecord, submitRecord } from '../common/records';
import { fontsReady, mountStage } from '../common/stage';
import { backdropUrl } from './backdrop';
import {
  buildResult,
  type KuisEvent,
  KuisMatch,
  type PlayerPresence,
  type RoundOutcome,
  rulesFor,
  type SoloRecord,
  soloRecord,
} from './logic';
import { applyMirror, type KuisMirror, MirrorScene, toMirror } from './mirror';
import { STR } from './strings';
import { FrameBus, KuisTv, type SeatInfo, type StageSize, type TvModel } from './tv';
import { betFromAction, optionIndex, viewFor } from './views';
import './kuis.css';

const DEFAULT_ROUNDS = 10;
/** Key for the solo records (PRD 6.4); the variant is the number of questions and the level. */
const GAME_ID = 'kuis';
/** Questions asked on this screen lately, oldest first, so the next sessions draw fresh ones. */
const RECENT_KEY = 'hoorah:kuis:recent';
/** About 30 games of 10: well under the bank size, so a session always finds fresh questions. */
const RECENT_MAX = 300;
/** Logic keeps ticking even if rAF is throttled (e.g. the TV tab loses focus). */
const FALLBACK_TICK_MS = 250;

function roundsFrom(settings: HoorahGame['settings']): number {
  const raw = Number(settings.rounds);
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : DEFAULT_ROUNDS;
}

/** Records per question count and level: a Gila score is not comparable with a Santai one. */
function recordVariant(match: KuisMatch): string {
  return `${match.total}-${match.level}`;
}

function presenceOf(game: HoorahGame): PlayerPresence[] {
  return game.allPlayers.map((p) => ({ id: p.id, connected: p.connected }));
}

function randomSeed(): number {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] ?? Date.now();
}

function loadRecent(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function saveRecent(recent: string[], asked: string[]): void {
  try {
    const next = [...recent.filter((id) => !asked.includes(id)), ...asked].slice(-RECENT_MAX);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    // Storage blocked: the next game just draws from the whole bank.
  }
}

/** Confetti from the fastest correct player's podium. */
function burstAt(playerId: number): void {
  const el = document.querySelector<HTMLElement>(`[data-pid="${playerId}"]`);
  if (!el) return;
  const r = el.getBoundingClientRect();
  confetti({
    x: (r.left + r.width / 2) / window.innerWidth,
    y: r.top / window.innerHeight,
    count: 70,
    spread: 0.7,
    power: 0.75,
  });
}

class KuisDriver implements TvModel {
  readonly version = signal(0);
  readonly waiting = signal(false);
  readonly frame = new FrameBus();
  /** Last view JSON sent per player, so only changes go over the wire. */
  private readonly lastSent = new Map<number, string>();
  private connected = new Set<number>();
  private shellPaused: boolean;
  private ended = false;
  private raf = 0;
  private interval = 0;
  readonly recordBefore: number | null;
  record: SoloRecord | null = null;

  constructor(
    private readonly game: HoorahGame,
    readonly match: KuisMatch,
  ) {
    this.recordBefore = readRecord(GAME_ID, recordVariant(match));
    this.shellPaused = game.paused;
    this.connected = new Set(game.players.map((p) => p.id));
    game.on('players', () => this.onPlayers());
    game.on('action', (from, action) => this.onAction(from, action));
    game.on('pause', (paused) => {
      this.shellPaused = paused;
      this.updateHold();
    });
    this.updateHold();
  }

  info = (id: number) => this.game.player(id);

  start(): void {
    const loop = () => {
      this.step();
      if (!this.ended) this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
    this.interval = window.setInterval(() => this.step(), FALLBACK_TICK_MS);
    this.syncViews();
  }

  private step(): void {
    const now = this.game.now();
    const events = this.match.tick(now);
    if (events.length) this.handle(events);
    this.frame.emit(now);
  }

  private sfx(name: Sfx, delayMs = 0): void {
    if (delayMs > 0) window.setTimeout(() => this.game.sfx(name), delayMs);
    else this.game.sfx(name);
  }

  private handle(events: KuisEvent[]): void {
    for (const e of events) {
      switch (e.type) {
        case 'phase':
          if (e.phase === 'intro') {
            const banner = this.match.banner;
            this.sfx(banner === 'final' ? 'gong' : banner || this.match.surprise ? 'round' : 'reveal');
          } else if (e.phase === 'bet') this.sfx('tension');
          else if (e.phase === 'question') this.sfx('tick');
          else if (e.phase === 'final') {
            this.submitSolo();
            this.sfx(this.record?.isNew ? 'super' : 'win');
            window.setTimeout(celebrate, 250);
          } else if (e.phase === 'ended') this.finish();
          break;
        case 'locked':
        case 'betLocked':
          this.sfx('select');
          break;
        case 'cue':
          if (e.secondsLeft === 5) this.sfx('tension');
          this.sfx('count');
          break;
        case 'reveal':
          this.onReveal(e.outcomes, e.fastestCorrect);
          break;
      }
    }
    this.version.value++;
    this.syncViews();
  }

  private onReveal(outcomes: RoundOutcome[], fastest: number | null): void {
    const anyCorrect = outcomes.some((o) => o.score.correct);
    this.sfx(anyCorrect ? 'correct' : 'wrong');
    for (const o of outcomes) {
      if (!this.connected.has(o.playerId)) continue;
      this.game.vibrate(o.playerId, o.score.correct ? 30 : [60, 40, 60]);
    }
    if (outcomes.some((o) => o.score.correct && o.score.bet === 3)) this.sfx('super', 550);
    else if (outcomes.length >= 2 && outcomes.every((o) => o.score.correct)) this.sfx('cheer', 550);
    if (fastest !== null) window.setTimeout(() => burstAt(fastest), 480);
  }

  /** A solo match stores its score once, when the final card goes up (PRD 6.4). */
  private submitSolo(): void {
    if (this.record || !this.match.solo) return;
    const me = this.match.roster[0];
    if (!me) return;
    const r = submitRecord(GAME_ID, recordVariant(this.match), me.score);
    this.record = soloRecord(r, me.score);
  }

  private finish(): void {
    if (this.ended) return;
    this.ended = true;
    cancelAnimationFrame(this.raf);
    window.clearInterval(this.interval);
    this.submitSolo();
    this.game.end(buildResult(this.match, (id) => this.game.player(id)?.name ?? 'Pemain', this.record));
  }

  private onPlayers(): void {
    const now = this.game.now();
    this.match.syncPlayers(presenceOf(this.game), now);
    const nowConnected = new Set(this.game.players.map((p) => p.id));
    // Anyone who (re)connects or drops gets their current view re-sent next time.
    for (const id of nowConnected) if (!this.connected.has(id)) this.lastSent.delete(id);
    for (const id of this.connected) if (!nowConnected.has(id)) this.lastSent.delete(id);
    this.connected = nowConnected;
    this.updateHold();
    this.version.value++;
    this.syncViews();
  }

  private onAction(from: number, action: ControllerToGame): void {
    if (action.k !== 'action') return;
    if (this.match.phase === 'bet') {
      const bet = betFromAction(action.value) ?? betFromAction(action.id);
      const placed = bet === null ? [] : this.match.placeBet(from, bet, this.game.now());
      if (placed.length) this.handle(placed);
      else {
        this.lastSent.delete(from);
        this.syncViews();
      }
      return;
    }
    let idx = optionIndex(action.id);
    if (idx < 0) idx = optionIndex(action.value);
    if (idx < 0) return;
    const events = this.match.answer(from, idx, action.at, this.game.now());
    if (events.length) {
      this.handle(events);
    } else {
      // Rejected (late, duplicate, wrong phase): make sure the phone shows the real state.
      this.lastSent.delete(from);
      this.syncViews();
    }
  }

  /** Hold the match while the shell is paused or nobody is connected. */
  private updateHold(): void {
    const late = this.match.phase === 'final' || this.match.phase === 'ended';
    const nobody = this.game.players.length === 0 && !late;
    this.waiting.value = nobody;
    const hold = this.shellPaused || nobody;
    if (hold === this.match.held) return;
    this.match.setHeld(hold, this.game.now());
    this.version.value++;
    if (!hold) this.syncViews();
  }

  /** Send each connected phone its view if it changed. Skipped while held (deadlines move). */
  private syncViews(): void {
    if (this.match.held) return;
    const now = this.game.now();
    for (const p of this.game.players) {
      const view = viewFor(this.match, p.id, now, this.record);
      if (!view) continue;
      const key = JSON.stringify(view);
      if (this.lastSent.get(p.id) === key) continue;
      this.lastSent.set(p.id, key);
      this.game.setView(p.id, view);
    }
  }
}

async function preloadStage(size: StageSize): Promise<void> {
  try {
    const img = new Image();
    img.src = backdropUrl(size.w, size.h);
    await img.decode();
  } catch {
    // The <img> still renders; this only avoids a first-frame flash.
  }
}

async function boot(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) return;
  let game: HoorahGame;
  try {
    game = await connect();
  } catch {
    const { stage } = mountStage(root);
    render(<div class="kz-noshell">{STR.noShell}</div>, stage);
    return;
  }
  const { stage, width, height, onResize } = mountStage(root);
  const size = signal<StageSize>({ w: width(), h: height() });
  onResize((h, w) => {
    size.value = { w, h };
  });
  await Promise.all([fontsReady(), preloadStage(size.value)]);
  if (game.isMirror) {
    bootMirror(game, stage, size);
    return;
  }
  const recent = loadRecent();
  const match = new KuisMatch({
    seed: randomSeed(),
    rounds: roundsFrom(game.settings),
    rules: rulesFor(levelFrom(game.settings)),
    now: game.now(),
    players: presenceOf(game),
    recent: new Set(recent),
  });
  saveRecent(
    recent,
    match.questions.map((q) => q.id),
  );
  const driver = new KuisDriver(game, match);
  // Dev-only hook for local harnesses and e2e tests (reads the answer key, never in builds).
  if (import.meta.env.DEV) (window as unknown as { __kuis?: KuisMatch }).__kuis = match;
  render(<KuisTv model={driver} size={size} />, stage);
  game.ready();
  game.music('kuis');
  driver.start();
  publishMirror(game, driver);
}

/** Host's screen: send the display state to far-away screens on every stage change. */
function publishMirror(game: HoorahGame, driver: KuisDriver): void {
  const send = () => {
    if (!game.mirrored) return;
    game.publish(
      toMirror(driver.match, game.now(), driver.match.held, {
        players: game.allPlayers,
        waiting: driver.waiting.peek(),
        recordBefore: driver.recordBefore,
        record: driver.record,
      }),
    );
  };
  effect(() => {
    void driver.version.value;
    void driver.waiting.value;
    send();
  });
  game.on('mirrors', (on) => {
    if (on) send();
  });
}

/** Far-away screen: the stage model fed by the Host's published states (no rules, no phones). */
class MirrorModel implements TvModel {
  readonly version = signal(0);
  readonly waiting = signal(false);
  readonly frame = new FrameBus();

  constructor(readonly match: MirrorScene) {}

  get recordBefore(): number | null {
    return this.match.current.rb;
  }

  get record(): SoloRecord | null {
    return this.match.current.rec;
  }

  info = (id: number): SeatInfo | undefined => this.match.info(id);

  apply(next: KuisMirror, now: number): void {
    const prev = this.match.current;
    this.match.set(next, now);
    this.waiting.value = next.wait;
    this.version.value++;
    const newPhase = prev.ph !== next.ph || prev.r !== next.r;
    if (!newPhase) return;
    // The same flourishes the Host's driver fires on these phase changes.
    if (next.ph === 'reveal' && next.fc !== null) {
      const fastest = next.fc;
      window.setTimeout(() => burstAt(fastest), 480);
    } else if (next.ph === 'final') {
      window.setTimeout(celebrate, 250);
    }
  }
}

function bootMirror(game: HoorahGame, stage: HTMLElement, size: ReadonlySignal<StageSize>): void {
  let model: MirrorModel | null = null;
  game.on('mirror', (raw) => {
    const state = applyMirror(raw);
    if (!state) return;
    const now = game.now();
    if (model) {
      model.apply(state, now);
      return;
    }
    const scene = new MirrorScene(state);
    if (game.paused) scene.setLocalPause(true, now);
    const created = new MirrorModel(scene);
    created.waiting.value = state.wait;
    model = created;
    game.on('pause', (paused) => scene.setLocalPause(paused, game.now()));
    render(<KuisTv model={created} size={size} />, stage);
    const loop = () => {
      created.frame.emit(game.now());
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    window.setInterval(() => created.frame.emit(game.now()), FALLBACK_TICK_MS);
  });
  // Backdrop only until the Host's first state arrives.
  const { w, h } = size.value;
  render(
    <div class="kz-root">
      <img class="kz-bg" src={backdropUrl(w, h)} alt="" width={w} height={h} draggable={false} />
    </div>,
    stage,
  );
  game.ready();
}

void boot();
