import { describe, expect, it } from 'vitest';
import { deriveKeys, openLabel, sealLabel } from '../sync/crypto';
import { ago, pickWordsToCheck, sameWord } from '../sync/family';
import { parseSecrets, serializeSecrets } from '../sync/secrets';

const keys = deriveKeys(new Uint8Array(16).fill(3));
const nonce = new Uint8Array(24).fill(7);

describe('family set-up helpers', () => {
  it('asks back three distinct words, in order', () => {
    let n = 0;
    const random = (bytes: number) => new Uint8Array(bytes).map(() => (n = (n * 37 + 11) % 256));
    for (let i = 0; i < 50; i++) {
      const picked = pickWordsToCheck(random);
      expect(picked).toHaveLength(3);
      expect(new Set(picked).size).toBe(3);
      expect([...picked].sort((a, b) => a - b)).toEqual(picked);
      expect(picked.every((p) => p >= 0 && p < 12)).toBe(true);
    }
    // Bytes of 252 and more are thrown away.
    const high = [255, 254, 253, 252, 0, 1, 2, 3];
    expect(pickWordsToCheck(() => new Uint8Array(high))).toEqual([0, 1, 2]);
  });

  it('compares words without accents, case or spaces', () => {
    expect(sameWord('académie', ' ACADEMIE ')).toBe(true);
    expect(sameWord('élève', 'eleve')).toBe(true);
    expect(sameWord('abri', 'abris')).toBe(false);
    expect(sameWord('abri', '  ')).toBe(false);
  });

  it('encrypts device names for the family only', () => {
    const sealed = sealLabel(keys, 'Pixel 7 · Jul', nonce);
    expect(sealed).toMatch(/^[\w-]+$/);
    expect(sealed.length).toBeLessThanOrEqual(512);
    expect(openLabel(keys, sealed)).toBe('Pixel 7 · Jul');
    expect(openLabel(deriveKeys(new Uint8Array(16).fill(4)), sealed)).toBeNull();
    expect(openLabel(keys, null)).toBeNull();
    expect(openLabel(keys, 'abc')).toBeNull();
    // Long names are cut, so the server accepts them.
    expect(sealLabel(keys, '🍚'.repeat(200), nonce).length).toBeLessThanOrEqual(512);
  });

  it('keeps the secrets in a small JSON, and refuses a broken one', () => {
    const s = { seed: new Uint8Array(16).fill(1), deviceToken: 'tok' };
    expect(parseSecrets(serializeSecrets(s))).toEqual(s);
    expect(parseSecrets(null)).toBeNull();
    expect(parseSecrets('{')).toBeNull();
    expect(parseSecrets('{"s":"AAAA","t":"x"}')).toBeNull();
    expect(parseSecrets(JSON.stringify({ s: 'AQEBAQEBAQEBAQEBAQEBAQ', t: '' }))).toBeNull();
  });

  it('says how long ago the last sync was', () => {
    const now = Date.parse('2026-12-15T12:00:00Z');
    expect(ago('2026-12-15T11:59:30Z', now)).toEqual({ unit: 'now' });
    expect(ago('2026-12-15T12:00:30Z', now)).toEqual({ unit: 'now' });
    expect(ago('2026-12-15T11:55:00Z', now)).toEqual({ unit: 'minutes', n: 5 });
    expect(ago('2026-12-15T09:10:00Z', now)).toEqual({ unit: 'hours', n: 2 });
    expect(ago('2026-12-12T12:00:00Z', now)).toEqual({ unit: 'days', n: 3 });
    expect(ago('not a date', now)).toEqual({ unit: 'now' });
  });
});
