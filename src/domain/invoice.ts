import { isValidISODate } from './dates';
import { minorFactor, type Currency } from './money';
import type { ISODate } from './types';
import type { TransactionDraft } from './validation';

/**
 * Reading a scanned invoice, fully on the device: the OCR engine (ML Kit on Android,
 * Tesseract in the web app) gives pieces of text with their position; this file puts
 * them back into rows and guesses the items, the date and the total with heuristics.
 * Nothing here is sure: the user checks every line before anything is saved.
 */

/** A piece of text read by the OCR engine, with its position in the image when known. */
export interface OcrText {
  text: string;
  box?: { x: number; y: number; width: number; height: number };
  /** Slope of the text in degrees, image coordinates (positive = going down to the right). */
  angle?: number;
}

export interface InvoiceLine {
  label: string;
  quantity: number;
  /** Minor units of the invoice currency. */
  unitPrice: number;
  /** Minor units: what the invoice says the line costs. */
  amount: number;
}

export interface ParsedInvoice {
  vendor: string | null;
  date: ISODate | null;
  currency: Currency | null;
  /** Total printed on the invoice (minor units), null when not found. */
  total: number | null;
  lines: InvoiceLine[];
}

const median = (values: number[]) => {
  if (!values.length) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/**
 * Puts the pieces of text back into the rows of the invoice. Engines often read a table
 * column by column; pieces at the same height (once the photo's slope is corrected) are
 * one row, read from left to right.
 */
export function rowsFromOcr(items: OcrText[]): string[] {
  const boxed = items.filter((i) => i.box && i.text.trim());
  if (boxed.length < items.filter((i) => i.text.trim()).length) {
    return items.flatMap((i) => i.text.split('\n')).filter((t) => t.trim());
  }
  const slope = Math.tan((median(boxed.filter((i) => i.angle != null).map((i) => i.angle!)) * Math.PI) / 180);
  const pieces = boxed
    .map((i) => {
      const b = i.box!;
      const cx = b.x + b.width / 2;
      return { text: i.text.trim(), x: b.x, y: b.y + b.height / 2 - slope * cx, h: b.height };
    })
    .sort((a, b) => a.y - b.y);
  const lineHeight = median(pieces.map((p) => p.h));
  const rows: { y: number; pieces: typeof pieces }[] = [];
  for (const p of pieces) {
    const row = rows.find((r) => Math.abs(r.y - p.y) <= Math.min(p.h, lineHeight) * 0.5);
    if (row) {
      row.pieces.push(p);
      row.y = row.pieces.reduce((s, q) => s + q.y, 0) / row.pieces.length;
    } else rows.push({ y: p.y, pieces: [p] });
  }
  return rows
    .sort((a, b) => a.y - b.y)
    .map((r) =>
      r.pieces
        .sort((a, b) => a.x - b.x)
        .map((p) => p.text)
        .join('  '),
    );
}

/** Lower case, no accents: for keyword matching. */
const plain = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase();

const CURRENCY_WORDS: [RegExp, Currency][] = [
  [/(^|[^a-z])(ar|ariary|mga)([^a-z]|$)/, 'MGA'],
  [/€|(^|[^a-z])eur(os?)?([^a-z]|$)/, 'EUR'],
  [/\$|(^|[^a-z])usd([^a-z]|$)/, 'USD'],
];
/** Currency marks glued to or standing between amounts: ignored when reading numbers. */
const CURRENCY_MARK = /^(ar|ariary|mga|fmg|eur|euros?|usd|€|\$)$/i;
const FILLER = /^(x|×|=|:|\||@|à|a|\*|-|–)$/i;

/** Rows that are never items: totals, taxes, payment, identity of the shop or the customer. */
const NOT_ITEM =
  /(^|[^a-z])(total|sous[- ]?total|net a payer|a payer|tva|t\.v\.a|ht|ttc|remise|rabais|acompte|avance|reste|rendu|monnaie|especes|cheque|nif|stat|rcs|tel|telephone|facture|date|caisse|merci|client|adresse|ticket|vendeur|page|cin|bp|e-?mail|solde|arrete|signature)([^a-z]|$)/;

/** Total rows, by how much they are trusted. */
const TOTAL_WORDS: [RegExp, number][] = [
  [/net a payer|total a payer|montant a payer|reste a payer/, 5],
  [/total ttc|montant ttc|total general|grand total|montant total/, 4],
  [/(^|[^a-z])a payer([^a-z]|$)/, 3],
  // "Arrêtée la présente facture à la somme de 7 028 000 Ariary".
  [/somme de/, 3],
  [/(^|[^a-z])total([^a-z]|$)/, 2],
];
const NOT_TOTAL = /sous[- ]?total|total ht|(^|[^a-z])ht([^a-z]|$)|tva|t\.v\.a|remise|rabais|acompte|avance|rendu|monnaie|especes/;

/** Common OCR mistakes inside a number: O, C or D for 0 (a blurred 0), l or I for 1, S for 5. */
function fixDigits(token: string): string {
  // A thousands group: "OOO", "00C", "50C" at the cut edge of a receipt.
  if (/^[\dOo][\dOoCcD]{2}$/.test(token) && /[\dOo]{2}/.test(token)) return token.replace(/[OoCcD]/g, '0');
  if (!/\d/.test(token) || !/^[\dOoIlS.,']+$/.test(token)) return token;
  return token.replace(/[Oo]/g, '0').replace(/[Il]/g, '1').replace(/S/g, '5');
}

/** Strips currency signs and dashes glued to a number: "32000Ar", "€12,50", "15.000,-". */
function stripMarks(token: string): string {
  return token
    .replace(/^(€|\$)/, '')
    .replace(/(ar|mga|€|\$|,-|\.-|-)$/i, '')
    .replace(/[.,]$/, '');
}

interface Group {
  raw: string;
  /** Digits only, no separator. */
  int: boolean;
  value: number;
}

/** "32000", "1.250.000", "12,50", "1 250,50" are numbers; "000" alone is only a thousands group. */
function readGroup(raw: string): Group | null {
  if (/^\d+$/.test(raw)) return { raw, int: true, value: Number(raw) };
  if (/^\d{1,3}([.,']\d{3})+$/.test(raw)) return { raw, int: false, value: Number(raw.replace(/[.,']/g, '')) };
  const m = /^(\d{1,3}(?:[.,']\d{3})*|\d+)[.,](\d{1,2})$/.exec(raw);
  if (m) return { raw, int: false, value: Number(`${m[1].replace(/[.,']/g, '')}.${m[2]}`) };
  return null;
}

interface Num {
  value: number;
  text: string;
  /** A standalone group like "000" or "050": only valid glued to the previous one. */
  partial: boolean;
}

/**
 * Every way to read space-separated groups as numbers: "32 000 320 000" may be
 * [32000, 320000] or [32, 0, 320, 0]... Spaces group thousands in Ariary amounts but
 * also separate the columns, so all readings are tried and the most coherent kept.
 */
function readings(groups: Group[]): Num[][] {
  if (groups.length > 12) return [groups.map((g) => ({ value: g.value, text: g.raw, partial: false }))];
  const out: Num[][] = [];
  const walk = (i: number, acc: Num[]) => {
    if (i === groups.length) return void out.push(acc);
    const g = groups[i];
    const prev = acc[acc.length - 1];
    // Glue a 3-digit group (optionally with decimals) to the previous integer.
    if (prev && /^\d{3}([.,]\d{1,2})?$/.test(g.raw) && Number.isInteger(prev.value) && !/[.,]\d{1,2}$/.test(prev.text)) {
      const digits = `${prev.text.replace(/\D/g, '')}${g.raw.replace(/[.,]/, '.')}`;
      walk(i + 1, [...acc.slice(0, -1), { value: Number(digits), text: `${prev.text} ${g.raw}`, partial: false }]);
    }
    walk(i + 1, [...acc, { value: g.value, text: g.raw, partial: g.int && g.raw.length > 1 && g.raw.startsWith('0') }]);
  };
  walk(0, []);
  return out;
}

const close = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.011, Math.abs(b) * 0.002);
const plausibleQuantity = (q: number) => q > 0 && q <= 100000 && Math.abs(q * 1000 - Math.round(q * 1000)) < 1e-6;

interface Reading {
  quantity: number;
  unitPrice: number;
  amount: number;
  score: number;
  /** Numbers not used for quantity/price/amount: they belong to the label ("Fer de 8"). */
  leftover: string[];
  count: number;
  usedPrefix: boolean;
}

function interpret(nums: Num[], prefix: number | null): Reading | null {
  if (!nums.length || nums.some((n) => n.partial)) return null;
  const k = nums.length;
  const amount = nums[k - 1].value;
  if (!(amount > 0)) return null;
  const rest = (used: number) => nums.slice(0, k - used).map((n) => n.text);
  const base = { amount, count: k };
  if (k >= 3) {
    const a = nums[k - 3].value;
    const b = nums[k - 2].value;
    if (a > 0 && b > 0 && close(a * b, amount)) {
      const [quantity, unitPrice] = a <= b ? [a, b] : [b, a];
      if (plausibleQuantity(quantity)) return { ...base, quantity, unitPrice, score: 3, leftover: rest(3), usedPrefix: false };
    }
  }
  if (k >= 2) {
    const a = nums[k - 2].value;
    if (prefix && a > 0 && close(prefix * a, amount)) {
      return { ...base, quantity: prefix, unitPrice: a, score: 3, leftover: rest(2), usedPrefix: true };
    }
    if (a > 0 && a <= amount) {
      const ratio = amount / a;
      const r = Math.round(ratio);
      if (Math.abs(ratio - r) < 0.005 && r >= 1) {
        const [quantity, unitPrice] = a <= r ? [a, r] : [r, a];
        if (plausibleQuantity(quantity)) return { ...base, quantity, unitPrice, score: 2, leftover: rest(2), usedPrefix: false };
      }
    }
  }
  if (prefix) return { ...base, quantity: prefix, unitPrice: amount / prefix, score: 1.5, leftover: rest(1), usedPrefix: true };
  return { ...base, quantity: 1, unitPrice: amount, score: 1, leftover: rest(1), usedPrefix: false };
}

const better = (a: Reading, b: Reading) =>
  a.score !== b.score ? a.score > b.score : a.leftover.length !== b.leftover.length ? a.leftover.length < b.leftover.length : a.count < b.count;

const toMinor = (value: number, currency: Currency) => Math.round(value * minorFactor(currency));

/** Splits a row into its label and the numbers at its end. */
function splitRow(row: string) {
  const tokens = row
    .replace(/[|]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => fixDigits(t));
  const groups: Group[] = [];
  let start = tokens.length;
  for (let i = tokens.length - 1; i >= 0; i--) {
    const t = tokens[i];
    if (CURRENCY_MARK.test(t) || FILLER.test(t)) {
      start = i;
      continue;
    }
    const g = readGroup(stripMarks(t));
    if (!g) break;
    groups.unshift(g);
    start = i;
  }
  let label = tokens.slice(0, start);
  // "10 x Ciment" / "10 Ciment": a small number before the label may be the quantity.
  let prefix: number | null = null;
  if (label.length > 1 && /^[1-9]\d{0,3}([.,]\d{1,2})?$/.test(label[0])) {
    prefix = Number(label[0].replace(',', '.'));
  }
  // Fillers left at the end of the label ("Ciment x").
  while (label.length && (FILLER.test(label[label.length - 1]) || CURRENCY_MARK.test(label[label.length - 1]))) label = label.slice(0, -1);
  return { label, groups, prefix };
}

/** Reads one row as an item, or null when it is not one. */
export function parseItemRow(row: string, currency: Currency): InvoiceLine | null {
  const p = plain(row);
  if (NOT_ITEM.test(p)) return null;
  const { label, groups, prefix } = splitRow(row);
  if (!groups.length) return null;
  let best: Reading | null = null;
  for (const nums of readings(groups)) {
    const r = interpret(nums, prefix);
    if (r && (!best || better(r, best))) best = r;
  }
  if (!best) return null;
  const words = (best.usedPrefix ? label.slice(1) : label).filter((w) => !/^(x|×)$/i.test(w));
  const text = [...words, ...best.leftover].join(' ').trim();
  // An item has a name: rows of numbers only are phone numbers, references, page footers.
  if ((text.match(/\p{L}/gu) ?? []).length < 2) return null;
  const amount = toMinor(best.amount, currency);
  return {
    label: text,
    quantity: best.quantity,
    unitPrice: toMinor(best.unitPrice, currency),
    amount,
  };
}

/** The largest number of a row, reading spaces as thousands separators when they can be. */
function largestNumber(row: string): number | null {
  // Every run of numbers counts, not only the one at the end ("à la somme de 7 028 000 Ariary.").
  const runs: Group[][] = [[]];
  for (const t of row.replace(/[|]/g, ' ').split(/\s+/).filter(Boolean)) {
    const g = readGroup(stripMarks(fixDigits(t)));
    if (g) runs[runs.length - 1].push(g);
    else if (runs[runs.length - 1].length) runs.push([]);
  }
  let best: number | null = null;
  for (const groups of runs) {
    for (const nums of readings(groups)) {
      if (nums.some((n) => n.partial)) continue;
      for (const n of nums) if (n.value > 0 && (best == null || n.value > best)) best = n.value;
    }
  }
  return best;
}

function findTotal(rows: string[], currency: Currency): number | null {
  let best: { rank: number; value: number } | null = null;
  rows.forEach((row, i) => {
    const p = plain(row);
    if (NOT_TOTAL.test(p) && !/net a payer|total ttc|montant ttc/.test(p)) return;
    const rank = TOTAL_WORDS.find(([re]) => re.test(p))?.[1];
    if (!rank) return;
    // The amount may be printed on the next row, alone.
    let value = largestNumber(row);
    if (value == null && rows[i + 1] && !/\p{L}{2}/u.test(rows[i + 1].replace(/(ar|mga|ariary|eur)/gi, ''))) {
      value = largestNumber(rows[i + 1]);
    }
    if (value == null) return;
    if (!best || rank > best.rank || (rank === best.rank && value > best.value)) best = { rank, value };
  });
  return best ? toMinor((best as { value: number }).value, currency) : null;
}

const MONTHS: Record<string, number> = {
  janvier: 1, janv: 1, jan: 1, january: 1,
  fevrier: 2, fevr: 2, fev: 2, february: 2, feb: 2,
  mars: 3, mar: 3, march: 3,
  avril: 4, avr: 4, april: 4, apr: 4,
  mai: 5, may: 5,
  juin: 6, june: 6, jun: 6,
  juillet: 7, juil: 7, july: 7, jul: 7,
  aout: 8, august: 8, aug: 8,
  septembre: 9, sept: 9, sep: 9, september: 9,
  octobre: 10, oct: 10, october: 10,
  novembre: 11, nov: 11, november: 11,
  decembre: 12, dec: 12, december: 12,
};

const iso = (y: number, m: number, d: number): ISODate | null => {
  const year = y < 100 ? 2000 + y : y;
  const s = `${year}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return year >= 2000 && year <= 2099 && isValidISODate(s) ? s : null;
};

/** Dates of a row: 12/12/2026, 12-12-26, 12.12.2026, 2026-12-12, 12 décembre 2026. */
function datesIn(row: string): ISODate[] {
  const p = plain(row);
  const out: ISODate[] = [];
  for (const m of p.matchAll(/(?<!\d)(\d{4})-(\d{1,2})-(\d{1,2})(?!\d)/g)) {
    const d = iso(+m[1], +m[2], +m[3]);
    if (d) out.push(d);
  }
  for (const m of p.matchAll(/(?<!\d)(\d{1,2})\s?[/.-]\s?(\d{1,2})\s?[/.-]\s?(\d{4}|\d{2})(?!\d)/g)) {
    const d = iso(+m[3], +m[2], +m[1]);
    if (d) out.push(d);
  }
  for (const m of p.matchAll(/(?<!\d)(\d{1,2})(?:er)?\s+([a-z]{3,9})\.?\s+(\d{4})(?!\d)/g)) {
    const month = MONTHS[m[2]];
    const d = month ? iso(+m[3], month, +m[1]) : null;
    if (d) out.push(d);
  }
  return out;
}

/** The invoice date: preferably on a row that says "date" or "le", never in the future. */
function findDate(rows: string[], today: ISODate): ISODate | null {
  let fallback: ISODate | null = null;
  for (const row of rows) {
    const dates = datesIn(row).filter((d) => d <= today);
    if (!dates.length) continue;
    if (/(^|[^a-z])(date|le|du|fait)([^a-z]|$)/.test(plain(row))) return dates[0];
    fallback ??= dates[0];
  }
  return fallback;
}

function findCurrency(rows: string[]): Currency | null {
  const counts = new Map<Currency, number>();
  for (const row of rows) {
    const p = plain(row);
    for (const [re, c] of CURRENCY_WORDS) if (re.test(p)) counts.set(c, (counts.get(c) ?? 0) + 1);
  }
  let best: Currency | null = null;
  for (const [c, n] of counts) if (!best || n > counts.get(best)!) best = c;
  return best;
}

/** The shop's name: usually the first line of text at the top. */
function findVendor(rows: string[]): string | null {
  for (const row of rows.slice(0, 4)) {
    const t = row.replace(/\s{2,}/g, ' ').trim();
    const letters = (t.match(/\p{L}/gu) ?? []).length;
    if (letters >= 3 && letters >= t.replace(/\s/g, '').length * 0.6 && !/facture|invoice|date|ticket/.test(plain(t))) {
      return t.slice(0, 40);
    }
  }
  return null;
}

/**
 * Reads the rows of an invoice. Amounts are in `fallbackCurrency` unless the invoice
 * shows another one (Ar, €, $).
 */
export function parseInvoice(rows: string[], fallbackCurrency: Currency, today: ISODate): ParsedInvoice {
  const currency = findCurrency(rows);
  const c = currency ?? fallbackCurrency;
  const lines: InvoiceLine[] = [];
  const hasWord = (row: string) => /\p{L}{2}/u.test(row.replace(/(^|\s)(x|ar|mga|eur)(?=\s|$)/gi, ' '));
  for (let i = 0; i < rows.length; i++) {
    // Receipts often print the name on one row and "2 x 32 500   65 000" on the next.
    const next = rows[i + 1];
    if (next && !hasWord(next) && hasWord(rows[i]) && !NOT_ITEM.test(plain(rows[i]))) {
      const joined = parseItemRow(`${rows[i].trim()} ${next.trim()}`, c);
      if (joined) {
        lines.push(joined);
        i++;
        continue;
      }
    }
    const line = parseItemRow(rows[i], c);
    if (line) lines.push(line);
  }
  return {
    vendor: findVendor(rows),
    date: findDate(rows, today),
    currency,
    total: findTotal(rows, c),
    lines,
  };
}

// Review: the lines as the user corrects them, and the expenses they become.

export interface ReviewLine {
  label: string;
  quantity: number;
  unitPrice: number;
  /** What the line costs; differs from quantity × price only when read so on the invoice. */
  amount: number;
  category: string;
}

export const linesTotal = (lines: Pick<ReviewLine, 'amount'>[]) => lines.reduce((s, l) => s + l.amount, 0);

/** Printed total minus the lines' total; null when no total was read (nothing to compare). */
export function totalGap(total: number | null, lines: Pick<ReviewLine, 'amount'>[]): number | null {
  return total == null ? null : total - linesTotal(lines);
}

/**
 * Spreads a gap over the lines in proportion to their amounts (a discount, taxes or
 * delivery printed only in the total), so that they add up to the printed total. The
 * rounding rest goes to the largest line. Lines never go below 1 minor unit.
 */
export function spreadGap<L extends Pick<ReviewLine, 'amount'>>(lines: L[], gap: number): L[] {
  const sum = linesTotal(lines);
  if (!gap || sum <= 0 || sum + gap < lines.length) return lines;
  const out = lines.map((l) => ({ ...l, amount: Math.max(1, Math.round((l.amount * (sum + gap)) / sum)) }));
  const rest = sum + gap - linesTotal(out);
  const largest = out.reduce((best, l, i) => (l.amount > out[best].amount ? i : best), 0);
  out[largest] = { ...out[largest], amount: out[largest].amount + rest };
  return out;
}

export type ScanMode = 'lines' | 'single';

export interface ScanSave {
  mode: ScanMode;
  lines: ReviewLine[];
  /** The invoice's total; the lines' total when none was read. */
  total: number;
  accountId: number;
  date: ISODate;
  /** Category of the single expense. */
  category: string;
  vendor: string;
  /** Formats a quantity for the notes ("×2,5"). */
  quantity: (q: number) => string;
  /** Project every expense of the invoice belongs to, if any. */
  projectId?: number | null;
}

const NOTE_MAX = 500;

const lineText = (l: ReviewLine, quantity: (q: number) => string) =>
  `${l.label.trim() || '—'}${l.quantity !== 1 ? ` ×${quantity(l.quantity)}` : ''}`;

/** The expenses to create: one per line, or a single one with the detail in its note. */
export function scanExpenses(s: ScanSave): TransactionDraft[] {
  const expense = (amount: number, category: string, note: string): TransactionDraft => ({
    type: 'expense',
    amount,
    fee: 0,
    toAmount: null,
    accountId: s.accountId,
    toAccountId: null,
    category,
    note,
    date: s.date,
    recurringId: null,
    originalCurrency: null,
    originalAmount: null,
    rate: null,
    rateDate: null,
    projectId: s.projectId ?? null,
  });
  const vendor = s.vendor.trim();
  if (s.mode === 'single') {
    const detail = s.lines.map((l) => lineText(l, s.quantity)).join(', ');
    let note = vendor ? `${vendor} : ${detail}` : detail;
    if (note.length > NOTE_MAX) note = `${note.slice(0, NOTE_MAX - 1)}…`;
    return [expense(s.total, s.category, note)];
  }
  return s.lines
    .filter((l) => l.amount > 0)
    .map((l) => expense(l.amount, l.category, vendor ? `${lineText(l, s.quantity)} · ${vendor}` : lineText(l, s.quantity)));
}
