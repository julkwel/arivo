import { describe, expect, it } from 'vitest';
import { addDays, addMonths, daysBetween, endOfMonth, isValidISODate, lastMonths, startOfMonth } from '../dates';
import { amountToInput, formatCompact, formatMoney, formatNumber, parseAmount } from '../money';

const NNBSP = '\u202F';
const NBSP = '\u00A0';

describe('money formatting', () => {
  it('formats Ariary in French and English', () => {
    expect(formatMoney(1250000, 'MGA', 'fr')).toBe(`1${NNBSP}250${NNBSP}000${NBSP}Ar`);
    expect(formatMoney(-3500, 'MGA', 'fr')).toBe(`-3${NNBSP}500${NBSP}Ar`);
    expect(formatMoney(0, 'MGA', 'fr')).toBe(`0${NBSP}Ar`);
    expect(formatMoney(500, 'MGA', 'fr', { signed: true })).toBe(`+500${NBSP}Ar`);
    expect(formatMoney(1250000, 'MGA', 'fr', { bare: true })).toBe(`1${NNBSP}250${NNBSP}000`);
    expect(formatMoney(1250000, 'MGA', 'en')).toBe(`Ar${NBSP}1,250,000`);
  });

  it('uses the currency decimals and symbol position of the language', () => {
    expect(formatMoney(1999, 'EUR', 'fr')).toBe(`19,99${NBSP}€`);
    expect(formatMoney(1999, 'EUR', 'en')).toBe('€19.99');
    expect(formatMoney(-120000, 'USD', 'en')).toBe('-$1,200.00');
    expect(formatMoney(120000, 'GBP', 'en', { signed: true })).toBe('+£1,200.00');
    expect(formatMoney(4500, 'CHF', 'en')).toBe(`CHF${NBSP}45.00`);
    expect(formatMoney(1500, 'JPY', 'fr')).toBe(`1${NNBSP}500${NBSP}¥`);
    expect(formatMoney(5, 'EUR', 'fr')).toBe(`0,05${NBSP}€`);
  });

  it('formats compact chart labels in major units', () => {
    expect(formatCompact(1250000, 'MGA', 'fr')).toBe(`1,3${NBSP}M`);
    expect(formatCompact(1250000, 'MGA', 'en')).toBe('1.3M');
    expect(formatCompact(35000, 'MGA', 'en')).toBe('35k');
    expect(formatCompact(-2000000, 'MGA', 'en')).toBe('-2M');
    expect(formatCompact(250000, 'EUR', 'fr')).toBe(`3${NBSP}k`); // 2 500,00 € → 3 k
    expect(formatCompact(1999, 'EUR', 'en')).toBe('20');
    expect(formatCompact(3e9, 'MGA', 'fr')).toBe(`3${NBSP}Md`);
  });

  it('formats plain numbers per locale', () => {
    expect(formatNumber(4620.6059, 'fr', 2)).toBe(`4${NNBSP}620,61`);
    expect(formatNumber(4620.6059, 'en', 2)).toBe('4,620.61');
    expect(formatNumber(-0.001, 'en', 2)).toBe('0.00');
  });
});

describe('amount input', () => {
  it('parses user input per currency and language', () => {
    expect(parseAmount('1 250 000', 'MGA')).toBe(1250000);
    expect(parseAmount('12,5', 'EUR')).toBe(1250);
    expect(parseAmount('9.99', 'USD')).toBe(999);
    expect(parseAmount('12.5', 'MGA')).toBe(13); // Ariary has no decimals
    expect(parseAmount('1,250.50', 'USD', 'en')).toBe(125050);
    expect(parseAmount('1,250', 'MGA', 'en')).toBe(1250);
    expect(parseAmount('1,25', 'EUR', 'fr')).toBe(125);
    expect(parseAmount('', 'MGA')).toBeNull();
    expect(parseAmount('-5', 'MGA')).toBeNull();
    expect(parseAmount('abc', 'MGA')).toBeNull();
    expect(parseAmount('1.234', 'EUR')).toBeNull();
  });

  it('round-trips amounts to input text', () => {
    expect(amountToInput(1250, 'EUR')).toBe('12,50');
    expect(amountToInput(1250, 'EUR', 'en')).toBe('12.50');
    expect(amountToInput(1200, 'EUR')).toBe('12');
    expect(amountToInput(1250000, 'MGA')).toBe('1250000');
    expect(parseAmount(amountToInput(1205, 'USD'), 'USD')).toBe(1205);
    expect(parseAmount(amountToInput(1205, 'USD', 'en'), 'USD', 'en')).toBe(1205);
  });
});

describe('dates', () => {
  it('adds days across months and leap years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('clamps month additions to the month length', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-11-15', 3)).toBe('2027-02-15');
    expect(addMonths('2026-01-15', -2)).toBe('2025-11-15');
    expect(addMonths('2026-02-28', 1, 31)).toBe('2026-03-31');
  });

  it('computes month bounds and differences', () => {
    expect(startOfMonth('2026-12-11')).toBe('2026-12-01');
    expect(endOfMonth('2026-02-11')).toBe('2026-02-28');
    expect(daysBetween('2026-12-11', '2026-12-31')).toBe(20);
    expect(daysBetween('2026-12-11', '2026-12-01')).toBe(-10);
    expect(lastMonths('2026-02-15', 3)).toEqual(['2025-12', '2026-01', '2026-02']);
  });

  it('validates ISO dates', () => {
    expect(isValidISODate('2026-02-29')).toBe(false);
    expect(isValidISODate('2028-02-29')).toBe(true);
    expect(isValidISODate('2026-1-01')).toBe(false);
  });
});
