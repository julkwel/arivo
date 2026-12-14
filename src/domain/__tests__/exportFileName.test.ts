import { describe, expect, it } from 'vitest';
import { exportFileName } from '../exchange';

describe('export file name', () => {
  it('is dated, with the extension of the format', () => {
    expect(exportFileName('arivo-sauvegarde', '2026-12-14', 'json')).toBe('arivo-sauvegarde-2026-12-14.json');
    expect(exportFileName('arivo-operations', '2027-01-02', 'csv')).toBe('arivo-operations-2027-01-02.csv');
  });
});
