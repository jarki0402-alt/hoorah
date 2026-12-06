/**
 * Main-screen view: the board with its pawn layer in the middle, the turn card with the dice on
 * the left, the colours on the right. Stage px; the stage is 1280x720 on 16:9 and grows wider
 * or taller on other screens, the board stays centred and the panels follow it.
 */
import type { Signal } from '@preact/signals';
import { useEffect, useMemo, useState } from 'preact/hooks';
import { Avatar } from '../../shared/ui';
import { boardSvg, pawnSvg, VIEW, VIEW_PAD } from './board-art';
import { SWATCH } from './colors';
import { geometryFor, layoutPawns } from './geometry';
import { BASE, boardFor, type ColorId, JUMP_STEPS, powerSquares } from './logic';
import { type Banner, type HudModel, type LudoStore, RING_LEN, RING_R, type SeatCard } from './store';
import { STR } from './strings';

export interface StageSize {
  w: number;
  h: number;
}

const PANEL_W = 264;
const EDGE = 24;

export interface Layout {
  s: number;
  left: number;
  top: number;
  /** Tall screens (4:3 tablets): one panel column on the right, the board grows. */
  tall: boolean;
}

export function boardLayout(size: StageSize): Layout {
  const wide = Math.floor(Math.min(size.h - 40, size.w - 2 * (PANEL_W + EDGE * 2)));
  const tallS = Math.floor(Math.min(size.h - 48, size.w - PANEL_W - EDGE * 4));
  if (tallS > wide + 100) {
    const left = Math.round(EDGE * 1.5 + (size.w - PANEL_W - EDGE * 4 - tallS) / 2);
    return { s: tallS, left, top: Math.round((size.h - tallS) / 2), tall: true };
  }
  return {
    s: wide,
    left: Math.round((size.w - wide) / 2),
    top: Math.round((size.h - wide) / 2),
    tall: false,
  };
}

/* ------------------------------------------------------------------ dice */

const PIPS: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

function DieFace({ value }: { value: number }) {
  const on = PIPS[value] ?? [];
  return (
    <div class="ld-die-face">
      {Array.from({ length: 9 }, (_, i) => (
        <span key={i} class={on.includes(i) ? `ld-pip${value === 1 ? ' is-one' : ''}` : 'ld-pip is-off'} />
      ))}
    </div>
  );
}

function Dice({
  value,
  rolling,
  rollId,
  spent = false,
}: {
  value: number | null;
  rolling: boolean;
  rollId: number;
  spent?: boolean;
}) {
  const [face, setFace] = useState(value ?? 6);
  useEffect(() => {
    if (!rolling) {
      if (value !== null) setFace(value);
      return;
    }
    let last = face;
    const t = window.setInterval(() => {
      let f = 1 + Math.floor(Math.random() * 6);
      if (f === last) f = (f % 6) + 1;
      last = f;
      setFace(f);
    }, 85);
    return () => window.clearInterval(t);
  }, [rolling, value, rollId]);
  return (
    <div
      class={`ld-die${rolling ? ' is-rolling' : ''}${value === null && !rolling ? ' is-idle' : ''}${
        spent && !rolling ? ' is-spent' : ''
      }`}
      key={rollId}
    >
      <DieFace value={rolling ? face : (value ?? face)} />
    </div>
  );
}

/* ------------------------------------------------------------------ board */

function Board({ store, m, s }: { store: LudoStore; m: HudModel; s: number }) {
  const spec = boardFor(m.sides);
  const geom = geometryFor(spec);
  const art = useMemo(() => boardSvg(spec, m.colors, m.pawnsPer), [m.sides, m.colors.join(','), m.pawnsPer]);
  const unit = s / VIEW;
  const cell = unit * geom.cell;
  store.unit = unit;
  store.cell = cell;
  store.origin = VIEW_PAD * unit;
  const refs = store.pawns.value;
  const placed = layoutPawns(geom, refs, m.pawnsPer);
  const legal = new Set(m.legal);
  const turnSeat = m.turn?.seat ?? -1;
  const w = cell * 0.84;
  const glow = m.turn ? geom.base(m.turn.color) : null;
  const shielded = new Set(m.shielded);
  const powers = m.powers ? [...powerSquares(spec)] : [];
  return (
    <>
      <div class="ld-board-art" dangerouslySetInnerHTML={{ __html: art }} />
      {powers.map(([abs, kind]) => {
        const p = geom.track(abs);
        return (
          <div
            key={abs}
            class={`ld-power is-${kind}`}
            style={{
              left: store.px(p.x),
              top: store.px(p.y),
              width: cell * 0.78,
              height: cell * 0.78,
              fontSize: cell * 0.36,
            }}
          >
            {kind === 'jump' ? (
              <span class="display">+{JUMP_STEPS}</span>
            ) : (
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M10 1.5 L17.5 4.2 V9.5 C17.5 14 14.3 17 10 18.6 C5.7 17 2.5 14 2.5 9.5 V4.2Z" />
              </svg>
            )}
          </div>
        );
      })}
      {m.turn && glow && (
        <div
          class={`ld-base-glow${glow.round ? ' is-round' : ''}`}
          key={`${m.turn.seat}`}
          style={{
            left: store.px(glow.x),
            top: store.px(glow.y),
            width: glow.w * unit,
            height: glow.h * unit,
            ['--glow' as string]: SWATCH[m.turn.color].main,
          }}
        />
      )}
      <div class="ld-pawns">
        {placed.map((p) => {
          const key = `${p.seat}-${p.pawn}`;
          const isLegal = legal.has(key);
          return (
            <div
              key={key}
              class={`ld-pawn${isLegal ? ' is-legal' : ''}${p.seat === turnSeat ? ' is-turn' : ''}${
                p.progress >= spec.home ? ' is-home' : ''
              }`}
              style={{
                width: w,
                height: w * 1.2,
                transform: store.pawnTransform(p.x, p.y, p.scale),
                zIndex: Math.round(p.z * 10) + (isLegal ? 400 : 0),
              }}
              ref={(el) => {
                if (el) store.pawnEls.set(key, el);
                else store.pawnEls.delete(key);
              }}
            >
              {isLegal && <div class="ld-pawn-ring" style={{ borderColor: SWATCH[p.color].main }} />}
              {shielded.has(key) && p.progress < spec.home && <div class="ld-pawn-shield" />}
              <div class="ld-pawn-body" dangerouslySetInnerHTML={{ __html: pawnArt(p.color, p.pawn) }} />
            </div>
          );
        })}
      </div>
      {store.bursts.value.map((b) => (
        <div
          key={b.id}
          class="ld-burst"
          style={{
            left: store.px(b.x),
            top: store.px(b.y),
            ['--c' as string]: b.color,
            width: cell * 2.4,
            height: cell * 2.4,
          }}
        />
      ))}
    </>
  );
}

const pawnCache = new Map<string, string>();
function pawnArt(color: ColorId, pawn: number): string {
  const k = `${color}-${pawn}`;
  let v = pawnCache.get(k);
  if (!v) {
    v = pawnSvg(color, String(pawn + 1));
    pawnCache.set(k, v);
  }
  return v;
}

/* ------------------------------------------------------------------ panels */

function TurnCard({ store, m }: { store: LudoStore; m: HudModel }) {
  const t = m.turn;
  return (
    <div class="ld-card ld-turn">
      <div class="ld-head">
        <div class="display outline-text ld-logo">{STR.logo}</div>
        <div class="ld-chip">{STR.modeChip(m.pawnsPer)}</div>
      </div>
      {t ? (
        <div
          class="ld-who"
          key={`${t.seat}-${t.player.id}-${t.bonus}`}
          style={{ ['--tc' as string]: SWATCH[t.color].main }}
        >
          <Avatar look={t.player.look} ring={t.player.color} size={58} face={t.bonus ? 'wow' : 'effort'} />
          <div class="ld-who-text">
            <div class={`ld-eyebrow${t.bonus ? ' is-bonus' : ''}`}>{t.bonus ? STR.bonusTurn : STR.turn}</div>
            <div class="ld-name">{t.player.name}</div>
            <div class="ld-color-tag">
              <span class="ld-dot" />
              {STR.color(t.color)}
            </div>
          </div>
          <div
            class="ld-ring"
            ref={(el) => {
              store.ringBox = el;
              store.invalidate();
            }}
          >
            <svg width="48" height="48" viewBox="0 0 48 48" aria-hidden="true">
              <circle cx="24" cy="24" r={RING_R} fill="none" stroke="#2A2B30" stroke-width="5" />
              <circle
                ref={(el) => {
                  store.ringArc = el;
                }}
                class="ld-ring-arc"
                cx="24"
                cy="24"
                r={RING_R}
                fill="none"
                stroke-width="5"
                stroke-linecap="round"
                stroke-dasharray={RING_LEN.toFixed(2)}
                stroke-dashoffset="0"
                transform="rotate(-90 24 24)"
              />
            </svg>
            <div
              class="ld-ring-num"
              ref={(el) => {
                store.ringText = el;
              }}
            />
          </div>
        </div>
      ) : (
        <div class="ld-who">
          <div class="ld-who-text">
            <div class="ld-eyebrow">{m.over ? STR.overEyebrow : STR.turn}</div>
            <div class="ld-name is-wait">{m.over ? STR.overTitle : STR.rulesTitle}</div>
          </div>
        </div>
      )}
      <div
        class={`ld-tray${m.pair ? ' is-pair' : ''}`}
        style={t ? { ['--tc' as string]: SWATCH[t.color].main } : undefined}
      >
        <Dice value={m.dice} rolling={m.rolling} rollId={m.rollId} spent={m.spent.includes(0)} />
        {m.pair && <Dice value={m.dice2} rolling={m.rolling} rollId={m.rollId} spent={m.spent.includes(1)} />}
        {m.six && (
          <div class="ld-six" key={m.rollId}>
            {m.pair ? STR.toastDouble : STR.toastSix}
          </div>
        )}
      </div>
      <div class="ld-hint">{m.hint}</div>
    </div>
  );
}

function Legend({ powers }: { powers: boolean }) {
  return (
    <div class="ld-card ld-legend">
      {powers && (
        <>
          <div class="ld-legend-row">
            <span class="ld-mini-power is-jump display">+{JUMP_STEPS}</span>
            <span>{STR.legendJump}</span>
          </div>
          <div class="ld-legend-row">
            <span class="ld-mini-power is-shield">
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <path d="M10 1.5 L17.5 4.2 V9.5 C17.5 14 14.3 17 10 18.6 C5.7 17 2.5 14 2.5 9.5 V4.2Z" />
              </svg>
            </span>
            <span>{STR.legendShield}</span>
          </div>
        </>
      )}
      <div class="ld-legend-row">
        <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
          <path
            d="M11 1.5 L13.6 8 L20.5 8.4 L15.2 12.8 L17 19.6 L11 15.8 L5 19.6 L6.8 12.8 L1.5 8.4 L8.4 8Z"
            fill="#C9B086"
          />
        </svg>
        <span>{STR.rulesLines[2]}</span>
      </div>
      <div class="ld-legend-row">
        <span class="ld-mini-die">6</span>
        <span>{STR.rulesLines[0]}</span>
      </div>
      {powers && (
        <div class="ld-legend-row">
          <span class="ld-mini-die">=</span>
          <span>{STR.legendBonus}</span>
        </div>
      )}
    </div>
  );
}

function Pips({ t, per, home }: { t: SeatCard; per: number; home: number }) {
  const sorted = [...t.pawns].sort((a, b) => b - a);
  return (
    <div class="ld-pips" aria-hidden="true">
      {Array.from({ length: per }, (_, i) => {
        const p = sorted[i] ?? BASE;
        const cls = p >= home ? 'is-home' : p === BASE ? 'is-base' : 'is-out';
        return <span key={i} class={`ld-pip-dot ${cls}`} />;
      })}
    </div>
  );
}

/** Panel density by seat count: roomy up to 4, compact rows for 5 to 8. */
function density(n: number, tall: boolean): '' | ' is-many' | ' is-crowd' {
  if (n <= (tall ? 3 : 4)) return '';
  return n <= (tall ? 4 : 6) ? ' is-many' : ' is-crowd';
}

function SeatsPanel({ m, tall }: { m: HudModel; tall: boolean }) {
  const home = boardFor(m.sides).home;
  const dense = density(m.seats.length, tall);
  return (
    <div class={`ld-card ld-seats${dense}`}>
      {m.seats.map((t) => {
        const sw = SWATCH[t.color];
        return (
          <div
            key={t.index}
            class={`ld-seat${t.active ? ' is-active' : ''}${t.winner ? ' is-winner' : ''}`}
            style={{ ['--tc' as string]: sw.main, ['--td' as string]: sw.dark }}
          >
            <div class="ld-seat-top">
              <Avatar
                look={t.player.look}
                ring={sw.main}
                size={dense === ' is-crowd' ? 30 : dense ? 34 : 42}
                dim={!t.player.connected}
                face={t.winner ? 'wow' : 'happy'}
              />
              <div class="ld-seat-text">
                <div class="ld-seat-name">{t.player.name}</div>
                <div class="ld-seat-sub">{t.player.connected ? STR.color(t.color) : STR.offline}</div>
              </div>
            </div>
            <div class="ld-seat-bottom">
              <Pips t={t} per={m.pawnsPer} home={home} />
              <div class="ld-seat-home">{STR.homeStat(t.home, m.pawnsPer)}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ------------------------------------------------------------------ banners */

function BannerView({ b }: { b: Banner }) {
  if (b.kind === 'intro') {
    return (
      <div class="ld-banner ld-intro" key={b.key}>
        <div class="display outline-text ld-banner-title">{STR.rulesTitle}</div>
        <ul class="ld-rules">
          {(b.rules ?? STR.rulesLines).map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
        {b.note && <div class="ld-banner-note">{b.note}</div>}
        {b.first && <div class="ld-banner-first">{b.first}</div>}
      </div>
    );
  }
  return (
    <div class="ld-banner ld-finale" key={b.key} style={{ ['--tc' as string]: SWATCH[b.color].main }}>
      <div class="ld-finale-avatars">
        {b.winners.map((p) => (
          <Avatar key={p.id} look={p.look} ring={SWATCH[b.color].main} size={104} face="wow" />
        ))}
      </div>
      <div class="display outline-text ld-banner-title">{b.title}</div>
      <div class="ld-banner-sub">{b.sub}</div>
    </div>
  );
}

/* ------------------------------------------------------------------ root */

export function LudoScreen({ store, size }: { store: LudoStore; size: Signal<StageSize> }) {
  const m = store.model.value;
  const sz = size.value;
  const r = boardLayout(sz);
  const toast = store.toast.value;
  const board = (
    <div class="ld-board" style={{ left: r.left, top: r.top, width: r.s, height: r.s }}>
      <Board store={store} m={m} s={r.s} />
      {toast && (
        <div class={`ld-toast is-${toast.tone}`} key={toast.id}>
          <div class="display outline-text ld-toast-text">{toast.text}</div>
          {toast.sub && <div class="ld-toast-sub">{toast.sub}</div>}
        </div>
      )}
    </div>
  );
  const banner = m.banner && (
    <div class="ld-banner-host" style={{ left: r.left, top: r.top, width: r.s, height: r.s }}>
      <BannerView b={m.banner} />
    </div>
  );
  if (r.tall) {
    return (
      <div class={`ld-root${store.paused.value ? ' is-paused' : ''}`}>
        {board}
        <div class="ld-side" style={{ top: r.top, left: sz.w - PANEL_W - EDGE * 1.5 }}>
          <TurnCard store={store} m={m} />
          <SeatsPanel m={m} tall />
          {m.seats.length <= (m.powers ? 2 : 4) && <Legend powers={m.powers} />}
        </div>
        {banner}
      </div>
    );
  }
  const side = { top: r.top, height: r.s };
  return (
    <div class={`ld-root${store.paused.value ? ' is-paused' : ''}`}>
      <div class="ld-side ld-left" style={{ ...side, left: Math.max(EDGE, r.left - PANEL_W - EDGE * 1.5) }}>
        <TurnCard store={store} m={m} />
        <Legend powers={m.powers} />
      </div>
      {board}
      <div
        class="ld-side ld-right"
        style={{ ...side, left: Math.min(sz.w - PANEL_W - EDGE, r.left + r.s + EDGE * 1.5) }}
      >
        <SeatsPanel m={m} tall={false} />
      </div>
      {banner}
    </div>
  );
}
