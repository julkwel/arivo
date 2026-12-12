import { makeFx } from '../fx';
import type { Account, OccurrenceRecord, Recurring, Transaction } from '../types';

/** Converter for Ariary-only data (bundled rates). */
export const fx = makeFx('MGA');

let nextId = 1;

export function account(p: Partial<Account> = {}): Account {
  return {
    id: nextId++,
    name: 'Compte',
    type: 'bank',
    color: '#fff',
    currency: 'MGA',
    initialBalance: 0,
    archived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...p,
  };
}

export function tx(p: Partial<Transaction> & Pick<Transaction, 'type' | 'amount' | 'accountId'>): Transaction {
  return {
    id: nextId++,
    fee: 0,
    toAmount: null,
    toAccountId: null,
    category: null,
    note: '',
    date: '2026-12-01',
    createdAt: '2026-12-01T00:00:00.000Z',
    recurringId: null,
    originalCurrency: null,
    originalAmount: null,
    rate: null,
    rateDate: null,
    ...p,
  };
}

export function recurring(p: Partial<Recurring> = {}): Recurring {
  return {
    id: nextId++,
    kind: 'expense',
    name: 'Loyer',
    amount: 300000,
    currency: 'MGA',
    rate: null,
    rateCurrency: null,
    frequency: 'monthly',
    startDate: '2026-01-05',
    endDate: null,
    accountId: null,
    toAccountId: null,
    category: 'housing',
    active: true,
    remindDaysBefore: 2,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...p,
  };
}

export function paid(r: Recurring, dueDate: string, status: OccurrenceRecord['status'] = 'paid'): OccurrenceRecord {
  return {
    id: nextId++,
    recurringId: r.id,
    dueDate,
    status,
    transactionId: null,
  };
}
