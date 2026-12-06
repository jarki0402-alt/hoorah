/**
 * Records the promo break's game clips (owner 2026-11-25) from the games themselves: each game runs
 * its offline `?demo=N` mode (every player a computer), the page clock is frozen and stepped one
 * video frame at a time, and every frame is captured, so the clip is perfectly smooth however slow
 * the machine renders. ffmpeg then encodes a silent H.264 MP4 that every Smart TV plays.
 *
 * Needs the dev server (`npm run dev`) and ffmpeg (`brew install ffmpeg`).
 *
 *   npx tsx tools/clips/record.ts               # every clip
 *   npx tsx tools/clips/record.ts bom arena     # only some
 *   npx tsx tools/clips/record.ts --preview bom # three stills per clip to scratch, no video
 *
 * Output: apps/web/src/screen/clips/<id>.mp4 (bundled by Vite with a content hash).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Browser, chromium, type Page } from '@playwright/test';

interface ClipSpec {
  id: string;
  /** Query string of the game page (offline demo and its options). */
  query: string;
  /** Game seconds to run before the clip starts (past intros and countdowns, into the action). */
  warm: number;
  /** Clip length in seconds. */
  seconds: number;
}

/** Favourites first, then the newest games (screen/ads.ts AD_FAVORITES and AD_NEW). */
const CLIPS: readonly ClipSpec[] = [
  { id: 'bom', query: 'demo=6', warm: 6, seconds: 5 },
  { id: 'runtuh', query: 'demo=8', warm: 7, seconds: 5 },
  { id: 'bajaj', query: 'demo=6&laps=3', warm: 9, seconds: 5 },
  { id: 'arena', query: 'demo=6', warm: 2, seconds: 5 },
  { id: 'hantu', query: 'demo=4', warm: 1, seconds: 5 },
  { id: 'juragan', query: 'demo=4', warm: 8, seconds: 5 },
  { id: 'obby', query: 'demo=6', warm: 7, seconds: 5 },
  { id: 'langkah', query: 'demo=8', warm: 7, seconds: 5 },
  { id: 'es', query: 'demo=6', warm: 7, seconds: 5 },
];

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = join(ROOT, 'apps/web/src/screen/clips');
const BASE = process.env.CLIPS_BASE ?? 'http://localhost:5173';
const FFMPEG =
  process.env.FFMPEG ?? (existsSync('/opt/homebrew/bin/ffmpeg') ? '/opt/homebrew/bin/ffmpeg' : 'ffmpeg');
const FPS = 30;
const WIDTH = 1280;
const HEIGHT = 720;
/** Real milliseconds a page gets to fetch its models, textures and fonts before the clock freezes. */
const LOAD_MS = 5000;
/** Size budget per clip; the encoder steps down (STEPS) until the file fits. */
const MAX_BYTES = 600 * 1024;

function frameName(dir: string, n: number): string {
  return join(dir, `f${String(n).padStart(4, '0')}.png`);
}

async function openGame(browser: Browser, spec: ClipSpec, errors: string[]): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  // Fake timers (Date, performance, timeouts, animation frames) running in real time until frozen.
  await page.clock.install();
  await page.goto(`${BASE}/games/${spec.id}/?${spec.query}&gfx=high`);
  await page.waitForTimeout(LOAD_MS);
  const now = await page.evaluate(() => Date.now());
  await page.clock.pauseAt(now + 50);
  // Run the game ahead in small steps so every frame's logic runs, as in real play.
  for (let ms = 0; ms < spec.warm * 1000; ms += 100) await page.clock.runFor(100);
  return page;
}

/**
 * Quality steps tried in order until the clip fits MAX_BYTES: full size first, then 960×540 (busy
 * 3D scenes stay sharper scaled down than at a very high CRF).
 */
const STEPS: readonly (readonly [height: number, crf: number])[] = [
  [720, 26],
  [720, 28],
  [720, 30],
  [720, 32],
  [540, 28],
  [540, 30],
  [540, 32],
  [540, 34],
];

function encode(frames: string, out: string): { bytes: number; label: string } {
  let bytes = 0;
  let label = '';
  for (const [height, crf] of STEPS) {
    execFileSync(
      FFMPEG,
      [
        '-y',
        '-loglevel',
        'error',
        '-framerate',
        String(FPS),
        '-i',
        join(frames, 'f%04d.png'),
        '-an',
        '-vf',
        `scale=-2:${height}:flags=lanczos`,
        '-c:v',
        'libx264',
        '-preset',
        'slow',
        '-crf',
        String(crf),
        '-pix_fmt',
        'yuv420p',
        '-profile:v',
        'high',
        '-level',
        '4.0',
        '-movflags',
        '+faststart',
        out,
      ],
      { stdio: 'inherit' },
    );
    bytes = statSync(out).size;
    label = `${height}p crf ${crf}`;
    if (bytes <= MAX_BYTES) break;
  }
  return { bytes, label };
}

async function record(browser: Browser, spec: ClipSpec, preview: string | null): Promise<void> {
  const errors: string[] = [];
  const started = Date.now();
  const page = await openGame(browser, spec, errors);
  const frames = spec.seconds * FPS;
  const step = 1000 / FPS;
  if (preview) {
    for (let i = 0; i < 3; i++) {
      await page.screenshot({ path: join(preview, `${spec.id}-${i}.png`) });
      await page.clock.runFor((spec.seconds * 1000) / 2);
    }
  } else {
    const dir = mkdtempSync(join(tmpdir(), `clip-${spec.id}-`));
    try {
      for (let n = 1; n <= frames; n++) {
        await page.clock.runFor(step);
        await page.screenshot({ path: frameName(dir, n) });
      }
      mkdirSync(OUT, { recursive: true });
      const out = join(OUT, `${spec.id}.mp4`);
      const { bytes, label } = encode(dir, out);
      console.log(`${spec.id}: ${(bytes / 1024).toFixed(0)} KB (${label})`);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  await page.context().close();
  console.log(`${spec.id}: done in ${((Date.now() - started) / 1000).toFixed(0)} s`);
  if (errors.length) throw new Error(`${spec.id}: page errors:\n${errors.join('\n')}`);
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const previewAt = args.indexOf('--preview');
  const preview = previewAt >= 0 ? mkdtempSync(join(tmpdir(), 'clip-preview-')) : null;
  const ids = args.filter((a) => !a.startsWith('--'));
  const unknown = ids.filter((id) => !CLIPS.some((c) => c.id === id));
  if (unknown.length) throw new Error(`Unknown clip ids: ${unknown.join(', ')}`);
  const list = ids.length ? CLIPS.filter((c) => ids.includes(c.id)) : CLIPS;
  const browser = await chromium.launch({
    args: ['--ignore-gpu-blocklist', '--enable-gpu', '--use-angle=metal'],
  });
  try {
    for (const spec of list) await record(browser, spec, preview);
  } finally {
    await browser.close();
  }
  if (preview) console.log(`Preview stills: ${preview}`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
