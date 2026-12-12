import type { BankRate } from './bank';
import { daysBetween } from './dates';
import { minorFactor, type Currency, type NumberLocale } from './money';
import type { ISODate, TransactionType } from './types';

/** Market rates of one day: units of each currency for one unit of `base`. */
export interface DayRates {
  /** Day the provider published the rates. */
  date: ISODate;
  /** Last day the app saw these rates as the latest ones (local date of the download). */
  fetchedOn: ISODate;
  base: Currency;
  rates: Partial<Record<Currency, number>>;
}

/** Counter rates of a bank for one day, in Ariary for one unit of each currency. */
export interface DayBankRates {
  bank: 'mcb';
  date: ISODate;
  fetchedOn: ISODate;
  rows: BankRate[];
}

/** Every rate the app has seen, one entry per publication day. */
export interface RateHistory {
  market: DayRates[];
  mcb: DayBankRates[];
}

export type RateSourceChoice = 'market' | 'mcb';

/** Rate proposed for an amount typed in another currency than the account's. */
export interface DefaultRate {
  /** Units of the account currency for one unit of the typed currency. */
  rate: number;
  /** Publication day of the rates used. */
  date: ISODate;
  /** False when no rate was in force on the operation's day: the closest known one is used. */
  exact: boolean;
  source: RateSourceChoice;
  /** MCB: the bank buys the currency on an income, sells it on an expense. */
  side: 'mid' | 'buy' | 'sell';
}

/**
 * Days between `date` and the period a publication was in force: from its date until
 * the day it was downloaded (no newer publication existed then). 0 = in force that day.
 */
function distance(day: { date: ISODate; fetchedOn: ISODate }, date: ISODate): number {
  if (date < day.date) return daysBetween(date, day.date);
  if (date > day.fetchedOn) return daysBetween(day.fetchedOn, date);
  return 0;
}

/** The publication in force on `date`, else the closest one (the earlier on a tie). */
export function closestDay<T extends { date: ISODate; fetchedOn: ISODate }>(days: T[], date: ISODate): T | null {
  let best: T | null = null;
  let bestDistance = Infinity;
  for (const day of days) {
    const d = distance(day, date);
    if (d < bestDistance || (d === bestDistance && best && (d === 0 ? day.date > best.date : day.date < best.date))) {
      best = day;
      bestDistance = d;
    }
  }
  return best;
}

const isRate = (v: number | undefined): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0;

function marketRate(day: DayRates, from: Currency, to: Currency): number | null {
  const f = from === day.base ? 1 : day.rates[from];
  const t = to === day.base ? 1 : day.rates[to];
  return isRate(f) && isRate(t) ? t / f : null;
}

export interface RateQuery {
  /** Currency the amount was typed in. */
  from: Currency;
  /** Currency of the account. */
  to: Currency;
  date: ISODate;
  type: Exclude<TransactionType, 'transfer'>;
  source: RateSourceChoice;
}

/**
 * Rate of the operation's day. With MCB, toward Ariary: buy rate for an income (the bank
 * buys the received currency), sell rate for an expense. Currencies MCB does not quote,
 * other pairs and a missing MCB history use the market rates. null when no rate is known.
 */
export function defaultRate(q: RateQuery, history: RateHistory): DefaultRate | null {
  if (q.from === q.to) return { rate: 1, date: q.date, exact: true, source: 'market', side: 'mid' };
  if (q.source === 'mcb' && q.to === 'MGA') {
    const quoted = history.mcb.filter((d) => d.rows.some((r) => r.currency === q.from));
    const day = closestDay(quoted, q.date);
    const row = day?.rows.find((r) => r.currency === q.from);
    if (day && row) {
      const side = q.type === 'income' ? 'buy' : 'sell';
      return { rate: row[side], date: day.date, exact: distance(day, q.date) === 0, source: 'mcb', side };
    }
  }
  const usable = history.market.filter((d) => marketRate(d, q.from, q.to) != null);
  const day = closestDay(usable, q.date);
  if (!day) return null;
  return { rate: marketRate(day, q.from, q.to)!, date: day.date, exact: distance(day, q.date) === 0, source: 'market', side: 'mid' };
}

/** Amount in minor units of `from` → minor units of `to` at `rate` (units of `to` per unit of `from`). */
export function convertAtRate(minor: number, from: Currency, to: Currency, rate: number): number {
  return Math.round((minor / minorFactor(from)) * rate * minorFactor(to));
}

/** Rate typed by the user ("4 790,73", "4790.73", "4,790.73" in English). null when invalid. */
export function parseRate(input: string, locale: NumberLocale): number | null {
  let s = input.replace(/[\s  ]/g, '');
  s = locale === 'en' ? s.replace(/,/g, '') : s.replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(s) && !/^\d*\.\d+$/.test(s)) return null;
  const v = Number(s);
  return Number.isFinite(v) && v > 0 ? v : null;
}

/** Significant decimals for a rate: 2 from 100, up to 6 for small rates (1 MGA = 0.000216 USD). */
export function rateDecimals(rate: number): number {
  if (rate >= 100) return 2;
  if (rate >= 1) return 4;
  return 6;
}

/** Rate as editable text, without trailing zeros ("4790.73" → "4790,73" in French). */
export function rateToInput(rate: number, locale: NumberLocale): string {
  const s = rate.toFixed(rateDecimals(rate)).replace(/\.?0+$/, '');
  return locale === 'fr' ? s.replace('.', ',') : s;
}
