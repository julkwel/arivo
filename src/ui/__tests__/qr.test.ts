import { describe, expect, it } from 'vitest';
import { qrMatrix, qrPath } from '../qr';

describe('QR code of a pairing', () => {
  it('draws a square matrix with the three finder patterns', () => {
    const payload = `arivo-sync:1?u=${encodeURIComponent('https://sync.evolueoo.com')}&i=${'a'.repeat(43)}&s=${'b'.repeat(22)}`;
    const m = qrMatrix(payload);
    const n = m.length;
    expect(m.every((row) => row.length === n)).toBe(true);
    // Version 5 or more for ~100 characters at level M: 37 modules and more.
    expect(n).toBeGreaterThanOrEqual(37);
    for (const [r, c] of [
      [0, 0],
      [0, n - 7],
      [n - 7, 0],
    ]) {
      expect(m[r][c] && m[r + 6][c + 6] && m[r + 3][c + 3]).toBe(true);
      expect(m[r + 1][c + 1]).toBe(false);
    }
    expect(qrPath([[true, false], [false, true]])).toBe('M0 0h1v1h-1zM1 1h1v1h-1z');
  });
});
