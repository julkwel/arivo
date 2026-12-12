import { createHash, pbkdf2Sync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  NO_ATTEMPTS,
  hashPin,
  isValidPin,
  lockoutMs,
  parseAttempts,
  parsePinRecord,
  recordFailure,
  verifyLegacyPin,
  verifyPin,
  waitMs,
} from '../pin';

const SALT = new Uint8Array(16).map((_, i) => i * 7 + 1);
// Low cost keeps the tests fast; the app uses PIN_ITERATIONS.
const COST = 1000;

describe('PIN hash', () => {
  it('only accepts 6 digits for a new PIN', () => {
    expect(isValidPin('123456')).toBe(true);
    for (const pin of ['12345', '1234567', '12a456', ' 23456', '']) expect(isValidPin(pin)).toBe(false);
  });

  it('stores a salted PBKDF2-SHA256 hash, never the PIN', async () => {
    const record = await hashPin('482913', SALT, COST);
    expect(record).toMatchObject({ v: 1, kdf: 'pbkdf2-sha256', iterations: COST, length: 6 });
    expect(record.salt).toBe(Buffer.from(SALT).toString('hex'));
    // Same result as Node's own PBKDF2.
    expect(record.hash).toBe(pbkdf2Sync('482913', Buffer.from(SALT), COST, 32, 'sha256').toString('hex'));
    expect(JSON.stringify(record)).not.toContain('482913');
  });

  it('gives different hashes for the same PIN with different salts', async () => {
    const other = new Uint8Array(16).fill(9);
    expect((await hashPin('482913', SALT, COST)).hash).not.toBe((await hashPin('482913', other, COST)).hash);
  });

  it('verifies the right PIN only', async () => {
    const record = await hashPin('482913', SALT, COST);
    expect(await verifyPin('482913', record)).toBe(true);
    expect(await verifyPin('482914', record)).toBe(false);
    expect(await verifyPin('48291', record)).toBe(false);
    expect(await verifyPin('', record)).toBe(false);
  });

  it('rejects bad input', async () => {
    await expect(hashPin('12ab56', SALT, COST)).rejects.toThrow();
    await expect(hashPin('123456', new Uint8Array(8), COST)).rejects.toThrow();
  });

  it('reads back a stored record and rejects damaged ones', async () => {
    const record = await hashPin('482913', SALT, COST);
    expect(parsePinRecord(JSON.stringify(record))).toEqual(record);
    expect(parsePinRecord(null)).toBeNull();
    expect(parsePinRecord('{oops')).toBeNull();
    expect(parsePinRecord(JSON.stringify({ ...record, hash: 'zz' }))).toBeNull();
    expect(parsePinRecord(JSON.stringify({ ...record, iterations: 0 }))).toBeNull();
    expect(parsePinRecord(JSON.stringify({ ...record, length: 9 }))).toBeNull();
  });

  it('still verifies a v1 PIN (SHA-256 of "salt:pin")', () => {
    const hash = createHash('sha256').update('some-uuid:1234').digest('hex');
    expect(verifyLegacyPin('1234', 'some-uuid', hash)).toBe(true);
    expect(verifyLegacyPin('1235', 'some-uuid', hash)).toBe(false);
    expect(verifyLegacyPin('1234', 'some-uuid', '')).toBe(false);
  });
});

describe('PIN attempts', () => {
  it('lets 5 wrong PINs through, then waits longer each time up to 1 h', () => {
    expect([1, 2, 3, 4].map(lockoutMs)).toEqual([0, 0, 0, 0]);
    expect(lockoutMs(5)).toBe(30_000);
    expect(lockoutMs(6)).toBe(60_000);
    expect(lockoutMs(7)).toBe(120_000);
    expect(lockoutMs(20)).toBe(3_600_000);
  });

  it('locks after the fifth failure until the delay is over', () => {
    let a = NO_ATTEMPTS;
    const t0 = 1_000_000;
    for (let i = 0; i < 4; i++) a = recordFailure(a, t0);
    expect(waitMs(a, t0)).toBe(0);
    a = recordFailure(a, t0);
    expect(a.failures).toBe(5);
    expect(waitMs(a, t0)).toBe(30_000);
    expect(waitMs(a, t0 + 29_999)).toBe(1);
    expect(waitMs(a, t0 + 30_000)).toBe(0);
    a = recordFailure(a, t0 + 30_000);
    expect(waitMs(a, t0 + 30_000)).toBe(60_000);
  });

  it('survives a damaged attempts record', () => {
    expect(parseAttempts(null)).toEqual(NO_ATTEMPTS);
    expect(parseAttempts('nope')).toEqual(NO_ATTEMPTS);
    expect(parseAttempts('{"failures":-1,"until":0}')).toEqual(NO_ATTEMPTS);
    expect(parseAttempts('{"failures":6,"until":123}')).toEqual({ failures: 6, until: 123 });
  });
});
