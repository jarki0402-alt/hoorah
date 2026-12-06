/**
 * Promo break before the next game in a free room (owner decisions 2026-11-23, clips 2026-11-25).
 * Plays for `seconds` and cannot be skipped: the logo with a jingle, then short silent clips of the
 * games (recorded by tools/clips) under the ad song, then the Kacaw Pass card with the free trial
 * and the Pass code. The break is planned in ../ads.ts; the store mounts this and starts the game
 * on `onDone`. While it plays, the next game's files are prefetched.
 *
 * The scenes follow the break's deadline in server time, so a far-away main screen shows the same
 * scene at the same moment; only the Host's main screen plays the cue sounds (sent on to the far
 * one with the shell's sounds).
 */
import type { JSX } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import { GAMES, type GameId } from '../../shared/games';
import { keyArtUrl } from '../../shared/keyart';
import { Icon, LogoMark, Wordmark } from '../../shared/ui';
import { AD_STR } from '../adStrings';
import { type AdScene, adSceneAt, adTimeline, isNewInAd, sceneKey } from '../ads';
import { clipUrl } from '../clips';
import { FocusButton } from '../components';
import { elapsedOf, useShellCountdown } from '../countdown';
import { setFocusMap } from '../nav';
import { prefetchGame } from '../prefetch';
import { isMirror, sfx, shellTimer } from '../store';
import './adbreak.css';

export { prefetchGame } from '../prefetch';

export interface AdBreakProps {
  next: GameId;
  /** The games whose clips play, in order (chosen by the Host's main screen). */
  reel: readonly GameId[];
  /** Size of the main screen stage (1280 wide; taller on 16:10 and 4:3). */
  stageW: number;
  stageH: number;
  seconds: number;
  trialMinutes: number;
  trialUsed: boolean;
  onTrial: () => void;
  onPass: () => void;
  onDone: () => void;
}

/** Ring radius; its circumference (2πr ≈ 201) is in adbreak.css. */
const RING_R = 32;
/** Room above the clip frame for the top bar, and the margins around the frame. */
const FRAME_TOP = 104;
const FRAME_SIDE = 40;
const FRAME_BOTTOM = 32;
/** Inset of the caption and the small buttons from the frame's bottom corners. */
const FRAME_INSET = 22;

interface Frame {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** The largest 16:9 frame under the top bar, centred in what is left of the stage. */
export function clipFrame(stageW: number, stageH: number): Frame {
  const availW = Math.max(160, stageW - 2 * FRAME_SIDE);
  const availH = Math.max(90, stageH - FRAME_TOP - FRAME_BOTTOM);
  const width = Math.min(availW, (availH * 16) / 9);
  const height = (width * 9) / 16;
  return {
    left: Math.round((stageW - width) / 2),
    top: Math.round(FRAME_TOP + (availH - height) / 2),
    width: Math.round(width),
    height: Math.round(height),
  };
}
/** How often the scene is recomputed from the deadline. */
const SCENE_TICK_MS = 100;
/** A playing clip further than this from where the break says it should be is moved there. */
const CLIP_DRIFT_S = 0.35;

function Countdown({ seconds, left }: { seconds: number; left: number }) {
  return (
    <div class="adb-ring" role="timer" aria-label={AD_STR.remaining(left)}>
      <svg width="80" height="80" viewBox="0 0 80 80" aria-hidden="true">
        <circle class="adb-ring-track" cx="40" cy="40" r={RING_R} />
        <circle
          class="adb-ring-fill"
          cx="40"
          cy="40"
          r={RING_R}
          style={{ animationDuration: `${seconds}s` }}
        />
      </svg>
      <span class="display adb-ring-num">{left}</span>
    </div>
  );
}

/** Milliseconds since the break started, from its published deadline (0 until it is known). */
function useBreakClock(totalMs: number): number {
  const [, redraw] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => redraw((n) => n + 1), SCENE_TICK_MS);
    return () => window.clearInterval(timer);
  }, []);
  const timer = shellTimer.value;
  return timer?.id === 'ad' ? elapsedOf(timer.end, totalMs) : 0;
}

/** One game's clip, with its key art underneath until (or if never) the video plays. */
function Shot({ id, scene, index }: { id: GameId; scene: AdScene; index: number }) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const on = scene.kind === 'clip' && scene.index === index;
  const at = on ? scene.at / 1000 : 0;
  const url = clipUrl(id);

  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (!on) {
      v.pause();
      return;
    }
    const want = Number.isFinite(v.duration) && v.duration > 0 ? at % v.duration : at;
    if (Math.abs(v.currentTime - want) > CLIP_DRIFT_S) v.currentTime = want;
    if (v.paused) void v.play().catch(() => {});
  }, [on, Math.floor(at / CLIP_DRIFT_S)]);

  return (
    <div class={`adb-shot ${on ? 'on' : ''}`} aria-hidden={!on}>
      <img class="adb-poster" src={keyArtUrl(id)} alt="" />
      {url && (
        <video
          ref={video}
          class={`adb-video ${playing ? 'ready' : ''}`}
          src={url}
          muted
          loop
          playsInline
          preload="auto"
          disablePictureInPicture
          onPlaying={() => setPlaying(true)}
        />
      )}
    </div>
  );
}

function Caption({ id, style }: { id: GameId; style: JSX.CSSProperties }) {
  const info = GAMES[id];
  return (
    <div class="adb-cap" key={id} style={style}>
      {isNewInAd(id) && <span class="adb-new">{AD_STR.newBadge}</span>}
      <div class="display adb-cap-title">{info.title}</div>
      <div class="adb-cap-line">{info.tagline}</div>
    </div>
  );
}

function PassCard({ trialMinutes, trialUsed }: { trialMinutes: number; trialUsed: boolean }) {
  return (
    <div class="adb-card">
      <div class="adb-ticket">
        <Icon name="ticket" size={44} color="#111214" />
      </div>
      <h1 class="display adb-title">{AD_STR.title}</h1>
      <div class="adb-card-line">{AD_STR.cardLine}</div>
      <ul class="adb-perks">
        {AD_STR.perks.map((p) => (
          <li key={p} class="adb-perk">
            <Icon name="check" size={20} color="#111214" />
            {p}
          </li>
        ))}
      </ul>
      <p class="adb-offer">{AD_STR.offer(trialMinutes, trialUsed)}</p>
    </div>
  );
}

export function AdBreak({
  next,
  reel,
  stageW,
  stageH,
  seconds,
  trialMinutes,
  trialUsed,
  onTrial,
  onPass,
  onDone,
}: AdBreakProps) {
  const total = Math.max(1, Math.round(seconds));
  // Latest callbacks without restarting the timer or the focus map on every parent render.
  const cb = useRef({ onTrial, onPass, onDone });
  cb.current = { onTrial, onPass, onDone };

  useEffect(() => {
    void prefetchGame(next);
  }, [next]);

  // In server time, so a far-away main screen shows the Host's seconds exactly (it never ends it).
  const left = useShellCountdown('ad', total, true, () => cb.current.onDone()) ?? total;
  const timeline = adTimeline(total * 1000, reel.length);
  const scene = adSceneAt(timeline, useBreakClock(timeline.total));
  const key = sceneKey(scene);

  // Cue sounds on the Host's main screen (far-away screens hear them through the shell's sounds).
  useEffect(() => {
    if (isMirror) return;
    sfx(scene.kind === 'intro' ? 'ad-jingle' : scene.kind === 'clip' ? 'ad-whoosh' : 'ad-pass');
  }, [key]);

  useEffect(() => {
    const ids = trialUsed ? ['pass'] : ['trial', 'pass'];
    return setFocusMap(
      {
        rows: [ids],
        onOk: (id) => (id === 'trial' ? cb.current.onTrial() : cb.current.onPass()),
        // The break cannot be skipped: Back and Menu do nothing.
        onBack: () => {},
        onMenu: () => {},
      },
      ids[0],
    );
  }, [trialUsed]);

  const info = GAMES[next];
  const current = scene.kind === 'clip' ? reel[scene.index] : undefined;
  const frame = clipFrame(stageW, stageH);
  const corner = stageH - frame.top - frame.height + FRAME_INSET;
  return (
    <div class={`overlay adb adb-${scene.kind}`} role="dialog" aria-modal="true" aria-label={AD_STR.title}>
      <div
        class="adb-reel"
        style={{ left: frame.left, top: frame.top, width: frame.width, height: frame.height }}
      >
        {reel.map((id, i) => (
          <Shot key={`${id}-${i}`} id={id} scene={scene} index={i} />
        ))}
      </div>

      {scene.kind === 'intro' && (
        <div class="adb-intro">
          <LogoMark size={120} />
          <Wordmark layout="stack" height={150} />
        </div>
      )}

      {current && <Caption id={current} style={{ left: frame.left + FRAME_INSET, bottom: corner }} />}

      {scene.kind === 'outro' && <PassCard trialMinutes={trialMinutes} trialUsed={trialUsed} />}

      <div class="adb-top">
        <div class="adb-chip">
          <span class="adb-eyebrow">{AD_STR.eyebrow}</span>
          <span class="adb-chip-next">
            {AD_STR.next}: <b>{info.title}</b>
          </span>
        </div>
        <Countdown seconds={total} left={left} />
      </div>

      {scene.kind !== 'intro' && (
        <div
          class="adb-actions"
          style={scene.kind === 'clip' ? { right: frame.left + FRAME_INSET, bottom: corner } : undefined}
        >
          {!trialUsed && (
            <FocusButton id="trial" class="btn primary adb-btn">
              <Icon name="play" size={20} color="#111214" />
              {AD_STR.trial(trialMinutes)}
            </FocusButton>
          )}
          <FocusButton id="pass" class="btn adb-btn">
            <Icon name="ticket" size={20} />
            {AD_STR.pass}
          </FocusButton>
        </div>
      )}
    </div>
  );
}
