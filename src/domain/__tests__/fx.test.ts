import { describe, expect, it } from 'vitest';
import { accountBalances, accountDistribution, inMainCurrency, periodTotals, totalBalance } from '../balances';
import { BUNDLED_RATES, convert, isStale, makeFx, parseCurrencyApi, parseErApi, rateBetween, withFallback, type RateTable } from '../fx';
import { CURRENCIES } from '../money';
import { account, tx } from './fixtures';

const table: RateTable = {
  base: 'USD',
  rates: { USD: 1, MGA: 4500, EUR: 0.9, JPY: 150 },
  date: '2026-12-11',
  source: 'er-api',
  fetchedAt: '2026-12-11T08:00:00.000Z',
};

describe('conversion', () => {
  it('converts between minor units through the base currency', () => {
    expect(rateBetween('EUR', 'MGA', table)).toBe(5000);
    expect(convert(1000, 'USD', 'MGA', table)).toBe(45000); // $10.00
    expect(convert(45000, 'MGA', 'USD', table)).toBe(1000);
    expect(convert(1999, 'EUR', 'MGA', table)).toBe(99950);
    expect(convert(100000, 'MGA', 'EUR', table)).toBe(2000); // 20,00 €
    expect(convert(1000, 'JPY', 'EUR', table)).toBe(600); // ¥1000 → 6,00 €
    expect(convert(1234, 'MGA', 'MGA', table)).toBe(1234);
  });

  it('fills missing currencies from the bundled table and never fails on a supported one', () => {
    expect(() => rateBetween('GBP', 'MGA', table)).toThrow('no rate for GBP');
    const fx = makeFx('MGA', table);
    for (const c of CURRENCIES) expect(Number.isFinite(fx.convert(100, c))).toBe(true);
    expect(fx.convert(1000, 'USD')).toBe(45000); // downloaded rates win
    expect(withFallback({ ...table, base: 'EUR', rates: { EUR: 1, MGA: 5000 } }).rates.MGA).toBe(5000);
  });

  it('says when rates must be refreshed', () => {
    expect(isStale(BUNDLED_RATES, new Date('2026-12-11T09:00:00Z'), 12)).toBe(true);
    expect(isStale(table, new Date('2026-12-11T19:00:00Z'), 12)).toBe(false);
    expect(isStale(table, new Date('2026-12-11T21:00:00Z'), 12)).toBe(true);
  });
});

describe('multi-currency totals', () => {
  const fx = makeFx('MGA', table);
  const mvola = account({ initialBalance: 100000 });
  const euro = account({ currency: 'EUR', initialBalance: 5000 }); // 50,00 €
  const dollars = account({
    currency: 'USD',
    type: 'savings',
    initialBalance: 10000,
  }); // $100.00

  it('totals balances in the main currency', () => {
    const b = accountBalances([mvola, euro, dollars], []);
    expect(totalBalance([mvola, euro, dollars], b, { excludeSavings: false }, fx)).toBe(100000 + 250000 + 450000);
    expect(totalBalance([mvola, euro, dollars], b, { excludeSavings: false }, makeFx('EUR', table))).toBe(2000 + 5000 + 9000);
    const d = accountDistribution([mvola, euro, dollars], b, { excludeSavings: true }, fx);
    expect(d.map((r) => [r.balance, r.mainBalance])).toEqual([
      [5000, 250000],
      [100000, 100000],
    ]);
  });

  it('credits the received amount on a transfer between currencies', () => {
    // 20,00 € sent with 1,00 € fee, 95 000 Ar received.
    const t = tx({
      type: 'transfer',
      amount: 2000,
      fee: 100,
      toAmount: 95000,
      accountId: euro.id,
      toAccountId: mvola.id,
    });
    const b = accountBalances([mvola, euro], [t]);
    expect(b.get(euro.id)).toBe(5000 - 2100);
    expect(b.get(mvola.id)).toBe(195000);
  });

  it('converts transactions before mixing them in totals', () => {
    const txs = inMainCurrency(
      [
        tx({
          type: 'income',
          amount: 10000,
          accountId: euro.id,
          date: '2026-12-02',
        }),
        tx({
          type: 'expense',
          amount: 20000,
          accountId: mvola.id,
          date: '2026-12-03',
        }),
        tx({
          type: 'transfer',
          amount: 1000,
          fee: 50,
          toAmount: 4400,
          accountId: euro.id,
          toAccountId: mvola.id,
          date: '2026-12-04',
        }),
      ],
      [mvola, euro],
      fx,
    );
    expect(txs[2]).toMatchObject({ amount: 50000, fee: 2500, toAmount: 4400 });
    expect(periodTotals(txs, '2026-12-01', '2026-12-31')).toEqual({
      income: 500000,
      expense: 22500,
      fees: 2500,
    });
  });
});

describe('rate providers', () => {
  const at = '2026-12-11T08:00:00.000Z';

  it('parses open.er-api.com', () => {
    const t = parseErApi(
      {
        result: 'success',
        base_code: 'USD',
        time_last_update_unix: 1796947351,
        rates: { USD: 1, MGA: 4620.6, EUR: 0.92, BTC: 1, XYZ: -1 },
      },
      at,
    );
    expect(t).toEqual({
      base: 'USD',
      rates: { USD: 1, MGA: 4620.6, EUR: 0.92 },
      date: '2026-12-11',
      source: 'er-api',
      fetchedAt: at,
    });
    expect(() => parseErApi({ result: 'error', 'error-type': 'unsupported-code' }, at)).toThrow();
    expect(() => parseErApi({ result: 'success', base_code: 'USD', rates: { USD: 1, EUR: 0.9 } }, at)).toThrow('MGA');
  });

  it('parses the fawazahmed0 currency-api fallback', () => {
    const t = parseCurrencyApi({ date: '2026-12-10', usd: { mga: 4582.19, eur: 0.922, btc: 0.00001 } }, at);
    expect(t).toEqual({
      base: 'USD',
      rates: { MGA: 4582.19, EUR: 0.922, USD: 1 },
      date: '2026-12-10',
      source: 'currency-api',
      fetchedAt: at,
    });
    expect(() => parseCurrencyApi({ date: '2026-12-10', usd: { eur: 0.9 } }, at)).toThrow('MGA');
    expect(() => parseCurrencyApi('<html>', at)).toThrow();
  });
});
