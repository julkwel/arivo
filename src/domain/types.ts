import type { Currency } from './money';

export type { Currency };

/** ISO local date, `YYYY-MM-DD`. */
export type ISODate = string;

export type AccountType = 'cash' | 'bank' | 'mobile' | 'savings';

export interface Account {
  id: number;
  name: string;
  type: AccountType;
  color: string;
  /** Every amount of the account (and of its transactions) is in this currency. */
  currency: Currency;
  /** Integer amount in the currency's minor unit. */
  initialBalance: number;
  archived: boolean;
  createdAt: string;
}

export type TransactionType = 'income' | 'expense' | 'transfer';

export interface Transaction {
  id: number;
  type: TransactionType;
  /** Integer amount in the minor unit of the account's currency, always positive. */
  amount: number;
  /** Transfer fee in the source account's currency, debited from it. 0 for income/expense. */
  fee: number;
  /**
   * Amount credited to the destination account, in its currency, when it differs
   * from the source currency. null = same as `amount`.
   */
  toAmount: number | null;
  accountId: number;
  /** Destination account, transfers only. */
  toAccountId: number | null;
  category: string | null;
  note: string;
  date: ISODate;
  createdAt: string;
  /** Set when the transaction pays a recurring occurrence. */
  recurringId: number | null;
  /**
   * Income or expense typed in another currency than the account's: `amount` is the
   * converted value, these keep what was typed. All null otherwise.
   */
  originalCurrency: Currency | null;
  /** Typed amount, in minor units of `originalCurrency`. */
  originalAmount: number | null;
  /** Units of the account currency for one unit of `originalCurrency`. */
  rate: number | null;
  /** Publication day of the rates used; null when the rate was typed by hand. */
  rateDate: ISODate | null;
  /** Photo of the scanned invoice the expense comes from, when the user kept it. */
  invoiceId?: number | null;
  /** Project (a house, a car) the expense belongs to; expenses only. */
  projectId?: number | null;
}

/** Photo of a scanned invoice (downscaled JPEG data URI). */
export interface Invoice {
  id: number;
  image: string;
  createdAt: string;
}

export type Frequency = 'weekly' | 'monthly' | 'quarterly' | 'yearly';

/**
 * An expense paid by hand, an income received by hand (salary), or a transfer between two
 * accounts made automatically on its due date.
 */
export type RecurringKind = 'expense' | 'income' | 'transfer';

export interface Recurring {
  id: number;
  kind: RecurringKind;
  name: string;
  /** Integer amount in the currency's minor unit (Ariary, or cents for EUR/USD). */
  amount: number;
  currency: Currency;
  /**
   * Optional fixed rate: one unit of `currency` is worth `rate` units of
   * `rateCurrency`. Without it, the downloaded exchange rates are used.
   */
  rate: number | null;
  rateCurrency: Currency | null;
  frequency: Frequency;
  /** First due date. */
  startDate: ISODate;
  endDate: ISODate | null;
  /** Account paid from (received on, for an income); the source account of a transfer. */
  accountId: number | null;
  /** Destination account of a transfer, null for expenses. */
  toAccountId: number | null;
  category: string;
  active: boolean;
  /** Reminder N days before the due date. */
  remindDaysBefore: number;
  createdAt: string;
}

export type OccurrenceRecordStatus = 'paid' | 'skipped';

/** A recurring occurrence that has been dealt with (paid or skipped). */
export interface OccurrenceRecord {
  id: number;
  recurringId: number;
  dueDate: ISODate;
  status: OccurrenceRecordStatus;
  transactionId: number | null;
}

export type OccurrenceStatus = 'paid' | 'skipped' | 'upcoming' | 'overdue';

export interface Occurrence {
  recurring: Recurring;
  dueDate: ISODate;
  status: OccurrenceStatus;
  record: OccurrenceRecord | null;
}
