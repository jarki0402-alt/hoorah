/**
 * The beat grid of one race in server time: a tempo that may step up every few beats, and the
 * rest beats. Pure. Beat 0 is the first countdown beat (the anchor); the go beat is `goBeat`.
 * Every tempo change sits on a beat, so between two neighbouring beats the tempo is constant and
 * "nearest beat" is a plain rounding in beat space.
 */
import { isRestBeat, type RestPlan } from './rules';

/** What a computer racer (and anyone else) needs to know about the grid. */
export interface BeatChart {
  /** Server time of the go beat; nothing counts before it. */
  readonly startAt: number;
  /** Server time of beat `beat`. */
  timeOf(beat: number): number;
  /** Fractional beat index at server time `at`. */
  beatAt(at: number): number;
  /** Length of beat `beat` (to the next one) in ms. */
  beatMsAt(beat: number): number;
  /** A rest beat: tapping on it trips the racer. */
  isRest(beat: number): boolean;
}

interface Segment {
  /** First beat of the segment. */
  beat: number;
  /** Server time of that beat. */
  at: number;
  beatMs: number;
}

export interface TempoPlan {
  startBpm: number;
  endBpm: number;
  stepBpm: number;
  /** Beats between two tempo steps, counted from the go beat. */
  stepBeats: number;
  rests: RestPlan;
}

const bpmToMs = (bpm: number): number => 60_000 / bpm;

export class TempoMap implements BeatChart {
  readonly startAt: number;
  private readonly segments: Segment[] = [];

  constructor(
    readonly anchor: number,
    readonly goBeat: number,
    private readonly plan: TempoPlan,
  ) {
    let beat = 0;
    let at = anchor;
    let bpm = plan.startBpm;
    // Countdown and the first stretch at the start tempo, then one segment per step.
    let length = goBeat + plan.stepBeats;
    for (;;) {
      const beatMs = bpmToMs(bpm);
      this.segments.push({ beat, at, beatMs });
      const next = Math.min(plan.endBpm, bpm + plan.stepBpm);
      if (plan.stepBpm <= 0 || next <= bpm) break;
      at += length * beatMs;
      beat += length;
      bpm = next;
      length = plan.stepBeats;
    }
    this.startAt = this.timeOf(goBeat);
  }

  private segmentOfBeat(beat: number): Segment {
    const s = this.segments;
    for (let i = s.length - 1; i > 0; i--) if (beat >= s[i]!.beat) return s[i]!;
    return s[0]!;
  }

  private segmentOfTime(at: number): Segment {
    const s = this.segments;
    for (let i = s.length - 1; i > 0; i--) if (at >= s[i]!.at) return s[i]!;
    return s[0]!;
  }

  timeOf(beat: number): number {
    const seg = this.segmentOfBeat(beat);
    return seg.at + (beat - seg.beat) * seg.beatMs;
  }

  beatAt(at: number): number {
    const seg = this.segmentOfTime(at);
    return seg.beat + (at - seg.at) / seg.beatMs;
  }

  beatMsAt(beat: number): number {
    return this.segmentOfBeat(beat).beatMs;
  }

  /** Tempo (bpm) at server time `at`, rounded. */
  bpmAt(at: number): number {
    return Math.round(60_000 / this.segmentOfTime(at).beatMs);
  }

  /** Index of the tempo segment at server time `at` (0 = start tempo). */
  stepAt(at: number): number {
    const s = this.segments;
    for (let i = s.length - 1; i > 0; i--) if (at >= s[i]!.at) return i;
    return 0;
  }

  /** The ring a phone or screen draws at server time `at`: a beat time and the beat length. */
  ringAt(at: number): { start: number; period: number } {
    const seg = this.segmentOfTime(at);
    return { start: Math.round(seg.at), period: seg.beatMs };
  }

  isRest(beat: number): boolean {
    return isRestBeat(this.plan.rests, beat - this.goBeat);
  }

  /** The closest earlier beat that is not a rest (a streak continues across rests). */
  prevNote(beat: number): number {
    let b = beat - 1;
    while (b > this.goBeat && this.isRest(b)) b--;
    return b;
  }

  /** The next beat after `beat` that is not a rest. */
  nextNote(beat: number): number {
    let b = beat + 1;
    while (this.isRest(b)) b++;
    return b;
  }
}

/** A plain fixed-tempo grid without rests (tests, and anything that needs no tempo changes). */
export function steadyChart(anchor: number, beatMs: number, startAt: number): BeatChart {
  return {
    startAt,
    timeOf: (beat) => anchor + beat * beatMs,
    beatAt: (at) => (at - anchor) / beatMs,
    beatMsAt: () => beatMs,
    isRest: () => false,
  };
}
