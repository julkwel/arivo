import { isValidISODate } from './dates';
import type { Transaction } from './types';

export type TransactionDraft = Omit<Transaction, 'id' | 'createdAt'>;

export type DraftError =
  'amountRequired' | 'accountRequired' | 'destinationRequired' | 'sameAccount' | 'invalidFee' | 'invalidReceived' | 'invalidDate';

/** Returns the first problem with a transaction draft, or null when it can be saved. */
export function validateTransaction(d: TransactionDraft): DraftError | null {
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
 * on transfers, and a received amount only between accounts of different currencies.
 */
export function normalizeTransaction(d: TransactionDraft, sameCurrency = true): TransactionDraft {
  if (d.type === 'transfer') {
    return {
      ...d,
      category: null,
      note: d.note.trim(),
      toAmount: sameCurrency ? null : d.toAmount,
    };
  }
  return {
    ...d,
    fee: 0,
    toAccountId: null,
    toAmount: null,
    note: d.note.trim(),
  };
}
