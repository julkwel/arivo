import { CURRENCIES, isCurrency, minorFactor, type Currency } from './money';

export type RateSource = 'er-api' | 'currency-api' | 'mcb' | 'bundled';

/** Exchange rates as units of each currency for one unit of `base`. */
export interface RateTable {
  base: Currency;
  rates: Partial<Record<Currency, number>>;
  /** Day the provider published the rates (YYYY-MM-DD). */
  date: string;
  source: RateSource;
  /** When the app downloaded them (ISO timestamp), null for the bundled table. */
  fetchedAt: string | null;
}

/**
 * Rates shipped with the app (open.er-api.com, 2026-12-11) so conversions work
 * offline from the very first launch, before any download.
 */
export const BUNDLED_RATES: RateTable = {
  base: 'USD',
  date: '2026-12-11',
  source: 'bundled',
  fetchedAt: null,
  rates: {
    USD: 1,
    MGA: 4620.605891,
    EUR: 0.925379,
    GBP: 0.770878,
    CHF: 0.862824,
    CAD: 1.436699,
    AUD: 1.531354,
    JPY: 161.429167,
    CNY: 6.688236,
    INR: 92.839915,
    ZAR: 17.547879,
    MUR: 46.583666,
    SCR: 14.637016,
    KMF: 455.234046,
    XOF: 606.978728,
    XAF: 606.978728,
    AED: 3.6725,
  },
};

const isRate = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

/** Units of `to` for one unit of `from`. */
export function rateBetween(from: Currency, to: Currency, table: RateTable): number {
  if (from === to) return 1;
  const f = table.rates[from];
  const t = table.rates[to];
  if (!isRate(f) || !isRate(t)) throw new Error(`no rate for ${isRate(f) ? to : from}`);
  return t / f;
}

/** Converts an amount in minor units of `from` to minor units of `to`, rounded. */
export function convert(minor: number, from: Currency, to: Currency, table: RateTable): number {
  if (from === to) return minor;
  const major = minor / minorFactor(from);
  return Math.round(major * rateBetween(from, to, table) * minorFactor(to));
}

/** Fills currencies missing from a downloaded table with the bundled rates (rebased). */
export function withFallback(table: RateTable): RateTable {
  const rates = { ...table.rates };
  const anchor = rates[BUNDLED_RATES.base] ?? (table.base === BUNDLED_RATES.base ? 1 : undefined);
  if (!isRate(anchor)) return table;
  for (const c of CURRENCIES) {
    if (!isRate(rates[c])) rates[c] = BUNDLED_RATES.rates[c]! * anchor;
  }
  return { ...table, rates };
}

/** Converter bound to the main currency, used by every total of the app. */
export interface Fx {
  main: Currency;
  table: RateTable;
  convert: (minor: number, from: Currency, to?: Currency) => number;
}

export function makeFx(main: Currency, table: RateTable = BUNDLED_RATES): Fx {
  const full = withFallback(table);
  return {
    main,
    table: full,
    convert: (minor, from, to = main) => convert(minor, from, to, full),
  };
}

/** True when the table is older than `maxAgeHours` (the bundled table is always stale). */
export function isStale(table: RateTable, now: Date, maxAgeHours: number): boolean {
  if (!table.fetchedAt) return true;
  return now.getTime() - new Date(table.fetchedAt).getTime() > maxAgeHours * 3600_000;
}

function pickRates(raw: Record<string, unknown>, upper: boolean): Partial<Record<Currency, number>> {
  const rates: Partial<Record<Currency, number>> = {};
  for (const [key, value] of Object.entries(raw)) {
    const code = upper ? key.toUpperCase() : key;
    if (isCurrency(code) && isRate(value)) rates[code] = value;
  }
  return rates;
}

function requireRates(rates: Partial<Record<Currency, number>>, base: Currency): void {
  // MGA is the reason this provider was chosen: refuse a table without it.
  if (!isRate(rates.MGA) || !isRate(rates[base])) throw new Error('rates without MGA');
}

/** Parses https://open.er-api.com/v6/latest/USD */
export function parseErApi(json: unknown, fetchedAt: string): RateTable {
  const d = json as {
    result?: string;
    base_code?: string;
    time_last_update_unix?: number;
    rates?: Record<string, unknown>;
  };
  if (!d || d.result !== 'success' || !d.rates || !isCurrency(d.base_code)) throw new Error('invalid er-api response');
  const rates = pickRates(d.rates, false);
  requireRates(rates, d.base_code);
  const date =
    typeof d.time_last_update_unix === 'number'
      ? new Date(d.time_last_update_unix * 1000).toISOString().slice(0, 10)
      : fetchedAt.slice(0, 10);
  return { base: d.base_code, rates, date, source: 'er-api', fetchedAt };
}

/** Parses https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.min.json */
export function parseCurrencyApi(json: unknown, fetchedAt: string): RateTable {
  const d = json as { date?: string; usd?: Record<string, unknown> };
  if (!d || !d.usd || typeof d.usd !== 'object') throw new Error('invalid currency-api response');
  const rates = pickRates(d.usd, true);
  rates.USD = 1;
  requireRates(rates, 'USD');
  const date = typeof d.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) ? d.date : fetchedAt.slice(0, 10);
  return { base: 'USD', rates, date, source: 'currency-api', fetchedAt };
}
