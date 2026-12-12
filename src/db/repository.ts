import type { SQLiteDatabase } from 'expo-sqlite';
import type { BankRates } from '../domain/bank';
import { BACKUP_VERSION, type Backup } from '../domain/exchange';
import { BUNDLED_RATES, type RateTable } from '../domain/fx';
import { isCurrency, type Currency } from '../domain/money';
import type { Account, ISODate, OccurrenceRecord, Recurring, Transaction } from '../domain/types';
import type { TransactionDraft } from '../domain/validation';

// Row shapes as stored in SQLite (snake_case, booleans as 0/1).

interface AccountRow {
  id: number;
  name: string;
  type: Account['type'];
  color: string;
  currency: string;
  initial_balance: number;
  archived: number;
  created_at: string;
}

interface TransactionRow {
  id: number;
  type: Transaction['type'];
  amount: number;
  fee: number;
  to_amount: number | null;
  account_id: number;
  to_account_id: number | null;
  category: string | null;
  note: string;
  date: string;
  created_at: string;
  recurring_id: number | null;
}

interface RecurringRow {
  id: number;
  name: string;
  amount: number;
  currency: string;
  rate: number | null;
  rate_currency: string | null;
  frequency: Recurring['frequency'];
  start_date: string;
  end_date: string | null;
  account_id: number | null;
  category: string;
  active: number;
  remind_days_before: number;
  created_at: string;
}

interface RecordRow {
  id: number;
  recurring_id: number;
  due_date: string;
  status: OccurrenceRecord['status'];
  transaction_id: number | null;
}

// Codes outside the supported list cannot be written by the app; fall back to Ariary.
const currencyOf = (code: string): Currency => (isCurrency(code) ? code : 'MGA');

const toAccount = (r: AccountRow): Account => ({
  id: r.id,
  name: r.name,
  type: r.type,
  color: r.color,
  currency: currencyOf(r.currency),
  initialBalance: r.initial_balance,
  archived: !!r.archived,
  createdAt: r.created_at,
});

const toTransaction = (r: TransactionRow): Transaction => ({
  id: r.id,
  type: r.type,
  amount: r.amount,
  fee: r.fee,
  toAmount: r.to_amount,
  accountId: r.account_id,
  toAccountId: r.to_account_id,
  category: r.category,
  note: r.note,
  date: r.date,
  createdAt: r.created_at,
  recurringId: r.recurring_id,
});

const toRecurring = (r: RecurringRow): Recurring => ({
  id: r.id,
  name: r.name,
  amount: r.amount,
  currency: currencyOf(r.currency),
  rate: r.rate,
  rateCurrency: r.rate_currency == null ? null : currencyOf(r.rate_currency),
  frequency: r.frequency,
  startDate: r.start_date,
  endDate: r.end_date,
  accountId: r.account_id,
  category: r.category,
  active: !!r.active,
  remindDaysBefore: r.remind_days_before,
  createdAt: r.created_at,
});

const toRecord = (r: RecordRow): OccurrenceRecord => ({
  id: r.id,
  recurringId: r.recurring_id,
  dueDate: r.due_date,
  status: r.status,
  transactionId: r.transaction_id,
});

export interface Snapshot {
  accounts: Account[];
  transactions: Transaction[];
  recurrings: Recurring[];
  records: OccurrenceRecord[];
  settings: Record<string, string>;
}

export async function loadSnapshot(db: SQLiteDatabase): Promise<Snapshot> {
  const [accounts, transactions, recurrings, records, settings] = await Promise.all([
    db.getAllAsync<AccountRow>('SELECT * FROM accounts ORDER BY archived, id'),
    db.getAllAsync<TransactionRow>('SELECT * FROM transactions ORDER BY date DESC, id DESC'),
    db.getAllAsync<RecurringRow>('SELECT * FROM recurrings ORDER BY name COLLATE NOCASE'),
    db.getAllAsync<RecordRow>('SELECT * FROM occurrence_records'),
    db.getAllAsync<{ key: string; value: string }>('SELECT * FROM settings'),
  ]);
  return {
    accounts: accounts.map(toAccount),
    transactions: transactions.map(toTransaction),
    recurrings: recurrings.map(toRecurring),
    records: records.map(toRecord),
    settings: Object.fromEntries(settings.map((s) => [s.key, s.value])),
  };
}

const now = () => new Date().toISOString();

// Accounts

export type AccountDraft = Pick<Account, 'name' | 'type' | 'color' | 'currency' | 'initialBalance'>;

export async function insertAccount(db: SQLiteDatabase, a: AccountDraft): Promise<number> {
  const r = await db.runAsync(
    'INSERT INTO accounts (name, type, color, currency, initial_balance, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    a.name.trim(),
    a.type,
    a.color,
    a.currency,
    a.initialBalance,
    now(),
  );
  return r.lastInsertRowId;
}

export class CurrencyLockedError extends Error {}

/**
 * The currency of an account with transactions cannot change: its amounts would
 * silently mean something else.
 */
export async function updateAccount(db: SQLiteDatabase, id: number, a: AccountDraft): Promise<void> {
  await db.withTransactionAsync(async () => {
    const current = await db.getFirstAsync<{ currency: string }>('SELECT currency FROM accounts WHERE id = ?', id);
    if (current && current.currency !== a.currency && (await accountHasTransactions(db, id))) {
      throw new CurrencyLockedError('account has transactions');
    }
    await db.runAsync(
      'UPDATE accounts SET name = ?, type = ?, color = ?, currency = ?, initial_balance = ? WHERE id = ?',
      a.name.trim(),
      a.type,
      a.color,
      a.currency,
      a.initialBalance,
      id,
    );
  });
}

export async function accountHasTransactions(db: SQLiteDatabase, id: number): Promise<boolean> {
  const used = await db.getFirstAsync<{ n: number }>(
    'SELECT COUNT(*) AS n FROM transactions WHERE account_id = ? OR to_account_id = ?',
    id,
    id,
  );
  return !!used && used.n > 0;
}

export async function setAccountArchived(db: SQLiteDatabase, id: number, archived: boolean): Promise<void> {
  await db.runAsync('UPDATE accounts SET archived = ? WHERE id = ?', archived ? 1 : 0, id);
}

export class AccountInUseError extends Error {}

/** Deletes an account that has no transactions; otherwise it must be archived. */
export async function deleteAccount(db: SQLiteDatabase, id: number): Promise<void> {
  if (await accountHasTransactions(db, id)) throw new AccountInUseError('account has transactions');
  await db.runAsync('DELETE FROM accounts WHERE id = ?', id);
}

// Transactions

export async function insertTransaction(db: SQLiteDatabase, t: TransactionDraft): Promise<number> {
  const r = await db.runAsync(
    `INSERT INTO transactions (type, amount, fee, to_amount, account_id, to_account_id, category, note, date, created_at, recurring_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    t.type,
    t.amount,
    t.fee,
    t.toAmount,
    t.accountId,
    t.toAccountId,
    t.category,
    t.note,
    t.date,
    now(),
    t.recurringId,
  );
  return r.lastInsertRowId;
}

export async function updateTransaction(db: SQLiteDatabase, id: number, t: TransactionDraft): Promise<void> {
  await db.runAsync(
    `UPDATE transactions SET type = ?, amount = ?, fee = ?, to_amount = ?, account_id = ?, to_account_id = ?,
     category = ?, note = ?, date = ? WHERE id = ?`,
    t.type,
    t.amount,
    t.fee,
    t.toAmount,
    t.accountId,
    t.toAccountId,
    t.category,
    t.note,
    t.date,
    id,
  );
}

/** Deleting a recurring payment also deletes its record (ON DELETE CASCADE): the occurrence is due again. */
export async function deleteTransaction(db: SQLiteDatabase, id: number): Promise<void> {
  await db.runAsync('DELETE FROM transactions WHERE id = ?', id);
}

// Recurrings

export type RecurringDraft = Omit<Recurring, 'id' | 'createdAt'>;

export async function insertRecurring(db: SQLiteDatabase, r: RecurringDraft): Promise<number> {
  const res = await db.runAsync(
    `INSERT INTO recurrings (name, amount, currency, rate, rate_currency, frequency, start_date, end_date, account_id,
     category, active, remind_days_before, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    r.name.trim(),
    r.amount,
    r.currency,
    r.rate,
    r.rateCurrency,
    r.frequency,
    r.startDate,
    r.endDate,
    r.accountId,
    r.category,
    r.active ? 1 : 0,
    r.remindDaysBefore,
    now(),
  );
  return res.lastInsertRowId;
}

export async function updateRecurring(db: SQLiteDatabase, id: number, r: RecurringDraft): Promise<void> {
  await db.runAsync(
    `UPDATE recurrings SET name = ?, amount = ?, currency = ?, rate = ?, rate_currency = ?, frequency = ?,
     start_date = ?, end_date = ?, account_id = ?, category = ?, active = ?, remind_days_before = ? WHERE id = ?`,
    r.name.trim(),
    r.amount,
    r.currency,
    r.rate,
    r.rateCurrency,
    r.frequency,
    r.startDate,
    r.endDate,
    r.accountId,
    r.category,
    r.active ? 1 : 0,
    r.remindDaysBefore,
    id,
  );
}

/** Past payments stay in the history (recurring_id is set to NULL). */
export async function deleteRecurring(db: SQLiteDatabase, id: number): Promise<void> {
  await db.runAsync('DELETE FROM recurrings WHERE id = ?', id);
}

export class AlreadyRecordedError extends Error {}

export interface PaymentInput {
  accountId: number;
  date: ISODate;
  amount: number;
  note: string;
}

/**
 * Pays one occurrence: creates the expense and the record atomically. The UNIQUE
 * (recurring_id, due_date) key guarantees the same occurrence cannot be paid twice.
 */
export async function payOccurrence(db: SQLiteDatabase, r: Recurring, dueDate: ISODate, p: PaymentInput): Promise<void> {
  await db.withTransactionAsync(async () => {
    const existing = await db.getFirstAsync<{ id: number }>(
      'SELECT id FROM occurrence_records WHERE recurring_id = ? AND due_date = ?',
      r.id,
      dueDate,
    );
    if (existing) throw new AlreadyRecordedError('occurrence already recorded');
    const txId = await insertTransaction(db, {
      type: 'expense',
      amount: p.amount,
      fee: 0,
      toAmount: null,
      accountId: p.accountId,
      toAccountId: null,
      category: r.category,
      note: p.note,
      date: p.date,
      recurringId: r.id,
    });
    await db.runAsync(
      "INSERT INTO occurrence_records (recurring_id, due_date, status, transaction_id) VALUES (?, ?, 'paid', ?)",
      r.id,
      dueDate,
      txId,
    );
  });
}

export async function skipOccurrence(db: SQLiteDatabase, recurringId: number, dueDate: ISODate): Promise<void> {
  await db.runAsync(
    "INSERT OR IGNORE INTO occurrence_records (recurring_id, due_date, status) VALUES (?, ?, 'skipped')",
    recurringId,
    dueDate,
  );
}

/** Undoes a payment (deletes its transaction) or a skip. */
export async function resetOccurrence(db: SQLiteDatabase, record: OccurrenceRecord): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (record.transactionId != null) await deleteTransaction(db, record.transactionId);
    await db.runAsync('DELETE FROM occurrence_records WHERE id = ?', record.id);
  });
}

// Settings

export async function setSetting(db: SQLiteDatabase, key: string, value: string): Promise<void> {
  await db.runAsync('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, value);
}

// Exchange rates

/** Last downloaded rates, or the rates bundled with the app when none were downloaded yet. */
export async function loadRates(db: SQLiteDatabase): Promise<RateTable> {
  const meta = await db.getFirstAsync<{
    base: string;
    source: string;
    rates_date: string;
    fetched_at: string;
  }>('SELECT base, source, rates_date, fetched_at FROM exchange_meta WHERE id = 1');
  if (!meta || !isCurrency(meta.base)) return BUNDLED_RATES;
  const rows = await db.getAllAsync<{ currency: string; rate: number }>('SELECT currency, rate FROM exchange_rates');
  const rates: RateTable['rates'] = {};
  for (const r of rows) if (isCurrency(r.currency)) rates[r.currency] = r.rate;
  return {
    base: meta.base,
    rates,
    date: meta.rates_date,
    source: meta.source === 'currency-api' ? 'currency-api' : 'er-api',
    fetchedAt: meta.fetched_at,
  };
}

export async function saveRates(db: SQLiteDatabase, table: RateTable): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM exchange_rates');
    for (const [currency, rate] of Object.entries(table.rates)) {
      await db.runAsync('INSERT INTO exchange_rates (currency, rate) VALUES (?, ?)', currency, rate);
    }
    await db.runAsync(
      `INSERT INTO exchange_meta (id, base, source, rates_date, fetched_at) VALUES (1, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET base = excluded.base, source = excluded.source,
       rates_date = excluded.rates_date, fetched_at = excluded.fetched_at`,
      table.base,
      table.source,
      table.date,
      table.fetchedAt ?? now(),
    );
  });
}

/** Last downloaded counter rates of a bank, null when never downloaded. */
export async function loadBankRates(db: SQLiteDatabase, bank: BankRates['bank']): Promise<BankRates | null> {
  const meta = await db.getFirstAsync<{ rates_date: string; fetched_at: string }>(
    'SELECT rates_date, fetched_at FROM bank_rates_meta WHERE bank = ?',
    bank,
  );
  if (!meta) return null;
  const rows = await db.getAllAsync<{ currency: string; buy: number; sell: number }>(
    'SELECT currency, buy, sell FROM bank_rates WHERE bank = ? ORDER BY currency',
    bank,
  );
  const rates = rows.flatMap((r) => (isCurrency(r.currency) ? [{ currency: r.currency, buy: r.buy, sell: r.sell }] : []));
  return rates.length ? { bank, date: meta.rates_date, fetchedAt: meta.fetched_at, rows: rates } : null;
}

export async function saveBankRates(db: SQLiteDatabase, rates: BankRates): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.runAsync('DELETE FROM bank_rates WHERE bank = ?', rates.bank);
    for (const r of rates.rows) {
      await db.runAsync('INSERT INTO bank_rates (bank, currency, buy, sell) VALUES (?, ?, ?, ?)', rates.bank, r.currency, r.buy, r.sell);
    }
    await db.runAsync(
      `INSERT INTO bank_rates_meta (bank, rates_date, fetched_at) VALUES (?, ?, ?)
       ON CONFLICT(bank) DO UPDATE SET rates_date = excluded.rates_date, fetched_at = excluded.fetched_at`,
      rates.bank,
      rates.date,
      rates.fetchedAt,
    );
  });
}

// Backup

/** Settings that must not travel in a backup file (the PIN stays on the device). */
const LOCAL_ONLY_SETTINGS = ['pinHash', 'pinSalt', 'biometrics'];

export async function exportBackup(db: SQLiteDatabase): Promise<Backup> {
  const s = await loadSnapshot(db);
  const settings = Object.fromEntries(Object.entries(s.settings).filter(([k]) => !LOCAL_ONLY_SETTINGS.includes(k)));
  return {
    app: 'arivo',
    version: BACKUP_VERSION,
    exportedAt: now(),
    ...s,
    settings,
  };
}

/** Replaces all data with the backup's content, atomically. */
export async function restoreBackup(db: SQLiteDatabase, b: Backup): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync('DELETE FROM occurrence_records; DELETE FROM transactions; DELETE FROM recurrings; DELETE FROM accounts;');
    for (const a of b.accounts) {
      await db.runAsync(
        'INSERT INTO accounts (id, name, type, color, currency, initial_balance, archived, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        a.id,
        a.name,
        a.type,
        a.color,
        a.currency,
        a.initialBalance,
        a.archived ? 1 : 0,
        a.createdAt,
      );
    }
    for (const r of b.recurrings) {
      await db.runAsync(
        `INSERT INTO recurrings (id, name, amount, currency, rate, rate_currency, frequency, start_date, end_date,
         account_id, category, active, remind_days_before, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        r.id,
        r.name,
        r.amount,
        r.currency,
        r.rate,
        r.rateCurrency,
        r.frequency,
        r.startDate,
        r.endDate,
        r.accountId,
        r.category,
        r.active ? 1 : 0,
        r.remindDaysBefore,
        r.createdAt,
      );
    }
    for (const t of b.transactions) {
      await db.runAsync(
        `INSERT INTO transactions (id, type, amount, fee, to_amount, account_id, to_account_id, category, note, date,
         created_at, recurring_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        t.id,
        t.type,
        t.amount,
        t.fee,
        t.toAmount,
        t.accountId,
        t.toAccountId,
        t.category,
        t.note,
        t.date,
        t.createdAt,
        t.recurringId,
      );
    }
    for (const rec of b.records) {
      await db.runAsync(
        'INSERT INTO occurrence_records (id, recurring_id, due_date, status, transaction_id) VALUES (?, ?, ?, ?, ?)',
        rec.id,
        rec.recurringId,
        rec.dueDate,
        rec.status,
        rec.transactionId,
      );
    }
    for (const [key, value] of Object.entries(b.settings)) {
      if (!LOCAL_ONLY_SETTINGS.includes(key)) await setSetting(db, key, String(value));
    }
  });
}
