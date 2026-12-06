/**
 * Every player-facing text of Seluncur Es (Indonesian, no em dash). Code stays English.
 */
import type { ArenaKind, FallCause } from './logic';

export function formatGap(m: number): string {
  return `${Math.max(1, Math.round(m * 100))} cm`;
}

/** Where a vector points on the main screen's top view (x right, y down): kanan, kiri atas... */
export function windWord(x: number, y: number): string {
  const h = x >= 0 ? 'kanan' : 'kiri';
  const v = y >= 0 ? 'bawah' : 'atas';
  if (Math.abs(x) > Math.abs(y) * 2) return h;
  if (Math.abs(y) > Math.abs(x) * 2) return v;
  return `${h} ${v}`;
}

const ARENA_NAME: Record<ArenaKind, string> = {
  open: 'Es polos',
  rocks: 'Batu pantul',
  hole: 'Lubang tengah',
  wind: 'Angin kencang',
  storm: 'Badai kutub',
};

const ARENA_DESC: Record<ArenaKind, string> = {
  open: 'Tarik ketapel di HP, lepas untuk mengunci. Semua meluncur bersamaan.',
  rocks: 'Batu beku di atas es. Pantulkan dirimu, atau lawan, dari batu!',
  hole: 'Ada lubang di tengah. Tengah bukan tempat aman lagi!',
  wind: 'Angin membelokkan setiap luncuran dan esnya lebih licin. Bidik melawan angin!',
  storm: 'Angin, batu, dan es licin sekaligus.',
};

export const STR = {
  gameTitle: 'SELUNCUR ES',
  noShell: 'Seluncur Es harus dibuka dari aplikasi Kacawbalaw.',
  loadFailed: 'Gagal memuat Seluncur Es. Periksa koneksi lalu buka lagi.',

  /* Main screen */
  roundOf: (i: number, n: number) => `RONDE ${i + 1}/${n}`,
  roundCard: (i: number, n: number) => `Ronde ${i + 1} dari ${n}`,
  roundName: (final: boolean) => (final ? 'Ronde penentuan' : 'Siap meluncur?'),
  roundDesc: (final: boolean) =>
    final
      ? 'Poin ganda! Juara bisa berganti di luncuran penutup.'
      : 'Tarik ketapel di HP, lepas untuk mengunci. Semua meluncur bersamaan.',
  arenaName: ARENA_NAME,
  arenaDesc: ARENA_DESC,
  smaller: 'Es lebih kecil dari ronde lalu.',
  finalDesc: (kind: ArenaKind) =>
    kind === 'open'
      ? 'Poin ganda! Juara bisa berganti di luncuran penutup.'
      : `Poin ganda! ${ARENA_DESC[kind]}`,
  blindLine: 'Bidikan lawan tidak terlihat sampai meluncur.',
  /** HUD pill of the floe ('' on open ice). */
  arenaPill: (kind: ArenaKind, wx: number, wy: number) =>
    kind === 'wind' || kind === 'storm'
      ? `Angin ke ${windWord(wx, wy)}`
      : kind === 'open'
        ? ''
        : ARENA_NAME[kind],
  blindPill: 'Bidikan rahasia',
  double: 'POIN GANDA',
  shotLine: (shot: number, shrinks: boolean) =>
    shrinks ? `Luncuran ${shot}, es mengecil` : `Luncuran ${shot}`,
  aimTitle: 'BIDIK!',
  aimSub: 'Tarik di HP',
  slideTitle: 'MELUNCUR!',
  onIce: 'di atas es',
  locked: (n: number) => `${n} terkunci`,
  statusLocked: 'Terkunci',
  statusAiming: 'Bidik...',
  statusOut: 'Tercebur',
  statusWait: 'Menunggu',
  statusSafe: 'Bertahan',
  hit: 'DUK!',
  splash: 'BYUR!',
  crack: 'ES RETAK!',
  nearMiss: (name: string, gap: string) => `NYARIS JATUH! ${name} berhenti ${gap} dari tepi`,
  fallToast: (name: string) => `${name} tercebur!`,
  holeToast: (name: string) => `${name} masuk lubang es!`,
  crackToast: (name: string) => `${name} hanyut bersama es yang patah!`,
  pushedOff: (by: string, name: string) => `${by} menyundul ${name} ke laut!`,
  roundDone: 'Ronde selesai',
  winnerRound: (name: string) => `${name} terakhir di atas es!`,
  winnerStreak: (name: string, n: number) => `${name} menang ${n} ronde beruntun!`,
  nobodyRound: 'Semua tercebur bersamaan!',
  pointsPlus: (n: number) => `+${n}`,
  scoreTitle: 'Poin',
  finalTitle: 'Juara Kutub',
  finalSub: 'Total poin semua ronde',
  roundCol: (i: number) => `R${i + 1}`,
  totalCol: 'Total',
  help: 'Tarik ke belakang di HP: arah dan kekuatan. Lepas untuk mengunci. Waktu habis, semua meluncur!',

  /* Phone */
  phoneEyebrow: (round: number, shot: number) => `Ronde ${round + 1} · luncuran ${shot}`,
  phoneAim: 'Bidik dan lepas!',
  phoneSlide: 'Meluncur!',
  phoneHint: 'Bidikan dikunci di HP. Sinyal lambat tidak merugikan.',
  phoneHintBlind: 'Bidikan rahasia: lepas sebelum waktu habis, atau kamu diam di tempat!',
  phoneTwist: {
    rocks: 'Ada batu di es: pantulkan dirimu dari batu.',
    hole: 'Awas lubang di tengah es!',
  } as Partial<Record<ArenaKind, string>>,
  phoneWind: (dir: string) => `Angin bertiup ke ${dir}. Bidik melawan angin!`,
  locksOf: (n: number, of: number) => `${n} dari ${of} sudah terkunci`,
  watchSlide: 'Lihat layar!',
  introTitle: (i: number, n: number) => `Ronde ${i + 1} dari ${n}`,
  introSubFinal: 'Poin ganda!',
  introSub: 'Siap-siap membidik',
  introArena: (kind: ArenaKind) => ARENA_NAME[kind],
  outTitle: 'Byur! Kamu tercebur',
  outSub: (more: boolean) =>
    more
      ? 'Sorak dari pinggir. Kamu kembali ke es di ronde berikutnya.'
      : 'Sorak dari pinggir sampai juara ditentukan.',
  outCrackTitle: 'Esmu patah!',
  outWhy: (cause: FallCause, by: string) =>
    cause === 'push'
      ? `Disundul ${by} ke laut.`
      : cause === 'hole'
        ? 'Kamu masuk lubang di tengah es.'
        : cause === 'crack'
          ? 'Kamu berdiri di pinggir es yang patah.'
          : 'Kebablasan: luncuranmu terlalu jauh.',
  waitTitle: 'Ronde sedang berjalan',
  waitSub: 'Kamu ikut di ronde berikutnya.',
  statPoints: 'Poin',
  statRound: 'Ronde ini',
  statRank: 'Peringkat',
  endTitle: (pts: number) => `+${pts} poin`,
  endWin: 'Kamu terakhir di atas es!',
  endSub: 'Poinmu tersimpan. Siap ronde berikutnya.',
  endStreak: (n: number) => `Menang ${n} ronde beruntun!`,
  resultPhoneTitle: (rank: number) => (rank === 1 ? 'Juara Kutub!' : `Peringkat ${rank}`),
  resultPhoneSub: (wins: number) =>
    wins > 0 ? `Terakhir berdiri di ${wins} ronde` : 'Tetap licin, tetap seru',
  statWins: 'Menang ronde',
  statKnock: 'Menjatuhkan',
  spectatorTitle: 'Ronde sedang berjalan',
  spectatorSub: 'Kamu ikut di ronde berikutnya.',

  /* Final result */
  winner: (name: string) => `${name} juara Seluncur Es!`,
  winnerSub: (rounds: number) => `Total poin dari ${rounds} ronde`,

  awards: {
    king: { title: 'Raja Kutub', desc: (n: number) => `Terakhir berdiri di ${n} ronde` },
    bumper: { title: 'Penyundul Ulung', desc: (n: number) => `Menjatuhkan ${n} pemain` },
    slick: { title: 'Paling Licin', desc: (n: number) => `Berhenti di bibir es ${n} kali` },
    thunder: { title: 'Tabrakan Petir', desc: () => 'Benturan paling keras' },
    bold: { title: 'Paling Nekat', desc: (n: number) => `${n} luncuran tenaga penuh` },
    skater: { title: 'Peluncur Jauh', desc: (m: number) => `Meluncur ${m} m` },
    brave: { title: 'Pantang Kering', desc: (n: number) => `Tercebur ${n} kali, tetap tersenyum` },
    calm: { title: 'Pinguin Santai', desc: () => 'Tenang di atas es' },
    banker: { title: 'Raja Pantul', desc: (n: number) => `Memantul dari batu ${n} kali` },
    streak: { title: 'Tak Terbendung', desc: (n: number) => `Menang ${n} ronde beruntun` },
  },
};
