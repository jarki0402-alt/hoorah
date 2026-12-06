/**
 * Kartu Siasat: secret cards held on the phone (Seru and Gila, PRD 6.6). Nobody else sees which
 * cards a player holds, only how many. Two kinds:
 * - `play`: used by the holder on their own turn, before rolling (one per turn).
 * - `auto`: waits in the hand and fires by itself the moment it applies, then it is gone.
 * Texts live in strings.ts (SIASAT_TEXT).
 */
import type { Level } from '../common/level';

export type SiasatId = 'asuransi' | 'pengacara' | 'kenalan' | 'pesta' | 'segel' | 'audit';

export type SiasatKind = 'play' | 'auto';

export const SIASAT_KIND: Record<SiasatId, SiasatKind> = {
  /** The next rent of Rp 100 rb or more is halved. */
  asuransi: 'auto',
  /** The next takeover of one of the holder's cities is blocked (the visitor keeps the money). */
  pengacara: 'auto',
  /** The next trip to Pos Tilang is waved off. */
  kenalan: 'auto',
  /** Rent on all of the holder's properties ×2 until their next turn. */
  pesta: 'play',
  /** The richest rival's dearest property collects no rent until the holder's next turn. */
  segel: 'play',
  /** The richest rival pays the bank a share of their cash. */
  audit: 'play',
};

/** Rent at or above this is what Asuransi waits for (small rents don't use it up). */
export const ASURANSI_MIN_RENT = 100;
/** Audit Pajak: share of the target's cash, rounded up to Rp 10 rb, and the least it takes. */
export const AUDIT_SHARE = 0.15;
export const AUDIT_MIN = 50;

/** The cards in each level's deck (Santai has none). Gila adds the nasty ones. */
export const SIASAT_DECK: Record<Level, readonly SiasatId[]> = {
  santai: [],
  seru: ['asuransi', 'pengacara', 'kenalan', 'pesta', 'segel', 'asuransi', 'pesta', 'kenalan'],
  gila: [
    'asuransi',
    'pengacara',
    'kenalan',
    'pesta',
    'segel',
    'audit',
    'segel',
    'audit',
    'pesta',
    'pengacara',
  ],
};

/** What Audit Pajak takes from a player holding `cash`. */
export function auditAmount(cash: number): number {
  return Math.max(AUDIT_MIN, Math.ceil((cash * AUDIT_SHARE) / 10) * 10);
}
