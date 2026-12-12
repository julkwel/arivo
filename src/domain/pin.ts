import { pbkdf2Async } from '@noble/hashes/pbkdf2.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils.js';

/** Length of a new PIN. PINs migrated from v1 may have 4 or 5 digits. */
export const PIN_LENGTH = 6;
/**
 * PBKDF2 cost, stored in each record so it can change without breaking old PINs.
 * Pure JS on Hermes: about 1 s per 10 000 in a dev build, less in release. The real
 * protection is SecureStore plus the attempt delays; a 6-digit PIN cannot resist an
 * offline brute force whatever the cost.
 */
export const PIN_ITERATIONS = 10_000;
/** Wrong PINs allowed before the delays start. */
export const FREE_ATTEMPTS = 5;
const FIRST_DELAY_MS = 30_000;
const MAX_DELAY_MS = 60 * 60_000;

/** What is stored in SecureStore: never the PIN, only its salted PBKDF2-SHA256 hash. */
export interface PinRecord {
  v: 1;
  kdf: 'pbkdf2-sha256';
  iterations: number;
  /** Hex. */
  salt: string;
  /** Hex, 32 bytes. */
  hash: string;
  /** Number of digits, so the lock screen checks as soon as the PIN is complete. */
  length: number;
}

export interface Attempts {
  /** Wrong PINs in a row. */
  failures: number;
  /** Epoch ms before which no PIN is checked. */
  until: number;
}

export const NO_ATTEMPTS: Attempts = { failures: 0, until: 0 };

export function isValidPin(pin: string): boolean {
  return new RegExp(`^\\d{${PIN_LENGTH}}$`).test(pin);
}

async function derive(pin: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  return pbkdf2Async(sha256, utf8ToBytes(pin), salt, { c: iterations, dkLen: 32, asyncTick: 100 });
}

/** `salt` comes from a CSPRNG (16 bytes). */
export async function hashPin(pin: string, salt: Uint8Array, iterations = PIN_ITERATIONS): Promise<PinRecord> {
  if (!/^\d{4,6}$/.test(pin)) throw new Error('invalid PIN');
  if (salt.length < 16) throw new Error('salt too short');
  return {
    v: 1,
    kdf: 'pbkdf2-sha256',
    iterations,
    salt: bytesToHex(salt),
    hash: bytesToHex(await derive(pin, salt, iterations)),
    length: pin.length,
  };
}

/** Compares in constant time, so the timing does not tell how many bytes matched. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

export async function verifyPin(pin: string, record: PinRecord): Promise<boolean> {
  if (pin.length !== record.length) return false;
  return sameBytes(await derive(pin, hexToBytes(record.salt), record.iterations), hexToBytes(record.hash));
}

/** v1 stored SHA-256("salt:pin") in the settings table; it is replaced at the first unlock. */
export function verifyLegacyPin(pin: string, salt: string, hash: string): boolean {
  if (!hash) return false;
  return sameBytes(sha256(utf8ToBytes(`${salt}:${pin}`)), hexToBytes(hash));
}

const HEX = /^(?:[0-9a-f]{2})+$/;

/** null for a missing or damaged record. */
export function parsePinRecord(raw: string | null): PinRecord | null {
  if (!raw) return null;
  try {
    const r = JSON.parse(raw) as Partial<PinRecord>;
    const valid =
      r.v === 1 &&
      r.kdf === 'pbkdf2-sha256' &&
      Number.isSafeInteger(r.iterations) &&
      r.iterations! > 0 &&
      typeof r.salt === 'string' &&
      HEX.test(r.salt) &&
      typeof r.hash === 'string' &&
      HEX.test(r.hash) &&
      r.hash.length === 64 &&
      Number.isInteger(r.length) &&
      r.length! >= 4 &&
      r.length! <= 6;
    return valid ? (r as PinRecord) : null;
  } catch {
    return null;
  }
}

/** Delay after `failures` wrong PINs in a row: none for the first 5, then 30 s doubling up to 1 h. */
export function lockoutMs(failures: number): number {
  if (failures < FREE_ATTEMPTS) return 0;
  return Math.min(FIRST_DELAY_MS * 2 ** (failures - FREE_ATTEMPTS), MAX_DELAY_MS);
}

export function recordFailure(a: Attempts, now: number): Attempts {
  const failures = a.failures + 1;
  return { failures, until: now + lockoutMs(failures) };
}

/** Time left before the next PIN can be checked; 0 when allowed. */
export function waitMs(a: Attempts, now: number): number {
  return Math.max(0, a.until - now);
}

export function parseAttempts(raw: string | null): Attempts {
  if (!raw) return NO_ATTEMPTS;
  try {
    const a = JSON.parse(raw) as Partial<Attempts>;
    if (Number.isSafeInteger(a.failures) && a.failures! >= 0 && Number.isFinite(a.until)) {
      return { failures: a.failures!, until: a.until! };
    }
  } catch {
    // Damaged: start over rather than lock the owner out.
  }
  return NO_ATTEMPTS;
}
