/** Currencies the user can pick, main currency first. */
export const CURRENCIES = [
  'MGA',
  'EUR',
  'USD',
  'GBP',
  'CHF',
  'CAD',
  'AUD',
  'JPY',
  'CNY',
  'INR',
  'ZAR',
  'MUR',
  'SCR',
  'KMF',
  'XOF',
  'XAF',
  'AED',
] as const;

export type Currency = (typeof CURRENCIES)[number];

export const DEFAULT_CURRENCY: Currency = 'MGA';

interface CurrencyInfo {
  /** Digits after the decimal point; amounts are stored as integers in this minor unit. */
  decimals: number;
  symbol: string;
}

export const CURRENCY_INFO: Record<Currency, CurrencyInfo> = {
  MGA: { decimals: 0, symbol: 'Ar' },
  EUR: { decimals: 2, symbol: '€' },
  USD: { decimals: 2, symbol: '$' },
  GBP: { decimals: 2, symbol: '£' },
  CHF: { decimals: 2, symbol: 'CHF' },
  CAD: { decimals: 2, symbol: 'CA$' },
  AUD: { decimals: 2, symbol: 'A$' },
  JPY: { decimals: 0, symbol: '¥' },
  CNY: { decimals: 2, symbol: 'CN¥' },
  INR: { decimals: 2, symbol: '₹' },
  ZAR: { decimals: 2, symbol: 'R' },
  MUR: { decimals: 2, symbol: 'Rs' },
  SCR: { decimals: 2, symbol: 'SR' },
  KMF: { decimals: 0, symbol: 'CF' },
  XOF: { decimals: 0, symbol: 'CFA' },
  XAF: { decimals: 0, symbol: 'FCFA' },
  AED: { decimals: 2, symbol: 'AED' },
};

export function isCurrency(v: unknown): v is Currency {
  return typeof v === 'string' && (CURRENCIES as readonly string[]).includes(v);
}

export const currencySymbol = (c: Currency) => CURRENCY_INFO[c].symbol;

/** Minor units per unit: 1 for Ariary, 100 for cents. */
export const minorFactor = (c: Currency) => 10 ** CURRENCY_INFO[c].decimals;

export type NumberLocale = 'fr' | 'en';

const NNBSP = ' ';
const NBSP = ' ';

const SEPARATORS: Record<NumberLocale, { group: string; decimal: string }> = {
  fr: { group: NNBSP, decimal: ',' },
  en: { group: ',', decimal: '.' },
};

/** Groups the digits of a non-negative integer string: "1250000" → "1 250 000" (fr) / "1,250,000" (en). */
function group(digits: string, locale: NumberLocale): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, SEPARATORS[locale].group);
}

/** Formats a number with a fixed number of decimals, without sign handling of -0. */
export function formatNumber(value: number, locale: NumberLocale, decimals = 0): string {
  const fixed = Math.abs(value).toFixed(decimals);
  const [int, frac] = fixed.split('.');
  const sign = value < 0 && Number(fixed) !== 0 ? '-' : '';
  return `${sign}${group(int, locale)}${frac ? SEPARATORS[locale].decimal + frac : ''}`;
}

export interface FormatOptions {
  /** Prefix positive amounts with "+". */
  signed?: boolean;
  /** Omit the currency symbol. */
  bare?: boolean;
}

/**
 * Formats an amount stored in minor units. French puts the symbol after the number
 * ("1 250 000 Ar", "19,99 €"), English before ("Ar 1,250,000", "€19.99").
 */
export function formatMoney(minor: number, currency: Currency, locale: NumberLocale, opts: FormatOptions = {}): string {
  const { decimals, symbol } = CURRENCY_INFO[currency];
  const minorInt = Math.round(minor);
  const sign = minorInt < 0 ? '-' : opts.signed && minorInt > 0 ? '+' : '';
  const number = formatNumber(Math.abs(minorInt) / 10 ** decimals, locale, decimals);
  if (opts.bare) return `${sign}${number}`;
  if (locale === 'fr') return `${sign}${number}${NBSP}${symbol}`;
  // A symbol made of letters ("Ar", "CHF") needs a space before the number.
  const spacer = /[A-Za-z]$/.test(symbol) ? NBSP : '';
  return `${sign}${symbol}${spacer}${number}`;
}

/**
 * Parses user input into minor units. Spaces are thousands separators; in French
 * "," or "." is the decimal separator, in English "," groups thousands and "." is
 * the decimal separator. Up to two decimals are accepted and rounded to the
 * currency's minor unit. Returns null for anything that is not a non-negative amount.
 */
export function parseAmount(input: string, currency: Currency, locale: NumberLocale = 'fr'): number | null {
  let cleaned = input.replace(/[\s  ]/g, '');
  cleaned = locale === 'en' ? cleaned.replace(/,/g, '') : cleaned.replace(',', '.');
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) return null;
  const value = Math.round(parseFloat(cleaned) * minorFactor(currency));
  return Number.isSafeInteger(value) ? value : null;
}

/** Minor units → editable text ("1250000", "12,50" in French, "12.50" in English). */
export function amountToInput(minor: number, currency: Currency, locale: NumberLocale = 'fr'): string {
  const factor = minorFactor(currency);
  const cents = minor % factor;
  if (!cents) return String(minor / factor);
  const decimals = CURRENCY_INFO[currency].decimals;
  return `${Math.trunc(minor / factor)}${SEPARATORS[locale].decimal}${String(cents).padStart(decimals, '0')}`;
}

const COMPACT_UNITS: Record<NumberLocale, [number, string][]> = {
  fr: [
    [1e9, '\u00A0Md'],
    [1e6, '\u00A0M'],
    [1e3, '\u00A0k'],
  ],
  en: [
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'k'],
  ],
};

/** Short amount for chart labels, without symbol: 1 250 000 Ar → "1,3 M" (fr) / "1.3M" (en). */
export function formatCompact(minor: number, currency: Currency, locale: NumberLocale): string {
  const value = minor / minorFactor(currency);
  const a = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  for (const [size, unit] of COMPACT_UNITS[locale]) {
    if (a >= size) {
      const n = a / size;
      return `${sign}${formatNumber(n, locale, n < 10 && size > 1e3 ? 1 : 0).replace(/[.,]0$/, '')}${unit}`;
    }
  }
  return `${sign}${formatNumber(a, locale, a < 10 && a % 1 ? 1 : 0)}`;
}
