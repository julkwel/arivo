import { plain } from './crypto';

/** Words asked back before a family is created (docs §6.4): proof they were written down. */
export const CHECKED_WORDS = 3;

/** Distinct positions (0-11) of the words to ask back, in order. */
export function pickWordsToCheck(random: (bytes: number) => Uint8Array, count = 12): number[] {
  const picked = new Set<number>();
  while (picked.size < CHECKED_WORDS) {
    for (const b of random(8)) {
      // 252 = 21 × 12: no bias towards the first positions.
      if (b < 252 && picked.size < CHECKED_WORDS) picked.add(b % count);
    }
  }
  return [...picked].sort((a, b) => a - b);
}

/** A typed word against the expected one, accents, case and spaces ignored. */
export const sameWord = (expected: string, typed: string) => plain(typed.trim()) === plain(expected) && typed.trim() !== '';

export type Ago = { unit: 'now' } | { unit: 'minutes' | 'hours' | 'days'; n: number };

/** How long ago an ISO time was, rounded down ("synced 5 min ago"). */
export function ago(iso: string, nowMs: number): Ago {
  const minutes = Math.floor((nowMs - Date.parse(iso)) / 60_000);
  if (!(minutes >= 1)) return { unit: 'now' };
  if (minutes < 60) return { unit: 'minutes', n: minutes };
  if (minutes < 24 * 60) return { unit: 'hours', n: Math.floor(minutes / 60) };
  return { unit: 'days', n: Math.floor(minutes / (24 * 60)) };
}
