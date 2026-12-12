import { addDays, addMonths, parts, startOfMonth } from './dates';
import type { Fx } from './fx';
import { minorFactor, type Currency } from './money';
import type { Account, ISODate, Occurrence, OccurrenceRecord, Recurring } from './types';

/**
 * Amount of one occurrence in minor units of `to` (the main currency by default).
 * A fixed rate set on the recurring wins over the downloaded rates.
 */
export function recurringAmount(
  r: Pick<Recurring, 'amount' | 'currency' | 'rate' | 'rateCurrency'>,
  fx: Fx,
  to: Currency = fx.main,
): number {
  if (r.rate != null && r.rateCurrency != null && r.rateCurrency !== r.currency) {
    const inRateCurrency = Math.round((r.amount / minorFactor(r.currency)) * r.rate * minorFactor(r.rateCurrency));
    return fx.convert(inRateCurrency, r.rateCurrency, to);
  }
  return fx.convert(r.amount, r.currency, to);
}

/** n-th due date (0 = startDate). Computed from the start so month-end days never drift. */
export function nthDueDate(r: Pick<Recurring, 'startDate' | 'frequency'>, n: number): ISODate {
  const day = parts(r.startDate)[2];
  switch (r.frequency) {
    case 'weekly':
      return addDays(r.startDate, 7 * n);
    case 'monthly':
      return addMonths(r.startDate, n, day);
    case 'quarterly':
      return addMonths(r.startDate, 3 * n, day);
    case 'yearly':
      return addMonths(r.startDate, 12 * n, day);
  }
}

/** Due dates of `r` within [from, to], respecting its end date. */
export function dueDatesBetween(r: Recurring, from: ISODate, to: ISODate): ISODate[] {
  const dates: ISODate[] = [];
  for (let n = 0; n < 10000; n++) {
    const d = nthDueDate(r, n);
    if (d > to || (r.endDate && d > r.endDate)) break;
    if (d >= from) dates.push(d);
  }
  return dates;
}

/**
 * Occurrences before the month the recurring was created in are ignored, so that
 * creating "rent since 2020" does not produce years of overdue payments.
 */
export function trackingStart(r: Recurring): ISODate {
  // Transfers are made automatically: none before the day the recurring was created.
  const created = r.kind === 'transfer' ? r.createdAt.slice(0, 10) : startOfMonth(r.createdAt.slice(0, 10));
  return r.startDate > created ? r.startDate : created;
}

const recordKey = (recurringId: number, dueDate: ISODate) => `${recurringId}|${dueDate}`;

export function indexRecords(records: OccurrenceRecord[]): Map<string, OccurrenceRecord> {
  return new Map(records.map((rec) => [recordKey(rec.recurringId, rec.dueDate), rec]));
}

function buildOccurrence(r: Recurring, dueDate: ISODate, index: Map<string, OccurrenceRecord>, today: ISODate): Occurrence {
  const record = index.get(recordKey(r.id, dueDate)) ?? null;
  const status = record ? record.status : dueDate < today ? 'overdue' : 'upcoming';
  return { recurring: r, dueDate, status, record };
}

/**
 * All occurrences of active recurrings within [from, to], with their status.
 * Paid/skipped occurrences come from `records`, so a payment is never counted twice.
 */
export function occurrencesBetween(
  recurrings: Recurring[],
  records: OccurrenceRecord[],
  from: ISODate,
  to: ISODate,
  today: ISODate,
): Occurrence[] {
  const index = indexRecords(records);
  const result: Occurrence[] = [];
  for (const r of recurrings) {
    if (!r.active) continue;
    const start = trackingStart(r);
    for (const d of dueDatesBetween(r, from > start ? from : start, to)) {
      result.push(buildOccurrence(r, d, index, today));
    }
  }
  return result.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.recurring.name.localeCompare(b.recurring.name));
}

/** Unpaid, unskipped occurrences due before `today`. */
export function overdueOccurrences(recurrings: Recurring[], records: OccurrenceRecord[], today: ISODate): Occurrence[] {
  return occurrencesBetween(recurrings, records, '0000-01-01', addDays(today, -1), today).filter((o) => o.status === 'overdue');
}

/** Unpaid occurrences (overdue included) due up to `until`. */
export function unpaidUntil(recurrings: Recurring[], records: OccurrenceRecord[], today: ISODate, until: ISODate): Occurrence[] {
  return occurrencesBetween(recurrings, records, '0000-01-01', until, today).filter(
    (o) => o.status === 'overdue' || o.status === 'upcoming',
  );
}

/** Next unpaid occurrence of one recurring (overdue first), or null when it has ended. */
export function nextUnpaid(r: Recurring, records: OccurrenceRecord[], today: ISODate): Occurrence | null {
  const index = indexRecords(records);
  const start = trackingStart(r);
  for (let n = 0; n < 10000; n++) {
    const d = nthDueDate(r, n);
    if (r.endDate && d > r.endDate) return null;
    if (d < start) continue;
    if (!index.has(recordKey(r.id, d))) return buildOccurrence(r, d, index, today);
  }
  return null;
}

export type RecurringTransferError = 'fromRequired' | 'toRequired' | 'sameAccount' | 'currencyMismatch';

/** Both accounts set, different, and in the same currency (no exchange on recurring transfers). */
export function validateRecurringTransfer(
  accounts: Account[],
  accountId: number | null,
  toAccountId: number | null,
): RecurringTransferError | null {
  const from = accounts.find((a) => a.id === accountId);
  const to = accounts.find((a) => a.id === toAccountId);
  if (!from) return 'fromRequired';
  if (!to) return 'toRequired';
  if (from.id === to.id) return 'sameAccount';
  if (from.currency !== to.currency) return 'currencyMismatch';
  return null;
}

export interface DueTransfer {
  recurring: Recurring;
  dueDate: ISODate;
  accountId: number;
  toAccountId: number;
  /** In the currency of both accounts. */
  amount: number;
}

/**
 * Occurrences of recurring transfers due today or earlier and not yet made. They are
 * made automatically, dated on their due date. A transfer whose accounts are missing,
 * archived or in different currencies stays overdue, to be made by hand.
 */
export function dueTransfers(
  recurrings: Recurring[],
  records: OccurrenceRecord[],
  accounts: Account[],
  today: ISODate,
  fx: Fx,
): DueTransfer[] {
  const transfers = recurrings.filter((r) => r.kind === 'transfer');
  const result: DueTransfer[] = [];
  for (const o of occurrencesBetween(transfers, records, '0000-01-01', today, today)) {
    if (o.status !== 'overdue' && o.status !== 'upcoming') continue;
    const from = accounts.find((a) => a.id === o.recurring.accountId && !a.archived);
    const to = accounts.find((a) => a.id === o.recurring.toAccountId && !a.archived);
    if (!from || !to || validateRecurringTransfer(accounts, from.id, to.id)) continue;
    result.push({
      recurring: o.recurring,
      dueDate: o.dueDate,
      accountId: from.id,
      toAccountId: to.id,
      amount: recurringAmount(o.recurring, fx, from.currency),
    });
  }
  return result;
}

/** Monthly-equivalent cost in the main currency (weekly ×52/12, quarterly /3, yearly /12). */
export function monthlyEquivalent(r: Recurring, fx: Fx): number {
  const a = recurringAmount(r, fx);
  switch (r.frequency) {
    case 'weekly':
      return Math.round((a * 52) / 12);
    case 'monthly':
      return a;
    case 'quarterly':
      return Math.round(a / 3);
    case 'yearly':
      return Math.round(a / 12);
  }
}
