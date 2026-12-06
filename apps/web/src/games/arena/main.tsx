/**
 * Ular Arena entry: connect to the shell, start Phaser (canvas 1.5x the stage) under a Preact HUD,
 * then hand control to the driver (or, on a far-away screen in long-distance play, to the replica
 * that draws the Host's match). Player heads are rasterized by the scene as looks show up.
 *
 * `?demo=N` runs offline with N snakes (1-16) all steered by the computer, already some seconds
 * into a 3 minute round when the first frame paints (promo clips, layout checks). No shell needed.
 */
import { FRUITS, lookAt, PLAYER_COLORS } from '@hoorah/protocol';
import { connect, HoorahGame } from '@hoorah/sdk';
import * as Phaser from 'phaser';
import { fontsReady, mountStage } from '../common/stage';
import './arena.css';
import { Driver } from './driver';
import { Hud } from './hud';
import { boxAspect } from './layout';
import { MAX_SNAKES, parseRounds, type Tuning } from './logic';
import { ArenaReplica } from './replica';
import { ArenaScene } from './scene';
import { STR } from './strings';
import { RENDER_SCALE } from './textures';

function layer(stage: HTMLElement, className: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  stage.appendChild(el);
  return el;
}

function showError(stage: HTMLElement): void {
  const el = layer(stage, 'display');
  el.style.cssText =
    'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;font-size:40px;color:#FFC928';
  el.textContent = STR.loadError;
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));

/** Demo mode: round length, and how much of it is played before the first frame. */
const DEMO_ROUND_MS = 3 * 60_000;
const DEMO_AHEAD_MS = 14_000;
/**
 * Demo arena: about half the room of a real match, so the snakes look bigger and meet more often
 * (roughly one knock-out every 2 to 4 seconds with 6 snakes), seeds are denser and the fallen
 * return sooner.
 */
const DEMO_TUNING: Partial<Tuning> = {
  unitArea: 55_000,
  areaExtra: 0,
  pelletArea: 2600,
  respawnMs: 2000,
};

/** Offline stand-in for the shell: `n` connected players, messages to phones go nowhere. */
function demoGame(n: number): HoorahGame {
  return new HoorahGame({
    gameId: 'arena',
    players: Array.from({ length: n }, (_, i) => ({
      id: i + 1,
      name: STR.demoNames[i % STR.demoNames.length] ?? STR.unknownPlayer,
      fruit: FRUITS[i % FRUITS.length]!,
      look: lookAt(i * 5),
      color: PLAYER_COLORS[i % PLAYER_COLORS.length]!,
      connected: true,
      isHost: i === 0,
    })),
    clockOffset: 0,
    settings: {},
    muted: true,
  });
}

async function boot(): Promise<void> {
  const root = document.getElementById('app');
  if (!root) return;
  const { stage, width: stageWidth, height: stageHeight, onResize } = mountStage(root);
  // Start the slow work while the shell handshake runs.
  const fonts = fontsReady();
  const params = new URLSearchParams(window.location.search);
  const demo = Math.min(MAX_SNAKES, Math.max(0, Math.floor(Number(params.get('demo') ?? 0) || 0)));
  let game: HoorahGame;
  if (demo > 0) game = demoGame(demo);
  else {
    try {
      game = await connect();
    } catch {
      showError(stage);
      return;
    }
  }
  await fonts;

  const world = layer(stage, 'ua-world');
  const hudHost = layer(stage, 'ua-hud-host');

  const scene = new ArenaScene();
  const width = stageWidth() * RENDER_SCALE;
  const height = stageHeight() * RENDER_SCALE;
  const phaser = new Phaser.Game({
    type: Phaser.AUTO,
    parent: world,
    width,
    height,
    backgroundColor: '#0A1A14',
    banner: false,
    audio: { noAudio: true },
    input: { keyboard: false, mouse: false, touch: false, gamepad: false },
    render: { antialias: true, roundPixels: false, powerPreference: 'high-performance' },
    // The stage element is already scaled to the window; the canvas keeps a 1.5x backing store.
    scale: { mode: Phaser.Scale.NONE, width, height, zoom: 1 / RENDER_SCALE },
    fps: { target: 60 },
    scene: [scene],
  });
  await scene.ready;
  const hud = new Hud(hudHost);
  // Long-distance play: a far-away screen draws the Host's match from its published state and
  // runs nothing of its own.
  const control = game.isMirror
    ? new ArenaReplica(game, scene, hud, phaser)
    : new Driver(
        game,
        scene,
        hud,
        phaser,
        demo > 0 ? DEMO_ROUND_MS : parseRounds(game.settings.rounds) * 60_000,
        boxAspect(stageWidth(), stageHeight()),
        demo > 0 ? DEMO_TUNING : undefined,
      );
  const fit = (w: number, h: number) => {
    scene.setViewSize(w, h);
    control.setStage(w, h);
  };
  fit(stageWidth(), stageHeight());
  onResize((h, w) => {
    phaser.scale.resize(w * RENDER_SCALE, h * RENDER_SCALE);
    fit(w, h);
  });
  if (control instanceof Driver) {
    if (demo > 0) {
      control.autopilot();
      control.fastForward(DEMO_AHEAD_MS);
    }
    await scene.attach(control.match);
  }
  control.start();
  // Let the first frame paint before the shell removes its loading screen.
  await nextFrame();
  await nextFrame();
  game.ready();
}

void boot();
