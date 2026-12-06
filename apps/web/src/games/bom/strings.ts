/**
 * Every player-facing text of Bom Oper (Indonesian, no em dash). Code and identifiers stay English.
 */
import type { ArenaId } from './arena';
import type { FuseBand, RoundNote } from './logic';

/** Seconds with one decimal, Indonesian style: 12,4. */
const sec = (s: number): string => (Math.round(s * 10) / 10).toFixed(1).replace('.', ',');

const and = (list: readonly string[]): string =>
  list.length <= 1 ? (list[0] ?? '') : `${list.slice(0, -1).join(', ')} dan ${list[list.length - 1]}`;

/** Where (dx, dz) points as seen on the main screen: kanan, kiri atas, bawah... */
export function directionWord(dx: number, dz: number): string {
  const h = dx >= 0 ? 'kanan' : 'kiri';
  const v = dz >= 0 ? 'bawah' : 'atas';
  if (Math.abs(dx) > Math.abs(dz) * 2) return h;
  if (Math.abs(dz) > Math.abs(dx) * 2) return v;
  return `${h} ${v}`;
}

export const STR = {
  gameTitle: 'BOM OPER',
  noShell: 'Bom Oper harus dibuka dari aplikasi Kacawbalaw.',
  loadFailed: 'Gagal memuat Bom Oper. Periksa koneksi lalu buka lagi.',

  arenas: {
    halaman: { name: 'Halaman Rumah', sub: 'Pohon, sumur, dan bangku' },
    pasar: { name: 'Pasar Kaget', sub: 'Lapak berjajar dan peti' },
    atap: { name: 'Atap Gedung', sub: 'Tandon air dan mesin AC' },
  } satisfies Record<ArenaId, { name: string; sub: string }>,

  /* Picker */
  pickEyebrow: 'Bom Oper',
  pickTitle: 'Pilih tempat main',
  pickHint: 'Bom berdetak, waktunya rahasia. Oper sebelum BUM!',
  pickStart: 'Mulai',
  pickWaiting: (host: string) => (host ? `${host} sedang memilih tempat` : 'Host sedang memilih tempat'),
  pickScreenSub: (host: string) => (host ? `${host} memilih di HP` : 'Host memilih di HP'),
  pickNote: (n: number, rounds: number, lives: number) => `${n} pemain · ${rounds} ronde · ${lives} nyawa`,

  roundOf: (no: number, total: number) => `Ronde ${no + 1}/${total}`,
  roundLong: (no: number, total: number) => `Ronde ${no + 1} dari ${total}`,
  brand: (no: number, total: number) => `RONDE ${no + 1}/${total}`,
  finalName: 'Ronde terakhir',
  finalLine: (bombs: number) => (bombs === 2 ? 'Dua bom sekaligus!' : 'Sumbu paling pendek!'),
  roundName: (no: number) => `Ronde ${no + 1}`,
  roundLines: {
    first: 'Bom jatuh ke pemain acak',
    shorter: 'Sumbu makin pendek!',
    two: 'Mulai sekarang: dua bom!',
    final: 'Ronde terakhir',
  } satisfies Record<RoundNote, string>,

  /* Intro card */
  howStick: 'Joystick',
  howStickSub: 'lari, pemegang bom sedikit lebih cepat',
  howPass: 'OPER',
  howPassSub: 'ketuk saat teman di dalam lingkar merah',
  howImmune: 'Kebal 2 detik',
  howImmuneSub: 'bom tidak bisa langsung dioper balik',
  howDash: 'NGEBUT',
  howDashSub: 'lari kencang sebentar untuk kabur atau mengejar',

  /* HUD */
  holderBanner: (names: readonly string[]) => `BOM DI TANGAN ${and(names).toUpperCase()}`,
  dropBanner: 'BOM JATUH...',
  bannerSub: 'Sumbu menyala, waktu rahasia',
  boomBanner: (name: string) => `BUM! ${name.toUpperCase()}`,
  livesLabel: 'Nyawa',
  outPill: 'KELUAR',
  bombPill: 'BOM',
  immunePill: 'KEBAL',

  /* Call-outs */
  passFloat: 'OPER!',
  nearFloat: 'NYARIS!',
  boomFloat: 'BUM!',
  noOneFloat: 'Terlalu jauh',
  missFloat: 'Meleset!',
  dashFloat: 'NGEBUT!',
  escapeFloat: 'LOLOS TIPIS!',
  escapeToast: (names: readonly string[]) => `${and(names)} lolos tipis dari ledakan!`,
  passToast: (a: string, b: string) => `${a} oper ke ${b}`,
  nearToast: (a: string) => `NYARIS! ${a} oper di detik terakhir`,
  boomToast: (name: string) => `BUM! ${name} kehilangan 1 nyawa`,
  outToast: (name: string) => `${name} kehabisan nyawa`,
  finalToast: (two: boolean) => (two ? 'Ronde terakhir: dua bom!' : 'Ronde terakhir: sumbu paling pendek!'),

  /* Score card */
  scoreTitle: (no: number) => `Ronde ${no + 1} selesai`,
  scoreNext: (s: number) => `Ronde berikutnya dalam ${Math.max(0, Math.ceil(s))}`,
  scoreLast: 'Menuju hasil...',
  scoreBoom: (names: readonly string[]) =>
    names.length > 0 ? `BUM di ${and(names)}` : 'Tidak ada yang meledak',

  /* Phone */
  pass: 'OPER',
  passNear: 'Dekat!',
  passFar: 'kejar teman',
  passIdle: 'kabur!',
  passLocked: 'tunggu...',
  dash: 'NGEBUT',
  dashChase: 'kejar',
  dashDodge: 'hindari',
  lockedHint: 'OPER meleset! Tunggu sebentar, sumbu terus menyala',
  statFuse: 'Sumbu',
  fuseBand: { long: 'Panjang', mid: 'Menipis', short: 'Habis!' } satisfies Record<FuseBand, string>,
  fuseAlert: 'Sumbu hampir habis! Oper sekarang',
  fuseSecret: 'Cuma kamu yang tahu sisa sumbunya',
  statStreak: 'Lolos',
  streakValue: (n: number) => `${n}x`,
  holdTitle: 'Kamu pegang bom!',
  runTitle: (names: readonly string[]) => `Kabur! Bom di ${and(names)}`,
  statLives: 'Nyawa',
  statRound: 'Ronde',
  nearestHint: (name: string, steps: number, dir: string) => `${name} ${steps} langkah di ${dir}`,
  immuneHint: (name: string, s: number) => `${name} kebal ${Math.max(1, Math.ceil(s))} detik`,
  chaseHint: 'Kejar teman terdekat lalu ketuk OPER',
  closingHint: (name: string, dir: string) => `${name} mendekat dari ${dir}!`,
  farHint: (name: string) => `${name} masih jauh. Jaga jarak!`,
  nearAlert: 'Dekat! Ketuk OPER',
  dangerAlert: 'Pemegang bom dekat!',
  introPhoneTitle: (no: number) => `Ronde ${no + 1}`,
  introPhoneSub: (note: RoundNote, bombs: number) =>
    note === 'final'
      ? bombs === 2
        ? 'Ronde terakhir: dua bom!'
        : 'Ronde terakhir: sumbu paling pendek!'
      : note === 'two'
        ? 'Mulai sekarang dua bom!'
        : note === 'shorter'
          ? 'Sumbu makin pendek. Bom jatuh sebentar lagi'
          : 'Bom jatuh sebentar lagi',
  dropYou: 'Bom jatuh ke kamu!',
  dropYouSub: 'Siap-siap kejar teman',
  dropOther: 'Bom jatuh...',
  dropOtherSub: (names: readonly string[]) => `Ke ${and(names)}. Siap kabur!`,
  boomYou: 'BUM!',
  boomYouSub: 'Nyawa berkurang satu. Bangun lagi sebentar',
  boomOther: 'Selamat!',
  boomOtherSub: (name: string) => `BUM di ${name}`,
  outTitle: 'Nyawa habis',
  outSub: 'Kamu keluar. Sorakin yang masih bertahan!',
  scorePhone: (no: number) => `Ronde ${no + 1} selesai`,
  scorePhoneSub: (lives: number) => (lives === 1 ? 'Nyawa terakhir, hati-hati!' : `Masih ${lives} nyawa`),
  scorePhoneStreak: (n: number) => `Lolos ${n} ronde beruntun!`,
  spectatorTitle: 'Arena sudah penuh',
  spectatorSub: 'Bom Oper untuk 8 pemain. Sorakin mereka dari sini!',
  resultPhoneTitle: (rank: number) => (rank === 1 ? 'Juara Bom Oper!' : `Peringkat ${rank}`),
  resultPhoneBig: (lives: number) => `${lives} nyawa`,
  resultPhoneSub: (passes: number) => `${passes} kali mengoper`,
  /* Why a place was won or lost (phone result, ranking labels, result subtitle). */
  whyLater: (won: boolean, other: string) =>
    won
      ? `Seri nyawa dengan ${other}, tapi kamu bertahan lebih lama`
      : `Seri nyawa, ${other} bertahan lebih lama`,
  whyHold: (won: boolean, other: string, mine: number, theirs: number) =>
    won
      ? `Seri nyawa dengan ${other}: kamu lebih sebentar pegang bom (${sec(mine)} lawan ${sec(theirs)} detik)`
      : `Seri nyawa: ${other} lebih sebentar pegang bom (${sec(theirs)} lawan ${sec(mine)} detik)`,
  tieLater: (a: string, b: string) => `Seri nyawa: ${a} bertahan lebih lama dari ${b}`,
  tieHold: (a: string, b: string, sa: number, sb: number) =>
    `Seri nyawa: ${a} lebih sebentar pegang bom dari ${b} (${sec(sa)} lawan ${sec(sb)} detik)`,
  rankHold: (lives: number, s: number) => `${lives} nyawa · pegang bom ${sec(s)} dtk`,
  rankOut: (round: number) => `Keluar di ronde ${round}`,
  statPasses: 'Oper',
  statNear: 'Nyaris',

  /* Results */
  winner: (name: string) => `${name} juara Bom Oper!`,
  winnerSub: (arena: ArenaId, rounds: number) => `${STR.arenas[arena].name} · ${rounds} ronde`,
  rankLabel: (lives: number) => `${lives} nyawa`,

  awards: {
    champ: { title: 'Juara Bertahan', desc: (n: number) => `${n} nyawa tersisa di akhir` },
    passer: { title: 'Raja Oper', desc: (n: number) => `${n} kali mengoper bom` },
    slippery: { title: 'Paling Licin', desc: (s: number) => `Cuma memegang bom ${s} detik` },
    near: { title: 'Nyaris Meledak', desc: (n: number) => `${n} oper di detik terakhir` },
    panic: { title: 'Pelari Panik', desc: (m: number) => `Berlari ${m} meter` },
    tough: { title: 'Tahan Banting', desc: () => 'Bertahan dengan nyawa terakhir' },
    escaper: { title: 'Lolos Tipis', desc: (n: number) => `${n} kali selamat di dekat ledakan` },
    streak: { title: 'Tak Tersentuh', desc: (n: number) => `Lolos ${n} ronde beruntun` },
    magnet: { title: 'Magnet Bom', desc: (n: number) => `Kebagian bom ${n} kali` },
    brave: { title: 'Pemberani', desc: () => 'Ikut kejar-kejaran sampai akhir' },
  },
} as const;
