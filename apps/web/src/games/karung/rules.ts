/**
 * Balap Karung difficulty (PRD 6.6): what Santai, Seru and Gila change, and how a match escalates
 * over three acts (first race, middle races, final race). Pure data plus small helpers; the match
 * reads them, nothing here keeps state.
 *
 *  - Santai: today's race. The song's 98 bpm all the way, a forgiving ±120 ms beat window.
 *  - Seru:   ±100 ms. The first race on the song's tempo with one "Lubang!" (a hole you clear with
 *            a double hop: on the beat, then on the half beat), later races start faster and speed
 *            up every two bars, with more holes and "Tahan!" rests where tapping trips you.
 *  - Gila:   ±85 ms, up to 140 bpm, more holes, more rests and longer tumbles.
 */
import { byLevel, type Level } from '../common/level';

/** 1 = first race, 2 = middle races, 3 = the final race. */
export type Act = 1 | 2 | 3;
export type PerAct<T> = readonly [T, T, T];

/** How often beats are rests ("Tahan!"): never, the last beat of every 4th bar, or more. */
export type RestPlan = 'none' | 'light' | 'heavy';

export interface RaceRules {
  /** Tempo at the countdown and the go beat. */
  startBpm: number;
  /** Tempo rises by `stepBpm` every `stepBeats` beats after the go beat, up to this. */
  endBpm: number;
  stepBpm: number;
  rests: RestPlan;
  /** Holes ("Lubang!") at these distances (metres from the start). */
  holes: readonly number[];
}

export interface LevelRules {
  /** A tap within this many ms of a beat is on the beat (never below ~80 ms: network jitter). */
  beatWindowMs: number;
  /** A tap up to this many ms past the window is a near miss ("Hampir!"): still a short hop. */
  nearMissMs: number;
  stumbleMs: number;
  /** Tempo steps every this many beats (two bars). */
  stepBeats: number;
  races: PerAct<RaceRules>;
}

/** Bars at the start of a race that never have rests, so everyone finds the beat first. */
export const REST_FREE_BARS = 2;
export const BEATS_PER_BAR = 4;
/** The song's written tempo: a race that stays on it keeps the music on the beat grid. */
export const SONG_BPM = 98;

const steady = (holes: readonly number[] = []): RaceRules => ({
  startBpm: SONG_BPM,
  endBpm: SONG_BPM,
  stepBpm: 0,
  rests: 'none',
  holes,
});

const SANTAI: LevelRules = {
  beatWindowMs: 120,
  nearMissMs: 70,
  stumbleMs: 1_500,
  stepBeats: 8,
  races: [steady(), steady(), steady()],
};

const SERU: LevelRules = {
  beatWindowMs: 100,
  nearMissMs: 70,
  stumbleMs: 1_600,
  stepBeats: 8,
  races: [
    steady([30]),
    { startBpm: 104, endBpm: 116, stepBpm: 4, rests: 'light', holes: [18, 36] },
    { startBpm: 112, endBpm: 128, stepBpm: 4, rests: 'light', holes: [14, 28, 40] },
  ],
};

const GILA: LevelRules = {
  beatWindowMs: 85,
  nearMissMs: 70,
  stumbleMs: 1_800,
  stepBeats: 8,
  races: [
    { startBpm: 104, endBpm: 116, stepBpm: 4, rests: 'light', holes: [16, 34] },
    { startBpm: 114, endBpm: 128, stepBpm: 5, rests: 'heavy', holes: [12, 25, 38] },
    { startBpm: 122, endBpm: 140, stepBpm: 6, rests: 'heavy', holes: [10, 20, 30, 42] },
  ],
};

export function rulesFor(level: Level): LevelRules {
  return byLevel(level, { santai: SANTAI, seru: SERU, gila: GILA });
}

/** Which act a race belongs to: the final race is always act 3. */
export function actOf(race: number, totalRaces: number): Act {
  if (race >= totalRaces) return 3;
  return race <= 1 ? 1 : 2;
}

export function perAct<T>(values: PerAct<T>, act: Act): T {
  return act === 1 ? values[0] : act === 2 ? values[1] : values[2];
}

/**
 * Is beat `k` of the race (0 = the go beat) a rest? Light: the last beat of every 4th bar.
 * Heavy: also the last beat of every other bar, and the last two beats of every 4th bar.
 */
export function isRestBeat(plan: RestPlan, k: number): boolean {
  if (plan === 'none' || k < REST_FREE_BARS * BEATS_PER_BAR) return false;
  const bar = Math.floor(k / BEATS_PER_BAR);
  const pos = k % BEATS_PER_BAR;
  if (plan === 'light') return bar % 4 === 3 && pos === 3;
  if (bar % 4 === 3) return pos >= 2;
  return bar % 2 === 1 && pos === 3;
}

/** The race keeps the song's tempo the whole way (so the music can stay on). */
export function onSongTempo(race: RaceRules): boolean {
  return race.startBpm === SONG_BPM && race.endBpm === SONG_BPM;
}
