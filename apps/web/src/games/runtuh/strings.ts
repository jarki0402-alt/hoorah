/**
 * Every player-facing text of Lantai Runtuh (Indonesian, no em dash). Code stays English.
 */
import type { ColorId, Op, Sum, SymbolId } from './arena';
import type { Call, Rule } from './logic';

export function formatSeconds(s: number): string {
  return `0:${String(Math.max(0, Math.ceil(s - 1e-6))).padStart(2, '0')}`;
}

export function formatGap(s: number): string {
  return `${Math.max(0.1, s).toFixed(1).replace('.', ',')} dtk`;
}

export const COLOR_NAMES: Record<ColorId, string> = {
  merah: 'MERAH',
  biru: 'BIRU',
  hijau: 'HIJAU',
  kuning: 'KUNING',
};

export const SYMBOL_NAMES: Record<SymbolId, string> = {
  bintang: 'BINTANG',
  bulan: 'BULAN',
  hati: 'HATI',
  segitiga: 'SEGITIGA',
};

const OP_TEXT: Record<Op, string> = { '+': '+', '-': '−', '×': '×', ':': ':' };

/** "14 − 7", "4 × 5 − 13", "42 : 7". */
export const sumText = (s: Sum) =>
  s.terms.map((t, i) => (i === 0 ? String(t) : `${OP_TEXT[s.ops[i - 1]!]} ${t}`)).join(' ');

export const STR = {
  gameTitle: 'LANTAI RUNTUH',
  noShell: 'Lantai Runtuh harus dibuka dari aplikasi Kacawbalaw.',
  loadFailed: 'Gagal memuat Lantai Runtuh. Periksa koneksi lalu buka lagi.',

  rules: {
    acak: { name: 'Kotak acak', desc: 'Petak berkedip putih lalu jatuh. Lari ke petak yang tenang.' },
    angka: { name: 'Angka', desc: 'Hitung soal di layar, lalu berdiri di petak jawabannya.' },
    warna: { name: 'Warna', desc: 'Berdiri di petak berwarna yang disebut layar.' },
    simbol: { name: 'Simbol', desc: 'Cari simbol yang disebut. Warnanya mengecoh!' },
    diam: { name: 'Jangan diam', desc: 'Petak yang kamu injak terlalu lama retak. Terus bergerak!' },
    gelombang: { name: 'Gelombang', desc: 'Satu sisi panggung tersapu. Lari ke sisi seberang.' },
    gelap: { name: 'Gelap', desc: 'Lampu padam. Petak aman menyala sebentar: ingat dan lari!' },
    campur: {
      name: 'Campur',
      desc: 'Warna dan soal sekaligus: cari petak berwarna itu yang angkanya benar.',
    },
  } satisfies Record<Rule, { name: string; desc: string }>,

  roundOf: (no: number, total: number) =>
    total > 1 && no === total - 1 ? 'Babak terakhir' : `Babak ${no + 1}/${total}`,
  roundTitle: (no: number, rule: Rule) => `Babak ${no + 1}: ${STR.rules[rule].name}`,
  double: 'Poin x2',
  alive: (n: number, total: number) => `Bertahan ${n}/${total}`,

  /** Main screen instruction for the current moment. */
  callHead: 'Berdiri di',
  callSum: 'Jawab',
  callMix: 'Petak berwarna dengan jawaban',
  /** Intro card notes (Seru and Gila): the first call's numbers, and the stakes of the final. */
  callNote: (seconds: number, safe: number) =>
    `Waktu ${String(seconds).replace('.', ',')} dtk, cuma ${safe} petak aman.`,
  finalNote: (forfeit: boolean) =>
    forfeit ? 'Babak terakhir! Poin x2, tapi jatuh berarti poin hangus.' : 'Babak terakhir! Poin x2.',
  callDarkShow: 'Ingat petak yang menyala!',
  callDarkCount: 'Lari ke petak tadi!',
  ruleLive: {
    acak: 'Hindari petak berkedip',
    diam: 'Terus bergerak!',
    gelombang: 'Lari dari sisi merah!',
  } as Partial<Record<Rule, string>>,
  callTarget: (c: Call): string =>
    c.color && c.sum
      ? `${COLOR_NAMES[c.color]} · ${sumText(c.sum)} = ?`
      : c.color
        ? COLOR_NAMES[c.color]
        : c.symbol
          ? SYMBOL_NAMES[c.symbol]
          : c.sum
            ? `${sumText(c.sum)} = ?`
            : '',

  /* Call-outs */
  go: 'MULAI!',
  drop: 'RUNTUH!',
  pushFloat: 'DORONG!',
  whiff: 'Meleset!',
  fallToast: (name: string, next: number | null) =>
    next === null ? `${name} jatuh` : `${name} jatuh · ikut lagi babak ${next + 1}`,
  pushedOff: (by: string, name: string) => `${by} mendorong ${name}!`,
  nearMiss: (name: string, gap: string) => `Nyaris! Petak ${name} runtuh ${gap} setelah dia pindah`,
  almost: (name: string, gap: string) => `Hampir! ${name} kurang ${gap} lagi`,
  lastCall: 'Panggilan terakhir!',
  roundDone: 'Babak selesai',
  survivors: (n: number) =>
    n === 0 ? 'Semua jatuh!' : n === 1 ? '1 pemain bertahan' : `${n} pemain bertahan`,
  /** Appended to the round summary for the longest survival run (2 or more). */
  streakNote: (name: string, n: number) => ` · ${name} bertahan ${n}x beruntun`,
  pointsPlus: (n: number) => `+${n}`,
  finalTitle: 'Papan skor',
  finalSub: 'Total 7 babak menentukan juara',
  totalCol: 'Total',
  roundCol: (i: number) => `B${i + 1}`,
  help: 'Joystick untuk pindah petak. DORONG menggeser pemain di dekatmu, lalu jeda 3 detik.',
  offline: 'Terputus',

  /* Phone */
  push: 'DORONG',
  statScore: 'Skor',
  statRank: 'Peringkat',
  statTime: 'Waktu',
  phoneRule: {
    acak: 'Hindari petak berkedip',
    angka: 'Berdiri di jawaban',
    warna: 'Berdiri di warna',
    simbol: 'Berdiri di simbol',
    diam: 'Terus bergerak!',
    gelombang: 'Lari dari sisi merah',
    gelap: 'Ingat petak yang menyala',
    campur: 'Warna dan jawaban sekaligus',
  } satisfies Record<Rule, string>,
  phoneCall: (c: Call): string =>
    c.color && c.sum
      ? `Petak ${COLOR_NAMES[c.color].toLowerCase()}: ${sumText(c.sum)}`
      : c.color
        ? `Berdiri di ${COLOR_NAMES[c.color].toLowerCase()}`
        : c.symbol
          ? `Berdiri di ${SYMBOL_NAMES[c.symbol].toLowerCase()}`
          : c.sum
            ? `Jawab: ${sumText(c.sum)}`
            : 'Lari ke petak tadi!',
  hint: 'Geser untuk pindah petak',
  introTitle: (no: number, rule: Rule) => STR.roundTitle(no, rule),
  fellTitle: 'Kamu jatuh!',
  almostTitle: 'Hampir!',
  almostSub: (gap: string) => `Kurang ${gap} lagi ke petak aman.`,
  fellSub: (next: Rule | null, no: number, kept: boolean) =>
    `${kept ? '' : 'Poin babak ini hangus. '}${
      next ? `Ikut lagi di babak ${no + 2}: ${STR.rules[next].name}.` : 'Tunggu hasil akhir.'
    }`,
  fellStat: 'Poin babak ini',
  waitTitle: 'Babak sedang berjalan',
  waitSub: 'Kamu ikut di babak berikutnya.',
  endTitle: (pts: number) => `+${pts} poin`,
  endSub: (survived: boolean, streak: number, kept: boolean) =>
    survived
      ? streak >= 2
        ? `Bertahan ${streak} babak beruntun!`
        : 'Kamu bertahan sampai akhir babak!'
      : kept
        ? 'Poinmu tetap tersimpan.'
        : 'Jatuh: poin babak ini hangus.',
  finalPhone: 'Lihat papan skor di layar',
  spectatorTitle: 'Babak sedang berjalan',
  spectatorSub: 'Kamu ikut di babak berikutnya.',

  /* Final result */
  winner: (name: string) => `${name} juara Lantai Runtuh!`,
  winnerSub: 'Total skor dari 7 babak',
  resultPhoneTitle: (rank: number) => (rank === 1 ? 'Juara panggung!' : `Peringkat ${rank}`),
  resultPhoneSub: (survived: number, rounds: number) => `Bertahan di ${survived} dari ${rounds} babak`,
  statSurvived: 'Bertahan',
  statFalls: 'Jatuh',

  awards: {
    king: { title: 'Raja Bertahan', desc: (n: number) => `Bertahan di ${n} babak` },
    pusher: { title: 'Jago Dorong', desc: (n: number) => `Menjatuhkan ${n} pemain` },
    slick: { title: 'Paling Licin', desc: (n: number) => `Lolos tipis ${n} kali` },
    eagle: { title: 'Mata Elang', desc: () => 'Bertahan di babak Gelap' },
    dancer: { title: 'Penari Panggung', desc: (m: number) => `Bergerak ${m} m` },
    busy: { title: 'Tangan Usil', desc: (n: number) => `Mendorong ${n} kali` },
    brave: { title: 'Pantang Menyerah', desc: (n: number) => `Jatuh ${n} kali, tetap bangkit` },
    calm: { title: 'Si Kalem', desc: () => 'Tenang di tengah keributan' },
  },
};
