/** Promo break between games (AdBreak.tsx): text on the main screen. */
export const AD_STR = {
  eyebrow: 'JEDA SEBENTAR',
  title: 'Kacaw Pass',
  next: 'Berikutnya',
  offer: (trialMinutes: number, trialUsed: boolean) =>
    trialUsed
      ? 'Main sampai 16 orang, 30 game, tanpa iklan. Pakai kode Pass untuk membukanya.'
      : `Main sampai 16 orang, 30 game, tanpa iklan. Coba gratis ${trialMinutes} menit atau pakai kode Pass.`,
  trial: (trialMinutes: number) => `Coba gratis ${trialMinutes} menit`,
  pass: 'Punya kode Pass?',
  newBadge: 'BARU',
  /** The Pass card at the end of the break: one line per benefit, shown one by one. */
  perks: ['Sampai 16 pemain', 'Semua 30 game', 'Tanpa iklan'],
  cardLine: 'Buka semua keseruan',
  remaining: (s: number) => `Game mulai dalam ${s} detik`,
  wait: 'Game berikutnya mulai setelah jeda ini',
} as const;
