/**
 * Main-screen DOM for Ular Tangga: the board (inline SVG), tokens, the turn panel with the dice,
 * the player list and the overlays (event card, duel, banners). Structure changes go through
 * signals; per-frame values (token positions, dice face, timers) are written straight to the DOM
 * by the driver, so nothing re-renders at 60 fps.
 */
import type { Fruit, Look } from '@hoorah/protocol';
import { signal } from '@preact/signals';
import { useMemo } from 'preact/hooks';
import { Avatar } from '../../shared/ui';
import { boardMarkup, diePips, FRAME, tokenMarkup } from './art';
import { type Board, crowdOffset, type Pt } from './board';
import { computeLayout, type Layout } from './layout';
import { type CardId, DUEL_BACK } from './logic';
import { CARD_TEXT, STR } from './strings';

export interface PlayerCard {
  id: number;
  name: string;
  fruit: Fruit;
  look: Look;
  color: string;
}

export interface HudPlayer extends PlayerCard {
  pos: number;
  rank: number;
  active: boolean;
  offline: boolean;
  shield: boolean;
  skip: boolean;
  /** Kartu rahasia held (the count only, never which). */
  cards: number;
}

export interface HudModel {
  size: number;
  round: number;
  maxRounds: number;
  lastRound: boolean;
  players: HudPlayer[];
  who: PlayerCard | null;
  extra: boolean;
  /** Label above the name (GILIRAN, JUARA...). */
  eyebrow: string;
  /** Shown instead of a name when nobody is up (waiting, a tie at the end). */
  empty: string;
  hint: string;
  /** Show the auto-roll timer ring. */
  timer: boolean;
  /** Two dice per roll (Seru, Gila). */
  twoDice: boolean;
}

export type Banner =
  | { kind: 'intro'; key: number; title: string; sub: string; first: string | null; rules: string }
  | { kind: 'last'; key: number; title: string; sub: string }
  | { kind: 'finale'; key: number; title: string; sub: string; winner: PlayerCard | null };

export interface CardModel {
  key: number;
  who: PlayerCard;
  id: CardId;
  /** A kartu rahasia played from the hand (not a kotak kejutan). */
  played?: boolean;
  /** Who the played card hits. */
  target?: PlayerCard | null;
}

export interface DuelModel {
  key: number;
  a: PlayerCard;
  b: PlayerCard;
  tapsA: number;
  tapsB: number;
  stage: 'intro' | 'live' | 'result';
  winner: number | null;
}

export interface Shout {
  id: number;
  /** Board px. */
  x: number;
  y: number;
  text: string;
  sub: string;
  tone: 'good' | 'bad' | 'info';
  until: number;
}

export interface Bubble {
  id: number;
  who: PlayerCard;
  text: string;
  tone: 'cheer' | 'boo' | 'rematch';
  until: number;
}

const RING_R = 20;
const RING_LEN = 2 * Math.PI * RING_R;

/** One token for one frame: where its pose puts it, and the square it rests on. */
export interface TokenFrame {
  id: number;
  /** Cell units. */
  p: Pt;
  lift: number;
  moving: boolean;
  /** Square it rests on (resting tokens on one square share it). */
  sq: number;
}

interface TokenState {
  /** Smoothed crowd offset (cell units). */
  ox: number;
  oy: number;
  /** Last written transform, to skip identical writes. */
  css: string;
  z: number;
  active: boolean | null;
}

export class HudStore {
  readonly layout = signal<Layout>(computeLayout(50, 1280, 720));
  readonly model = signal<HudModel>({
    size: 50,
    round: 0,
    maxRounds: 0,
    lastRound: false,
    players: [],
    who: null,
    extra: false,
    eyebrow: '',
    empty: '',
    hint: '',
    timer: false,
    twoDice: false,
  });
  readonly banner = signal<Banner | null>(null);
  readonly card = signal<CardModel | null>(null);
  readonly duel = signal<DuelModel | null>(null);
  readonly shouts = signal<Shout[]>([]);
  readonly bubbles = signal<Bubble[]>([]);
  readonly paused = signal(false);

  readonly tokens = new Map<number, HTMLDivElement>();
  /** The dice elements (the second only with two dice). */
  readonly dies: (HTMLDivElement | null)[] = [null, null];
  readonly pips: (SVGGElement | null)[] = [null, null];
  ring: SVGCircleElement | null = null;
  ringText: HTMLSpanElement | null = null;
  duelBar: HTMLDivElement | null = null;
  duelCount: HTMLDivElement | null = null;

  private readonly tokenState = new Map<number, TokenState>();
  private faces = [-1, -1];
  private rolls: (boolean | null)[] = [null, null];
  private dims: (boolean | null)[] = [null, null];
  private ringFrac = -1;
  private ringSecs = -1;
  private duelFrac = -1;
  private duelText = '';

  constructor(readonly board: Board) {}

  /** Rewrite every token transform on the next paint (after a layout change). */
  resetTokens(): void {
    for (const t of this.tokenState.values()) t.css = '';
  }

  /**
   * Writes the tokens for one frame: moving ones follow their pose (lifted, a bit bigger),
   * resting ones fan out over a shared square. `cell` is the layout's square size in px.
   */
  paintTokens(cell: number, frames: readonly TokenFrame[], active: number | null): void {
    const size = Math.round(cell * 0.66);
    const resting = new Map<number, number[]>();
    for (const f of frames) {
      if (f.moving) continue;
      const list = resting.get(f.sq);
      if (list) list.push(f.id);
      else resting.set(f.sq, [f.id]);
    }
    for (const f of frames) {
      const el = this.tokens.get(f.id);
      if (!el) continue;
      let st = this.tokenState.get(f.id);
      if (!st) {
        st = { ox: 0, oy: 0, css: '', z: 0, active: null };
        this.tokenState.set(f.id, st);
      }
      let tx = 0;
      let ty = 0;
      const list = f.moving ? null : resting.get(f.sq)!;
      if (list) {
        const o = crowdOffset(list.indexOf(f.id), list.length);
        tx = o.x;
        ty = o.y;
      }
      st.ox += (tx - st.ox) * 0.2;
      st.oy += (ty - st.oy) * 0.2;
      const crowd = list?.length ?? 1;
      const scale = f.moving ? 1.12 : crowd >= 4 ? 0.64 : crowd > 1 ? 0.78 : 1;
      const x = FRAME + (f.p.x + st.ox) * cell - size / 2;
      const y = FRAME + (f.p.y + st.oy - f.lift) * cell - size / 2;
      const css = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) scale(${scale})`;
      if (css !== st.css) {
        st.css = css;
        el.style.transform = css;
      }
      const z = f.moving ? 1000 : Math.round(y);
      if (z !== st.z) {
        st.z = z;
        el.style.zIndex = String(z);
      }
      const isActive = f.id === active;
      if (isActive !== st.active) {
        st.active = isActive;
        el.classList.toggle('is-active', isActive);
      }
    }
  }

  /** face 0 = blank die ("?"). */
  setDie(face: number, rolling: boolean): void {
    this.setDice([face], rolling, null);
  }

  /** One face per die (0 = blank); with two dice `pick` = the die walked with (the other fades). */
  setDice(faces: readonly number[], rolling: boolean, pick: number | null): void {
    for (let i = 0; i < this.dies.length; i++) {
      const die = this.dies[i];
      const pips = this.pips[i];
      const face = faces[i] ?? 0;
      if (pips && face !== this.faces[i]) {
        this.faces[i] = face;
        pips.innerHTML = face > 0 ? diePips(face) : '';
        die?.classList.toggle('is-blank', face === 0);
      }
      if (die && rolling !== this.rolls[i]) {
        this.rolls[i] = rolling;
        die.classList.toggle('is-rolling', rolling);
      }
      const dim = pick !== null && pick !== i;
      if (die && dim !== this.dims[i]) {
        this.dims[i] = dim;
        die.classList.toggle('is-dim', dim);
      }
    }
  }

  setRing(frac: number, secs: number): void {
    const f = Math.round(frac * 200) / 200;
    if (this.ring && f !== this.ringFrac) {
      this.ringFrac = f;
      this.ring.style.strokeDashoffset = String(RING_LEN * (1 - f));
    }
    if (this.ringText && secs !== this.ringSecs) {
      this.ringSecs = secs;
      this.ringText.textContent = String(secs);
      this.ringText.parentElement?.classList.toggle('is-urgent', secs <= 3);
    }
  }

  setDuelClock(frac: number, text: string): void {
    const f = Math.round(frac * 400) / 400;
    if (this.duelBar && f !== this.duelFrac) {
      this.duelFrac = f;
      this.duelBar.style.transform = `scaleX(${f})`;
    }
    if (this.duelCount && text !== this.duelText) {
      this.duelText = text;
      this.duelCount.textContent = text;
    }
  }

  /** Forget cached DOM values after a remount. */
  resetFrame(): void {
    this.faces = [-1, -1];
    this.rolls = [null, null];
    this.dims = [null, null];
    this.ringFrac = -1;
    this.ringSecs = -1;
    this.duelFrac = -1;
    this.duelText = '';
  }

  addShout(s: Shout): void {
    this.shouts.value = [...this.shouts.value.slice(-3), s];
  }

  addBubble(b: Bubble): void {
    this.bubbles.value = [...this.bubbles.value.slice(-5), b];
  }

  expire(now: number): void {
    if (this.shouts.value.some((s) => s.until <= now))
      this.shouts.value = this.shouts.value.filter((s) => s.until > now);
    if (this.bubbles.value.some((b) => b.until <= now))
      this.bubbles.value = this.bubbles.value.filter((b) => b.until > now);
  }
}

/* ------------------------------------------------------------------ pieces */

function BoardArt({ board, cell }: { board: Board; cell: number }) {
  const markup = useMemo(() => boardMarkup(board, cell), [board, cell]);
  const w = cell * board.cols + 2 * FRAME;
  const h = cell * board.rows + 2 * FRAME;
  return (
    <svg
      class="ul-board-art"
      width={w}
      height={h}
      viewBox={`0 0 ${w} ${h}`}
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: markup }}
    />
  );
}

function Tokens({ store, cell }: { store: HudStore; cell: number }) {
  const players = store.model.value.players;
  const size = Math.round(cell * 0.66);
  return (
    <div class="ul-tokens">
      {players.map((p) => (
        <div
          key={p.id}
          class="ul-token"
          style={{ width: size, height: size }}
          ref={(el) => {
            if (el) store.tokens.set(p.id, el);
            else store.tokens.delete(p.id);
          }}
        >
          <svg
            width={size}
            height={size}
            viewBox="0 0 64 64"
            aria-hidden="true"
            dangerouslySetInnerHTML={{ __html: tokenMarkup(p.look, p.color, `ul-tok-${p.id}`) }}
          />
        </div>
      ))}
    </div>
  );
}

function Shouts({ store }: { store: HudStore }) {
  return (
    <div class="ul-shouts">
      {store.shouts.value.map((s) => (
        <div key={s.id} class={`ul-shout is-${s.tone}`} style={{ left: s.x, top: s.y }}>
          <div class="display outline-text ul-shout-text">{s.text}</div>
          {s.sub && <div class="ul-shout-sub">{s.sub}</div>}
        </div>
      ))}
    </div>
  );
}

function CardOverlay({ store }: { store: HudStore }) {
  const c = store.card.value;
  if (!c) return null;
  const t = CARD_TEXT[c.id];
  return (
    <div class="ul-overlay">
      <div key={c.key} class={`ul-card ${t.good ? 'is-good' : 'is-bad'}${c.played ? ' is-played' : ''}`}>
        <div class="ul-card-eyebrow">{c.played ? STR.playedEyebrow : STR.cardEyebrow}</div>
        <div class="ul-card-who">
          <Avatar look={c.who.look} ring={c.who.color} size={40} />
          <span>{c.who.name}</span>
        </div>
        <div class="display ul-card-title">{t.title}</div>
        <div class="ul-card-text">{t.text}</div>
        <div class="display ul-card-effect">{t.effect}</div>
        {c.target && (
          <div class="ul-card-who ul-card-target">
            <Avatar look={c.target.look} ring={c.target.color} size={34} face="sad" />
            <span>{STR.playedTarget(c.target.name)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function DuelSide({ p, taps, state }: { p: PlayerCard; taps: number; state: 'win' | 'lose' | '' }) {
  return (
    <div class={`ul-duel-side ${state ? `is-${state}` : ''}`}>
      <Avatar
        look={p.look}
        ring={p.color}
        size={104}
        face={state === 'win' ? 'wow' : state === 'lose' ? 'sad' : 'effort'}
      />
      <div class="ul-duel-name">{p.name}</div>
      <div class="display ul-duel-taps">{taps}</div>
    </div>
  );
}

function DuelOverlay({ store }: { store: HudStore }) {
  const d = store.duel.value;
  if (!d) return null;
  const done = d.stage === 'result';
  const sa = done && d.winner !== null ? (d.winner === d.a.id ? 'win' : 'lose') : '';
  const sb = done && d.winner !== null ? (d.winner === d.b.id ? 'win' : 'lose') : '';
  const total = Math.max(1, d.tapsA + d.tapsB);
  const winner = d.winner === d.a.id ? d.a : d.winner === d.b.id ? d.b : null;
  return (
    <div class="ul-overlay">
      <div key={d.key} class={`ul-duel is-${d.stage}`}>
        <div class="display outline-text ul-duel-title">{STR.duelTitle}</div>
        <div class="ul-duel-row">
          <DuelSide p={d.a} taps={d.tapsA} state={sa} />
          <div
            class="display ul-duel-mid"
            ref={(el) => {
              store.duelCount = el;
              store.resetFrame();
            }}
          >
            VS
          </div>
          <DuelSide p={d.b} taps={d.tapsB} state={sb} />
        </div>
        <div class="ul-duel-tug">
          <i style={{ width: `${(d.tapsA / total) * 100}%`, background: d.a.color }} />
          <i style={{ width: `${(d.tapsB / total) * 100}%`, background: d.b.color }} />
        </div>
        <div class="ul-duel-clock">
          <div
            class="ul-duel-clock-fill"
            ref={(el) => {
              store.duelBar = el;
              store.resetFrame();
            }}
          />
        </div>
        <div class="ul-duel-sub">
          {done
            ? winner
              ? STR.duelWin(winner.name)
              : STR.duelTie
            : `${STR.duelSub} ${STR.duelLoserBack(DUEL_BACK)}.`}
        </div>
      </div>
    </div>
  );
}

function Die({ store, index }: { store: HudStore; index: number }) {
  return (
    <div
      class="ul-die is-blank"
      ref={(el) => {
        store.dies[index] = el;
        store.resetFrame();
      }}
    >
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <rect x="4" y="4" width="92" height="92" rx="20" fill="#FFFFFF" stroke="#111214" stroke-width="5" />
        <text x="50" y="68" text-anchor="middle" class="ul-die-q">
          ?
        </text>
        <g
          fill="#E2543A"
          ref={(el) => {
            store.pips[index] = el;
            store.resetFrame();
          }}
        />
      </svg>
    </div>
  );
}

function TurnPanel({ store }: { store: HudStore }) {
  const m = store.model.value;
  const L = store.layout.value;
  const r = L.turn;
  const who = m.who;
  return (
    <div class={`ul-turn is-${L.mode}`} style={{ left: r.x, top: r.y, width: r.w, height: r.h }}>
      <div class="ul-brand">
        <div class="display outline-text ul-logo">{STR.logo}</div>
        <div class="ul-chips">
          <span>{STR.boardLabel(m.size)}</span>
          {m.round > 0 && (
            <span class={m.lastRound ? 'is-last' : ''}>
              {m.lastRound ? STR.lastRound : STR.round(m.round, m.maxRounds)}
            </span>
          )}
        </div>
      </div>
      <div class="ul-who">
        <div class="ul-eyebrow">{m.eyebrow}</div>
        {who ? (
          <div class="ul-who-row" key={who.id}>
            <Avatar look={who.look} ring={who.color} size={L.mode === 'side' ? 72 : 64} face="effort" />
            <div class="display ul-who-name">{who.name}</div>
          </div>
        ) : (
          <div class="ul-who-row">
            <div class="display ul-who-name">{m.empty}</div>
          </div>
        )}
        <div class="ul-hint">{m.hint}</div>
      </div>
      <div class={`ul-dice-box${m.twoDice ? ' is-pair' : ''}`}>
        <div class="ul-dice">
          <Die store={store} index={0} />
          {m.twoDice && <Die store={store} index={1} />}
        </div>
        <div class={`ul-timer ${m.timer ? '' : 'is-hidden'}`}>
          <svg viewBox="0 0 48 48" aria-hidden="true">
            <circle cx="24" cy="24" r={RING_R} class="ul-timer-track" />
            <circle
              cx="24"
              cy="24"
              r={RING_R}
              class="ul-timer-arc"
              style={{ strokeDasharray: RING_LEN }}
              ref={(el) => {
                store.ring = el;
                store.resetFrame();
              }}
            />
          </svg>
          <span
            ref={(el) => {
              store.ringText = el;
              store.resetFrame();
            }}
          />
        </div>
      </div>
    </div>
  );
}

function PlayersPanel({ store }: { store: HudStore }) {
  const m = store.model.value;
  const r = store.layout.value.players;
  const n = Math.max(4, m.players.length);
  const rowH = Math.min(104, Math.floor((r.h - (n - 1) * 10) / n));
  const compact = rowH < 84;
  return (
    <div
      class={`ul-players ${compact ? 'is-compact' : ''}`}
      style={{ left: r.x, top: r.y, width: r.w, height: r.h }}
    >
      {m.players.map((p) => (
        <div
          key={p.id}
          class={`ul-prow ${p.active ? 'is-active' : ''} ${p.offline ? 'is-offline' : ''}`}
          style={{ height: rowH, ['--pc' as string]: p.color }}
        >
          <span class={`ul-rank r${p.rank}`}>{p.rank}</span>
          <Avatar
            look={p.look}
            ring={p.color}
            size={compact ? 42 : 50}
            face={p.active ? 'effort' : 'happy'}
          />
          <div class="ul-pinfo">
            <div class="ul-pname">{p.name}</div>
            <div class="ul-psub">
              <span>{p.offline ? STR.offline : p.pos === m.size ? STR.finishSquare : STR.square(p.pos)}</span>
              {p.shield && <span class="ul-badge is-shield">{STR.badgeShield}</span>}
              {p.skip && <span class="ul-badge is-skip">{STR.badgeSkip}</span>}
              {p.cards > 0 && <span class="ul-badge is-cards">{STR.badgeCards(p.cards)}</span>}
            </div>
            <div class="ul-pbar">
              <i style={{ width: `${Math.round((p.pos / m.size) * 100)}%` }} />
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function Bubbles({ store }: { store: HudStore }) {
  const L = store.layout.value;
  const m = store.model.value;
  const n = Math.max(4, m.players.length);
  const rowH = Math.min(104, Math.floor((L.players.h - (n - 1) * 10) / n));
  return (
    <>
      {store.bubbles.value.map((b) => {
        const i = Math.max(
          0,
          m.players.findIndex((p) => p.id === b.who.id),
        );
        return (
          <div
            key={b.id}
            class={`ul-bubble is-${b.tone}`}
            style={{ left: L.players.x - 14, top: L.players.y + i * (rowH + 10) + rowH / 2 }}
          >
            {b.text}
          </div>
        );
      })}
    </>
  );
}

function BannerView({ store }: { store: HudStore }) {
  const b = store.banner.value;
  if (!b) return null;
  if (b.kind === 'last') {
    return (
      <div class="ul-banner is-last" key={b.key}>
        <div class="display outline-text ul-banner-title">{b.title}</div>
        <div class="ul-banner-sub">{b.sub}</div>
      </div>
    );
  }
  return (
    <div class="ul-banner-wrap">
      <div class={`ul-banner is-${b.kind}`} key={b.key}>
        {b.kind === 'finale' && b.winner && (
          <Avatar look={b.winner.look} ring={b.winner.color} size={140} face="wow" class="ul-banner-avatar" />
        )}
        <div class="display outline-text ul-banner-title">{b.title}</div>
        <div class="ul-banner-sub">{b.sub}</div>
        {b.kind === 'intro' && b.first && <div class="ul-banner-first">{b.first}</div>}
        {b.kind === 'intro' && <div class="ul-banner-rules">{b.rules}</div>}
      </div>
    </div>
  );
}

export function Hud({ store }: { store: HudStore }) {
  const L = store.layout.value;
  const b = L.board;
  return (
    <div class={`ul-hud ${store.paused.value ? 'is-paused' : ''}`}>
      <div class="ul-board" style={{ left: b.x, top: b.y, width: b.w, height: b.h }}>
        <BoardArt board={store.board} cell={L.cell} />
        <Tokens store={store} cell={L.cell} />
        <Shouts store={store} />
        <CardOverlay store={store} />
        <DuelOverlay store={store} />
      </div>
      <TurnPanel store={store} />
      <PlayersPanel store={store} />
      <Bubbles store={store} />
      <BannerView store={store} />
    </div>
  );
}
