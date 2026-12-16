import { isValidISODate } from './dates';
import { isCurrency } from './money';
import type { ISODate, Transaction, TransactionType } from './types';

export type TransactionDraft = Omit<Transaction, 'id' | 'createdAt'>;

export type DraftError =
  | 'amountRequired'
  | 'accountRequired'
  | 'destinationRequired'
  | 'sameAccount'
  | 'invalidFee'
  | 'invalidReceived'
  | 'invalidDate'
  | 'invalidRate';

const TRANSACTION_TYPES: readonly TransactionType[] = ['expense', 'income', 'transfer'];

/** Type asked for in a route param (?type=income); anything else, typed by hand on the web, is an expense. */
export function parseTransactionType(param: string | string[] | undefined): TransactionType {
  const value = Array.isArray(param) ? param[0] : param;
  return TRANSACTION_TYPES.includes(value as TransactionType) ? (value as TransactionType) : 'expense';
}

/** Returns the first problem with a transaction draft, or null when it can be saved. */
export function validateTransaction(d: TransactionDraft): DraftError | null {
  // A typed foreign amount is checked first: without a rate, the converted amount is 0.
  if (d.originalCurrency != null) {
    if (!isCurrency(d.originalCurrency) || !Number.isSafeInteger(d.originalAmount) || d.originalAmount! <= 0) return 'amountRequired';
    if (d.rate == null || !Number.isFinite(d.rate) || d.rate <= 0) return 'invalidRate';
  }
  if (!Number.isSafeInteger(d.amount) || d.amount <= 0) return 'amountRequired';
  if (!d.accountId) return 'accountRequired';
  if (!isValidISODate(d.date)) return 'invalidDate';
  if (d.type === 'transfer') {
    if (!d.toAccountId) return 'destinationRequired';
    if (d.toAccountId === d.accountId) return 'sameAccount';
    if (!Number.isSafeInteger(d.fee) || d.fee < 0) return 'invalidFee';
    if (d.toAmount != null && (!Number.isSafeInteger(d.toAmount) || d.toAmount <= 0)) return 'invalidReceived';
  }
  return null;
}

/**
 * Normalizes a draft before saving: no fee/destination outside transfers, no category
 * on transfers, a received amount only between accounts of different currencies, and
 * a typed foreign amount only on incomes and expenses, a project only on expenses.
 */
export function normalizeTransaction(d: TransactionDraft, sameCurrency = true): TransactionDraft {
  if (d.type === 'transfer') {
    return {
      ...d,
      category: null,
      note: d.note.trim(),
      toAmount: sameCurrency ? null : d.toAmount,
      projectId: null,
      ...NO_ORIGINAL,
    };
  }
  const original = d.originalCurrency != null ? {} : NO_ORIGINAL;
  return {
    ...d,
    fee: 0,
    toAccountId: null,
    toAmount: null,
    note: d.note.trim(),
    projectId: d.type === 'expense' ? (d.projectId ?? null) : null,
    ...original,
  };
}

/**
 * A copy of an operation to save again ("Duplicate"): same amounts, account, category, note
 * and project, dated `today`, without the invoice photo or the recurring payment it settled.
 */
export function duplicateTransaction(t: Transaction, today: ISODate): TransactionDraft {
  return {
    type: t.type,
    amount: t.amount,
    fee: t.fee,
    toAmount: t.toAmount,
    accountId: t.accountId,
    toAccountId: t.toAccountId,
    category: t.category,
    note: t.note,
    date: today,
    recurringId: null,
    originalCurrency: t.originalCurrency,
    originalAmount: t.originalAmount,
    rate: t.rate,
    rateDate: t.rateDate,
    invoiceId: null,
    projectId: t.projectId ?? null,
  };
}

const NO_ORIGINAL = { originalCurrency: null, originalAmount: null, rate: null, rateDate: null } as const;
