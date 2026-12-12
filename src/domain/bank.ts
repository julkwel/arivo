import { isCurrency, type Currency } from './money';
import type { RateTable } from './fx';

/** Bank counter rates, in Ariary for one unit of `currency`, from the bank's side. */
export interface BankRate {
  currency: Currency;
  /** The bank buys the currency from you at this price. */
  buy: number;
  /** The bank sells the currency to you at this price. */
  sell: number;
}

export interface BankRates {
  bank: 'mcb';
  /** Day the bank published the rates (YYYY-MM-DD). */
  date: string;
  /** When the app downloaded them (ISO timestamp). */
  fetchedAt: string;
  rows: BankRate[];
}

const isRate = (v: number) => Number.isFinite(v) && v > 0;

/** "5 220,08" / "5,220.08" / "5220.08" → 5220.08 */
function parseRate(text: string): number {
  const s = text.replace(/[\s ]/g, '');
  const normalized = /,\d{1,2}$/.test(s) ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  return /^\d+(\.\d+)?$/.test(normalized) ? Number(normalized) : NaN;
}

/**
 * Parses https://mcb.mg/webapi/mcb/getforexRate?c=MGA: JSON `{ Html }` holding a table
 * (currency, buy, sell in MGA) and the publication date as DD/MM/YYYY.
 */
export function parseMcb(json: unknown, fetchedAt: string): BankRates {
  const html = (json as { Html?: unknown } | null)?.Html;
  if (typeof html !== 'string') throw new Error('invalid MCB response');
  const rows: BankRate[] = [];
  const cell = /<td[^>]*>([\s\S]*?)<\/td>/g;
  for (const tr of html.match(/<tr[^>]*>[\s\S]*?<\/tr>/g) ?? []) {
    const cells = [...tr.matchAll(cell)].map((m) => m[1].replace(/<[^>]*>/g, '').trim());
    if (cells.length < 3) continue;
    const code = cells[0].toUpperCase();
    const buy = parseRate(cells[1]);
    const sell = parseRate(cells[2]);
    if (isCurrency(code) && code !== 'MGA' && isRate(buy) && isRate(sell)) rows.push({ currency: code, buy, sell });
  }
  if (!rows.length) throw new Error('MCB response without rates');
  const d = /(\d{2})\/(\d{2})\/(\d{4})/.exec(html);
  const date = d ? `${d[3]}-${d[2]}-${d[1]}` : fetchedAt.slice(0, 10);
  return { bank: 'mcb', date, fetchedAt, rows };
}

/** Conversion table from bank rates, at the mid rate between buy and sell. */
export function bankRateTable(bank: BankRates): RateTable {
  const rates: RateTable['rates'] = { MGA: 1 };
  for (const r of bank.rows) rates[r.currency] = 2 / (r.buy + r.sell);
  return { base: 'MGA', rates, date: bank.date, source: bank.bank, fetchedAt: bank.fetchedAt };
}

/** `primary`, with the currencies it lacks taken from `fallback` (rebased through MGA). */
export function mergeRates(primary: RateTable, fallback: RateTable): RateTable {
  const p = primary.rates.MGA;
  const f = fallback.rates.MGA;
  if (!p || !f) return primary;
  const rates = { ...primary.rates };
  for (const [code, rate] of Object.entries(fallback.rates) as [Currency, number][]) {
    if (rates[code] == null) rates[code] = (rate * p) / f;
  }
  return { ...primary, rates };
}
