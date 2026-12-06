/**
 * "Tiket Emas" (golden ticket): the promo break between games in a free room.
 * Bright summer pop in C major, 126 bpm, straight. A steelpan sings the hook over ukulele off-beat
 * chops, a round electric bass and a punchy four-on-the-floor; the glockenspiel sparkles in the
 * breakdown. Every part is on tier 0: a break is only 5–30 seconds, so it starts at full energy.
 * Form: intro(1) → A(8) → B(8) → C(8), looping to A (24 bars ≈ 46 s). The one-bar intro is left
 * thin so the logo jingle (sfx "ad-jingle") rings clear over it.
 */

import {
  BASS_ELECTRIC,
  CLAP,
  GLOCK,
  HAT,
  KICK_PUNCH,
  SNARE,
  STEELPAN,
  TAMBOURINE,
  UKULELE,
} from '../presets';
import type { Song } from '../synth';

const CHOP = { loop: '..x...x...x...x.', fill: '..x...x...x.x.x.', every: 4 };
const BASS = { loop: '1...1.5.1...5.8.', fill: '1...1.5.1.5.8.5.', every: 4 };
const KICKS = { loop: 'x...x...x...x...', fill: 'x...x...x...x.xx', every: 8 };
const SNARES = { loop: '....x.......x...', fill: '....x.......x.xx', every: 4 };
const HATS = '..x...x...x...x.';
const TAMB = 'x.x.x.x.x.x.x.x.';

const TUNE_A = `e5 - g5 - c6 - - . b5 . c6 . g5 - - . | d5 - g5 - b5 - - . a5 . b5 . g5 - - . |
                c5 - e5 - a5 - - . g5 . a5 . e5 - - . | f5 . f5 . a5 . c6 . a5 - g5 - f5 - - . |
                e5 - g5 - c6 - - . d6 . e6 . c6 - - . | b5 - d6 - g6 - - . f6 . e6 . d6 - - . |
                c6 . a5 . f5 . a5 . c6 - d6 - c6 - a5 - | b5 - - . d6 - - . g6 - - - - - - .`;

const TUNE_B = `a5 . a5 . c6 . a5 . f6 - - . e6 . c6 . | b5 . b5 . d6 . b5 . g6 - - . f6 . d6 . |
                g5 . b5 . e6 - - . g6 - - . e6 - - . | a5 - c6 - e6 - a6 - - - g6 - e6 - - . |
                f6 . e6 . c6 . a5 . c6 . a5 . f5 - - . | g5 . b5 . d6 . g6 . f6 - e6 - d6 - - . |
                e6 - - - c6 - - - g5 - - - c6 - - - | c6 . . . e6 . . . g6 - - - - - - .`;

const SPARKLE = { loop: '1.3.5.8.5.3.1.3.', fill: '1.3.5.8.1.3.5.8.', every: 4 };

export const iklan: Song = {
  id: 'iklan',
  title: 'Tiket Emas',
  bpm: 126,
  gain: 0.86,
  inst: {
    lead: { ...STEELPAN, level: 0.26, pan: 0.12, rev: 0.16, range: [64, 96] },
    glock: { ...GLOCK, level: 0.14, pan: -0.2, rev: 0.2, range: [72, 100] },
    uke: { ...UKULELE, level: 0.2, pan: -0.28, rev: 0.08 },
    bass: { ...BASS_ELECTRIC, level: 0.28 },
    kick: { ...KICK_PUNCH, level: 0.38 },
    snare: { ...SNARE, level: 0.22, rev: 0.06 },
    clap: { ...CLAP, level: 0.14, pan: 0.1, rev: 0.1 },
    hat: { ...HAT, level: 0.14, pan: 0.3 },
    tamb: { ...TAMBOURINE, level: 0.12, pan: -0.3 },
  },
  sections: {
    intro: {
      bars: 1,
      chords: 'C',
      parts: {
        kick: 'x...............',
        bass: '1...............',
      },
    },
    A: {
      bars: 8,
      chords: 'C | G | Am | F | C | G | F | G',
      parts: {
        lead: TUNE_A,
        uke: CHOP,
        bass: BASS,
        kick: KICKS,
        snare: SNARES,
        clap: '....x.......x...',
        hat: HATS,
      },
    },
    B: {
      bars: 8,
      chords: 'F | G | Em | Am | F | G | C | C',
      parts: {
        lead: TUNE_B,
        uke: CHOP,
        bass: { loop: '1.1...5.1.1.8.5.', fill: '1.1...5.1.5.8.5.', every: 4 },
        kick: KICKS,
        snare: SNARES,
        clap: '....x.......x...',
        hat: HATS,
        tamb: TAMB,
      },
    },
    C: {
      bars: 8,
      chords: 'Am | F | C | G | Am | F | G | G',
      parts: {
        glock: SPARKLE,
        uke: { loop: 'x.....x.....x...', fill: 'x...x...x.x.x.x.', every: 4 },
        bass: { loop: '1.......5.......', fill: '1...1...5.5.8.8.', every: 4 },
        kick: { loop: 'x.......x.......', fill: 'x...x...x.x.xxxx', every: 4 },
        hat: HATS,
        tamb: TAMB,
      },
    },
  },
  form: ['intro', 'A', 'B', 'C'],
  loopFrom: 1,
};
