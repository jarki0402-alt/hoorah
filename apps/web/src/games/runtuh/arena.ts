/**
 * Lantai Runtuh stage: a 7 x 5 grid of tiles on a night quiz stage, each with a colour, a symbol
 * and a number, plus the layout generators that guarantee the right answer always has enough
 * tiles (pure, seeded).
 */
import { shuffle } from '../../shared/kotak/math';
import type { SolidDef } from '../../shared/kotak/solids';

export const COLS = 7;
export const ROWS = 5;
export const TILE = 2;
export const TILE_GAP = 0.12;
export const TILES = COLS * ROWS;

export const COLOR_IDS = ['merah', 'biru', 'hijau', 'kuning'] as const;
export type ColorId = (typeof COLOR_IDS)[number];
export const COLOR_HEX: Record<ColorId, string> = {
  merah: '#F2453D',
  biru: '#2F8CFF',
  hijau: '#22B35E',
  kuning: '#FFC928',
};

export const SYMBOL_IDS = ['bintang', 'bulan', 'hati', 'segitiga'] as const;
export type SymbolId = (typeof SYMBOL_IDS)[number];

export interface TileFace {
  color: ColorId;
  symbol: SymbolId;
  /** 1..9 */
  number: number;
}

/** Centre of tile i on the ground plane (row 0 at the back, -z). */
export function tileCenter(i: number): { x: number; z: number } {
  const c = i % COLS;
  const r = Math.floor(i / COLS);
  return { x: (c - (COLS - 1) / 2) * TILE, z: (r - (ROWS - 1) / 2) * TILE };
}

export function tileAt(x: number, z: number): number {
  const c = Math.round(x / TILE + (COLS - 1) / 2);
  const r = Math.round(z / TILE + (ROWS - 1) / 2);
  if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return -1;
  return r * COLS + c;
}

export function colOf(i: number): number {
  return i % COLS;
}

export function rowOf(i: number): number {
  return Math.floor(i / COLS);
}

/** Solid definitions of the tiles (tag = tile index). */
export function tileSolids(): SolidDef[] {
  const half = TILE / 2 - TILE_GAP / 2;
  return Array.from({ length: TILES }, (_, i) => {
    const c = tileCenter(i);
    return { pos: { x: c.x, y: -0.3, z: c.z }, half: { x: half, y: 0.3, z: half }, role: 'tile', tag: i };
  });
}

/** Spread start spots for up to 8 players, one per tile, away from the edges. */
export function startTiles(n: number): number[] {
  const inner: number[] = [];
  for (let r = 1; r < ROWS - 1; r++) for (let c = 1; c < COLS - 1; c++) inner.push(r * COLS + c);
  // Interleave so a small group spreads out: every other tile first.
  const order = [...inner.filter((_, k) => k % 2 === 0), ...inner.filter((_, k) => k % 2 === 1)];
  return order.slice(0, Math.max(0, Math.min(n, order.length)));
}

/** Any face for every tile: colours balanced, symbols and numbers random. */
export function randomFaces(rnd: () => number): TileFace[] {
  const colors = shuffle(
    Array.from({ length: TILES }, (_, i) => COLOR_IDS[i % COLOR_IDS.length]!),
    rnd,
  );
  const symbols = shuffle(
    Array.from({ length: TILES }, (_, i) => SYMBOL_IDS[i % SYMBOL_IDS.length]!),
    rnd,
  );
  return colors.map((color, i) => ({ color, symbol: symbols[i]!, number: 1 + Math.floor(rnd() * 9) }));
}

/**
 * Pick `k` tiles spread over the stage (no more than two in a row touch), so the safe spots are
 * reachable from everywhere.
 */
export function spreadTiles(k: number, rnd: () => number): number[] {
  const all = shuffle(
    Array.from({ length: TILES }, (_, i) => i),
    rnd,
  );
  const picked: number[] = [];
  const near = (a: number, b: number) =>
    Math.abs(colOf(a) - colOf(b)) <= 1 && Math.abs(rowOf(a) - rowOf(b)) <= 1;
  for (const t of all) {
    if (picked.length >= k) break;
    if (picked.filter((p) => near(p, t)).length < 1) picked.push(t);
  }
  for (const t of all) {
    if (picked.length >= k) break;
    if (!picked.includes(t)) picked.push(t);
  }
  return picked;
}

/** Faces where exactly the tiles in `targets` carry `color` (the others never do). */
export function colorLayout(
  faces: TileFace[],
  color: ColorId,
  targets: number[],
  rnd: () => number,
): TileFace[] {
  const others = COLOR_IDS.filter((c) => c !== color);
  const set = new Set(targets);
  return faces.map((f, i) => ({
    ...f,
    color: set.has(i) ? color : others[Math.floor(rnd() * others.length)]!,
  }));
}

export function symbolLayout(
  faces: TileFace[],
  symbol: SymbolId,
  targets: number[],
  rnd: () => number,
): TileFace[] {
  const others = SYMBOL_IDS.filter((s) => s !== symbol);
  const set = new Set(targets);
  // Colours stay random on purpose: they tempt the eye away from the symbol.
  return faces.map((f, i) => ({
    ...f,
    color: COLOR_IDS[Math.floor(rnd() * COLOR_IDS.length)]!,
    symbol: set.has(i) ? symbol : others[Math.floor(rnd() * others.length)]!,
  }));
}

/** A wrong number for a decoy tile: any 1..9 but `answer`; `near` leans on answer ± 1 (a slip). */
function wrongNumber(answer: number, near: boolean, rnd: () => number): number {
  if (near && rnd() < 0.5) {
    const side = rnd() < 0.5 ? -1 : 1;
    const n = answer + side;
    if (n >= 1 && n <= 9) return n;
    return answer - side;
  }
  let n = 1 + Math.floor(rnd() * 9);
  if (n === answer) n = (n % 9) + 1;
  return n;
}

/** Faces where exactly the tiles in `targets` carry `answer`; `near` fills the rest with near misses. */
export function numberLayout(
  faces: TileFace[],
  answer: number,
  targets: number[],
  rnd: () => number,
  near = false,
): TileFace[] {
  const set = new Set(targets);
  return faces.map((f, i) =>
    set.has(i) ? { ...f, number: answer } : { ...f, number: wrongNumber(answer, near, rnd) },
  );
}

/** Decoys of each kind in a combined call: the right number in the wrong colour, and the reverse. */
export const MIX_DECOYS = 4;

/**
 * Combined call (Campur): exactly the `targets` carry both `color` and `answer`. Some other tiles
 * carry only the colour and some only the number, so half a reading is not enough.
 */
export function mixLayout(
  faces: TileFace[],
  color: ColorId,
  answer: number,
  targets: number[],
  rnd: () => number,
): TileFace[] {
  const set = new Set(targets);
  const others = COLOR_IDS.filter((c) => c !== color);
  const rest = shuffle(
    faces.map((_, i) => i).filter((i) => !set.has(i)),
    rnd,
  );
  const numberOnly = new Set(rest.slice(0, MIX_DECOYS));
  const colorOnly = new Set(rest.slice(MIX_DECOYS, MIX_DECOYS * 2));
  return faces.map((f, i) => {
    if (set.has(i)) return { ...f, color, number: answer };
    if (numberOnly.has(i)) return { ...f, color: others[Math.floor(rnd() * others.length)]!, number: answer };
    if (colorOnly.has(i)) return { ...f, color, number: wrongNumber(answer, true, rnd) };
    const c = COLOR_IDS[Math.floor(rnd() * COLOR_IDS.length)]!;
    return {
      ...f,
      color: c,
      number: c === color ? wrongNumber(answer, true, rnd) : 1 + Math.floor(rnd() * 9),
    };
  });
}

export type Op = '+' | '-' | '×' | ':';

/** A sum on the main screen: terms joined by operators (× and : before + and -), answer 1..9. */
export interface Sum {
  terms: number[];
  ops: Op[];
  answer: number;
}

/** The value of a sum, × and : first. */
export function evalSum(terms: readonly number[], ops: readonly Op[]): number {
  const vals = [terms[0]!];
  const adds: Op[] = [];
  for (let i = 0; i < ops.length; i++) {
    const op = ops[i]!;
    const t = terms[i + 1]!;
    if (op === '×') vals[vals.length - 1]! *= t;
    else if (op === ':') vals[vals.length - 1]! /= t;
    else {
      vals.push(t);
      adds.push(op);
    }
  }
  let v = vals[0]!;
  for (let i = 0; i < adds.length; i++) v = adds[i] === '+' ? v + vals[i + 1]! : v - vals[i + 1]!;
  return v;
}

/** Hardest sum step (`makeSum`). */
export const SUM_STEPS = 8;

const int = (rnd: () => number, lo: number, hi: number) => lo + Math.floor(rnd() * (hi - lo + 1));

/**
 * A sum of difficulty `step` (0 easiest .. 7 hardest); the answer is always 2..9, a single tile digit.
 * 0: 4 + 3. 1: 8 - 3. 2: 14 - 7. 3: 35 - 28. 4: 14 + 7 - 13. 5: 4 × 5 - 13. 6: 42 : 7. 7: 7 × 8 - 49.
 */
export function makeSum(step: number, rnd: () => number): Sum {
  const k = Math.max(0, Math.min(SUM_STEPS - 1, Math.floor(step)));
  switch (k) {
    case 0: {
      const answer = int(rnd, 3, 9);
      const a = int(rnd, 1, answer - 1);
      return { terms: [a, answer - a], ops: ['+'], answer };
    }
    case 1: {
      const answer = int(rnd, 2, 7);
      const b = int(rnd, 1, 9 - answer);
      return { terms: [answer + b, b], ops: ['-'], answer };
    }
    case 2: {
      const answer = int(rnd, 2, 9);
      const b = int(rnd, Math.max(3, 11 - answer), 9);
      return { terms: [answer + b, b], ops: ['-'], answer };
    }
    case 3: {
      const answer = int(rnd, 2, 9);
      const b = int(rnd, 12, 39);
      return { terms: [b + answer, b], ops: ['-'], answer };
    }
    case 4: {
      const answer = int(rnd, 2, 9);
      const a = int(rnd, 10, 19);
      const b = int(rnd, 2, 9);
      return { terms: [a, b, a + b - answer], ops: ['+', '-'], answer };
    }
    case 5: {
      const answer = int(rnd, 2, 8);
      const a = int(rnd, 3, 6);
      const b = int(rnd, 3, 6);
      return { terms: [a, b, a * b - answer], ops: ['×', '-'], answer };
    }
    case 6: {
      const answer = int(rnd, 2, 9);
      const b = int(rnd, Math.max(3, Math.ceil(12 / answer)), 9);
      return { terms: [answer * b, b], ops: [':'], answer };
    }
    default: {
      const answer = int(rnd, 2, 9);
      const a = int(rnd, 6, 9);
      const b = int(rnd, 6, 9);
      return { terms: [a, b, a * b - answer], ops: ['×', '-'], answer };
    }
  }
}
