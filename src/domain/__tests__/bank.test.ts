import { describe, expect, it } from 'vitest';
import { bankRateTable, mergeRates, parseMcb } from '../bank';
import { makeFx, rateBetween, type RateTable } from '../fx';
import mcbResponse from './mcb-forex.json';

const fetchedAt = '2026-12-12T03:25:00.000Z';

const market: RateTable = {
  base: 'USD',
  rates: { USD: 1, MGA: 4600, EUR: 0.92, JPY: 150 },
  date: '2026-12-11',
  source: 'er-api',
  fetchedAt,
};

const html = (rows: string, date = '<p id="rate-date"><small>  03/02/2027</small></p>') => ({
  Html: `<table><tbody><tr><th>Currency</th><th>Buy</th><th>Sell</th></tr>${rows}</tbody></table>${date}`,
});

describe('MCB rates', () => {
  it('parses the real getforexRate response (buy/sell in Ariary, DD/MM/YYYY date)', () => {
    const r = parseMcb(mcbResponse, fetchedAt);
    expect(r.bank).toBe('mcb');
    expect(r.date).toBe('2026-12-11');
    expect(r.fetchedAt).toBe(fetchedAt);
    expect(r.rows.map((x) => x.currency)).toEqual(['CHF', 'EUR', 'GBP', 'MUR', 'USD', 'ZAR']);
    expect(r.rows.find((x) => x.currency === 'EUR')).toEqual({ currency: 'EUR', buy: 4790.73, sell: 5087.07 });
    expect(r.rows.find((x) => x.currency === 'MUR')).toEqual({ currency: 'MUR', buy: 96.62, sell: 102.6 });
  });

  it('accepts grouped or comma-decimal numbers and skips unknown or broken rows', () => {
    const r = parseMcb(
      html(
        '<tr><td>usd</td><td>4,483.27</td><td>4 760,59</td></tr>' +
          '<tr><td>XYZ</td><td>1</td><td>2</td></tr>' +
          '<tr><td>EUR</td><td>n/a</td><td>5087</td></tr>' +
          '<tr><td>GBP</td><td>0</td><td>6197</td></tr>' +
          '<tr><td>JPY</td><td><span>29.5</span></td><td>31,25</td></tr>',
      ),
      fetchedAt,
    );
    expect(r.rows).toEqual([
      { currency: 'USD', buy: 4483.27, sell: 4760.59 },
      { currency: 'JPY', buy: 29.5, sell: 31.25 },
    ]);
    expect(r.date).toBe('2027-02-03');
  });

  it('uses the download day when the date is missing', () => {
    expect(parseMcb(html('<tr><td>EUR</td><td>4790</td><td>5087</td></tr>', ''), fetchedAt).date).toBe('2026-12-12');
  });

  it('rejects responses without usable rates', () => {
    expect(() => parseMcb(null, fetchedAt)).toThrow('invalid MCB response');
    expect(() => parseMcb({ Html: 42 }, fetchedAt)).toThrow('invalid MCB response');
    expect(() => parseMcb({ Html: '<p>Service unavailable</p>' }, fetchedAt)).toThrow('without rates');
    expect(() => parseMcb(html('<tr><td>EUR</td><td>-</td><td>-</td></tr>'), fetchedAt)).toThrow('without rates');
  });
});

describe('conversion with MCB rates', () => {
  const mcb = parseMcb(mcbResponse, fetchedAt);

  it('converts at the mid rate between buy and sell', () => {
    const table = bankRateTable(mcb);
    expect(table).toMatchObject({ base: 'MGA', source: 'mcb', date: '2026-12-11', fetchedAt });
    expect(rateBetween('EUR', 'MGA', table)).toBeCloseTo(4938.9, 6);
    expect(rateBetween('USD', 'MGA', table)).toBeCloseTo(4621.93, 6);
    expect(makeFx('MGA', table).convert(10000, 'EUR')).toBe(493890); // 100,00 € → 493 890 Ar
    expect(makeFx('EUR', table).convert(493890, 'MGA')).toBe(10000);
  });

  it('takes the currencies MCB does not quote from the market rates', () => {
    const merged = mergeRates(bankRateTable(mcb), market);
    expect(merged.source).toBe('mcb');
    expect(rateBetween('EUR', 'MGA', merged)).toBeCloseTo(4938.9, 6); // MCB wins
    expect(rateBetween('JPY', 'MGA', merged)).toBeCloseTo(4600 / 150, 6); // market fills
    expect(makeFx('MGA', merged).convert(1000, 'JPY')).toBe(30667);
  });

  it('keeps the bank table when the fallback has no Ariary rate', () => {
    const table = bankRateTable(mcb);
    expect(mergeRates(table, { ...market, rates: { USD: 1, EUR: 0.9 } })).toBe(table);
  });
});
