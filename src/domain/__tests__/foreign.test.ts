import { describe, expect, it } from 'vitest';
import { validateBackup } from '../exchange';
import {
  closestDay,
  convertAtRate,
  defaultRate,
  parseRate,
  rateToInput,
  type DayBankRates,
  type DayRates,
  type RateHistory,
  type RateQuery,
} from '../foreign';
import { normalizeTransaction, validateTransaction, type TransactionDraft } from '../validation';

const market = (date: string, mga: number, fetchedOn = date): DayRates => ({
  date,
  fetchedOn,
  base: 'USD',
  rates: { USD: 1, MGA: mga, EUR: 0.9 },
});

const mcb = (date: string, eurBuy: number, eurSell: number, fetchedOn = date): DayBankRates => ({
  bank: 'mcb',
  date,
  fetchedOn,
  rows: [
    { currency: 'EUR', buy: eurBuy, sell: eurSell },
    { currency: 'USD', buy: 4400, sell: 4700 },
  ],
});

// Market: 1 Dec (seen again until 3 Dec), 11 Dec. MCB: 1 Dec and 11 Dec.
const history: RateHistory = {
  market: [market('2026-12-01', 4500, '2026-12-03'), market('2026-12-11', 4620)],
  mcb: [mcb('2026-12-01', 4790, 5087), mcb('2026-12-11', 4800, 5100)],
};

const q = (p: Partial<RateQuery>): RateQuery => ({ from: 'USD', to: 'MGA', date: '2026-12-01', type: 'income', source: 'market', ...p });

describe('rate of the operation date', () => {
  it('uses the rates of the date, not the latest ones', () => {
    expect(defaultRate(q({}), history)).toEqual({ rate: 4500, date: '2026-12-01', exact: true, source: 'market', side: 'mid' });
    expect(defaultRate(q({ date: '2026-12-11' }), history)?.rate).toBe(4620);
    expect(defaultRate(q({ from: 'EUR' }), history)?.rate).toBeCloseTo(5000, 6);
  });

  it('treats a publication as in force until the day it was last seen', () => {
    // Published 1 Dec, still the latest when downloaded on 3 Dec: it was the rate of 2 Dec.
    expect(defaultRate(q({ date: '2026-12-02' }), history)).toMatchObject({ rate: 4500, date: '2026-12-01', exact: true });
  });

  it('falls back to the closest known rate and says so', () => {
    expect(defaultRate(q({ date: '2026-12-05' }), history)).toMatchObject({ rate: 4500, date: '2026-12-01', exact: false });
    expect(defaultRate(q({ date: '2026-12-09' }), history)).toMatchObject({ rate: 4620, date: '2026-12-11', exact: false });
    expect(defaultRate(q({ date: '2026-11-15' }), history)).toMatchObject({ date: '2026-12-01', exact: false });
    expect(defaultRate(q({ date: '2027-01-20' }), history)).toMatchObject({ date: '2026-12-11', exact: false });
  });

  it('prefers the earlier publication on a tie', () => {
    const days = [
      { date: '2026-12-01', fetchedOn: '2026-12-01' },
      { date: '2026-12-05', fetchedOn: '2026-12-05' },
    ];
    expect(closestDay(days, '2026-12-03')?.date).toBe('2026-12-01');
    expect(closestDay([], '2026-12-03')).toBeNull();
  });

  it('returns null without any usable rate', () => {
    expect(defaultRate(q({ from: 'JPY' }), history)).toBeNull();
    expect(defaultRate(q({ from: 'MGA' }), history)).toMatchObject({ rate: 1, exact: true });
  });
});

describe('MCB buy and sell', () => {
  it('converts an income at the buy rate and an expense at the sell rate, of the date', () => {
    expect(defaultRate(q({ from: 'EUR', source: 'mcb', type: 'income' }), history)).toEqual({
      rate: 4790,
      date: '2026-12-01',
      exact: true,
      source: 'mcb',
      side: 'buy',
    });
    expect(defaultRate(q({ from: 'EUR', source: 'mcb', type: 'expense' }), history)).toMatchObject({ rate: 5087, side: 'sell' });
    expect(defaultRate(q({ from: 'EUR', source: 'mcb', type: 'expense', date: '2026-12-11' }), history)?.rate).toBe(5100);
  });

  it('falls back to the closest MCB day and flags it', () => {
    expect(defaultRate(q({ from: 'EUR', source: 'mcb', date: '2026-12-08' }), history)).toMatchObject({
      rate: 4800,
      date: '2026-12-11',
      exact: false,
      side: 'buy',
    });
  });

  it('uses the market for currencies MCB does not quote, other pairs and no MCB history', () => {
    expect(defaultRate(q({ from: 'GBP', source: 'mcb' }), { ...history, market: [] })).toBeNull();
    expect(defaultRate(q({ from: 'USD', to: 'EUR', source: 'mcb' }), history)).toMatchObject({ source: 'market', side: 'mid' });
    expect(defaultRate(q({ source: 'mcb' }), { ...history, mcb: [] })).toMatchObject({ rate: 4500, source: 'market' });
  });
});

describe('conversion and typed rate', () => {
  it('converts minor units at a rate', () => {
    expect(convertAtRate(10000, 'EUR', 'MGA', 4790.73)).toBe(479073); // 100,00 € → 479 073 Ar
    expect(convertAtRate(1999, 'USD', 'MGA', 4500)).toBe(89955);
    expect(convertAtRate(500000, 'MGA', 'EUR', 1 / 5000)).toBe(10000);
  });

  it('parses a typed rate in both languages', () => {
    expect(parseRate('4 790,73', 'fr')).toBe(4790.73);
    expect(parseRate('4790.73', 'fr')).toBe(4790.73);
    expect(parseRate('4,790.73', 'en')).toBe(4790.73);
    expect(parseRate('0,0002', 'fr')).toBe(0.0002);
    expect(parseRate('0', 'fr')).toBeNull();
    expect(parseRate('abc', 'fr')).toBeNull();
    expect(parseRate('', 'fr')).toBeNull();
    expect(rateToInput(4790.73, 'fr')).toBe('4790,73');
    expect(rateToInput(5000, 'en')).toBe('5000');
  });

  it('a typed rate replaces the default one and the amount follows it', () => {
    const auto = defaultRate(q({ from: 'EUR', source: 'mcb' }), history)!;
    const typed = parseRate('4850', 'fr');
    const rate = typed ?? auto.rate;
    expect(convertAtRate(10000, 'EUR', 'MGA', auto.rate)).toBe(479000);
    expect(convertAtRate(10000, 'EUR', 'MGA', rate)).toBe(485000);
  });
});

describe('foreign amount on a transaction', () => {
  const draft: TransactionDraft = {
    type: 'income',
    amount: 479000,
    fee: 0,
    toAmount: null,
    accountId: 1,
    toAccountId: null,
    category: 'salary',
    note: '',
    date: '2026-12-01',
    recurringId: null,
    originalCurrency: 'EUR',
    originalAmount: 10000,
    rate: 4790,
    rateDate: '2026-12-01',
  };

  it('is validated and kept on incomes and expenses only', () => {
    expect(validateTransaction(draft)).toBeNull();
    expect(validateTransaction({ ...draft, rate: null, amount: 0 })).toBe('invalidRate');
    expect(validateTransaction({ ...draft, originalAmount: 0, amount: 0 })).toBe('amountRequired');
    expect(normalizeTransaction(draft)).toMatchObject({ originalCurrency: 'EUR', originalAmount: 10000, rate: 4790 });
    expect(normalizeTransaction({ ...draft, type: 'transfer', toAccountId: 2 })).toMatchObject({
      originalCurrency: null,
      originalAmount: null,
      rate: null,
      rateDate: null,
    });
  });

  it('travels in backups; older backups get empty fields', () => {
    const base = {
      app: 'arivo',
      exportedAt: '',
      accounts: [{ id: 1, name: 'BNI', type: 'bank', color: '#fff', currency: 'MGA', initialBalance: 0, archived: false, createdAt: '' }],
      recurrings: [],
      records: [],
      settings: {},
    };
    const tx = { ...draft, id: 1, createdAt: '' };
    expect(validateBackup({ ...base, version: 3, transactions: [tx] }).transactions[0]).toMatchObject({ rate: 4790 });
    const { originalCurrency, originalAmount, rate, rateDate, ...old } = tx;
    void [originalCurrency, originalAmount, rate, rateDate];
    expect(validateBackup({ ...base, version: 2, transactions: [old] }).transactions[0]).toMatchObject({
      originalCurrency: null,
      rate: null,
    });
    expect(() => validateBackup({ ...base, version: 3, transactions: [{ ...tx, rate: 0 }] })).toThrow(/foreign/);
  });
});
