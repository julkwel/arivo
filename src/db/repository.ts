import type { SQLiteDatabase } from 'expo-sqlite';
import type { BankRates } from '../domain/bank';
import { toISODate } from '../domain/dates';
import type { DayBankRates, DayRates, RateHistory } from '../domain/foreign';
import type { DueTransfer } from '../domain/recurring';
import { BACKUP_VERSION, type Backup } from '../domain/exchange';
import { BUNDLED_RATES, type RateTable } from '../domain/fx';
import { isCurrency, type Currency } from '../domain/money';
import { loanInterest, type Loan, type LoanDraft, type LoanRepayment, type RepaymentDraft } from '../domain/loans';
import type { ContributionDraft, Goal, GoalContribution, GoalDraft } from '../domain/goals';
import type { Credit, CreditDraft } from '../domain/credit';
import type { Project, ProjectDraft } from '../domain/projects';
import type { Account, ISODate, Invoice, OccurrenceRecord, Recurring, Transaction } from '../domain/types';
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
  original_currency: string | null;
  original_amount: number | null;
  rate: number | null;
  rate_date: string | null;
  invoice_id: number | null;
  project_id: number | null;
}

interface ProjectRow {
  id: number;
  name: string;
  start_date: string;
  end_date: string | null;
  budget: number | null;
  currency: string;
  note: string;
  archived: number;
  created_at: string;
}

interface RecurringRow {
  id: number;
  kind: Recurring['kind'];
  name: string;
  amount: number;
  currency: string;
  rate: number | null;
  rate_currency: string | null;
  frequency: Recurring['frequency'];
  start_date: string;
  end_date: string | null;
  account_id: number | null;
  to_account_id: number | null;
  category: string;
  active: number;
  remind_days_before: number;
  created_at: string;
}

interface LoanRow {
  id: number;
  borrower: string;
  principal: number;
  interest_rate: number;
  currency: string;
  start_date: string;
  due_date: string | null;
  note: string;
  created_at: string;
}

interface RepaymentRow {
  id: number;
  loan_id: number;
  amount: number;
  date: string;
  note: string;
  created_at: string;
}

interface GoalRow {
  id: number;
  name: string;
  target_amount: number;
  currency: string;
  start_date: string;
  target_date: string;
  account_id: number | null;
  note: string;
  archived: number;
  created_at: string;
}

interface ContributionRow {
  id: number;
  goal_id: number;
  amount: number;
  date: string;
  note: string;
  created_at: string;
}

interface CreditRow {
  id: number;
  bank: string;
  principal: number;
  currency: string;
  disbursement_date: string;
  first_payment_date: string;
  last_payment_date: string;
  monthly_payment: number;
  annual_rate: number | null;
  deferral_capitalized: number;
  bank_remaining: number | null;
  bank_remaining_date: string | null;
  prepayment_penalty: number | null;
  recurring_id: number | null;
  note: string;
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
  originalCurrency: r.original_currency == null ? null : currencyOf(r.original_currency),
  originalAmount: r.original_amount,
  rate: r.rate,
  rateDate: r.rate_date,
  invoiceId: r.invoice_id,
  projectId: r.project_id,
});

const toProject = (r: ProjectRow): Project => ({
  id: r.id,
  name: r.name,
  startDate: r.start_date,
  endDate: r.end_date,
  budget: r.budget,
  currency: currencyOf(r.currency),
  note: r.note,
  archived: !!r.archived,
  createdAt: r.created_at,
});

const toRecurring = (r: RecurringRow): Recurring => ({
  id: r.id,
  kind: r.kind,
  name: r.name,
  amount: r.amount,
  currency: currencyOf(r.currency),
  rate: r.rate,
  rateCurrency: r.rate_currency == null ? null : currencyOf(r.rate_currency),
  frequency: r.frequency,
  startDate: r.start_date,
  endDate: r.end_date,
  accountId: r.account_id,
  toAccountId: r.to_account_id,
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

const toLoan = (r: LoanRow): Loan => ({
  id: r.id,
  borrower: r.borrower,
  principal: r.principal,
  interestRate: r.interest_rate,
  currency: currencyOf(r.currency),
  startDate: r.start_date,
  dueDate: r.due_date,
  note: r.note,
  createdAt: r.created_at,
});

const toRepayment = (r: RepaymentRow): LoanRepayment => ({
  id: r.id,
  loanId: r.loan_id,
  amount: r.amount,
  date: r.date,
  note: r.note,
  createdAt: r.created_at,
});

const toGoal = (r: GoalRow): Goal => ({
  id: r.id,
  name: r.name,
  targetAmount: r.target_amount,
  currency: currencyOf(r.currency),
  startDate: r.start_date,
  targetDate: r.target_date,
  accountId: r.account_id,
  note: r.note,
  archived: !!r.archived,
  createdAt: r.created_at,
});

const toContribution = (r: ContributionRow): GoalContribution => ({
  id: r.id,
  goalId: r.goal_id,
  amount: r.amount,
  date: r.date,
  note: r.note,
  createdAt: r.created_at,
});

const toCredit = (r: CreditRow): Credit => ({
  id: r.id,
  bank: r.bank,
  principal: r.principal,
  currency: currencyOf(r.currency),
  disbursementDate: r.disbursement_date,
  firstPaymentDate: r.first_payment_date,
  lastPaymentDate: r.last_payment_date,
  monthlyPayment: r.monthly_payment,
  annualRate: r.annual_rate,
  deferralCapitalized: !!r.deferral_capitalized,
  bankRemaining: r.bank_remaining,
  bankRemainingDate: r.bank_remaining_date,
  prepaymentPenalty: r.prepayment_penalty,
  recurringId: r.recurring_id,
  note: r.note,
  createdAt: r.created_at,
});

export interface Snapshot {
  accounts: Account[];
  transactions: Transaction[];
  recurrings: Recurring[];
  records: OccurrenceRecord[];
  loans: Loan[];
  loanRepayments: LoanRepayment[];
  goals: Goal[];
  goalContributions: GoalContribution[];
  credits: Credit[];
  projects: Project[];
  settings: Record<string, string>;
}

export async function loadSnapshot(db: SQLiteDatabase): Promise<Snapshot> {
  const [accounts, transactions, recurrings, records, loans, loanRepayments, goals, goalContributions, credits, projects, settings] = await Promise.all([
    db.getAllAsync<AccountRow>('SELECT * FROM accounts ORDER BY archived, id'),
    db.getAllAsync<TransactionRow>('SELECT * FROM transactions ORDER BY date DESC, id DESC'),
    db.getAllAsync<RecurringRow>('SELECT * FROM recurrings ORDER BY name COLLATE NOCASE'),
    db.getAllAsync<RecordRow>('SELECT * FROM occurrence_records'),
    db.getAllAsync<LoanRow>('SELECT * FROM loans ORDER BY borrower COLLATE NOCASE, id'),
    db.getAllAsync<RepaymentRow>('SELECT * FROM loan_repayments ORDER BY date DESC, id DESC'),
    db.getAllAsync<GoalRow>('SELECT * FROM goals ORDER BY archived, target_date, id'),
    db.getAllAsync<ContributionRow>('SELECT * FROM goal_contributions ORDER BY date DESC, id DESC'),
    db.getAllAsync<CreditRow>('SELECT * FROM credits ORDER BY last_payment_date, id'),
    db.getAllAsync<ProjectRow>('SELECT * FROM projects ORDER BY archived, start_date DESC, id DESC'),
    db.getAllAsync<{ key: string; value: string }>('SELECT * FROM settings'),
  ]);
  return {
    accounts: accounts.map(toAccount),
    transactions: transactions.map(toTransaction),
    recurrings: recurrings.map(toRecurring),
    records: records.map(toRecord),
    loans: loans.map(toLoan),
    loanRepayments: loanRepayments.map(toRepayment),
    goals: goals.map(toGoal),
    goalContributions: goalContributions.map(toContribution),
    credits: credits.map(toCredit),
    projects: projects.map(toProject),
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
    `INSERT INTO transactions (type, amount, fee, to_amount, account_id, to_account_id, category, note, date, created_at, recurring_id,
     original_currency, original_amount, rate, rate_date, invoice_id, project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
    t.originalCurrency,
    t.originalAmount,
    t.rate,
    t.rateDate,
    t.invoiceId ?? null,
    t.type === 'expense' ? (t.projectId ?? null) : null,
  );
  return r.lastInsertRowId;
}

/**
 * Saves the expenses read from a scanned invoice, all or none, with the invoice's photo
 * when the user keeps it.
 */
export async function insertScannedExpenses(db: SQLiteDatabase, drafts: TransactionDraft[], image: string | null): Promise<void> {
  await db.withTransactionAsync(async () => {
    const invoiceId = image ? (await db.runAsync('INSERT INTO invoices (image, created_at) VALUES (?, ?)', image, now())).lastInsertRowId : null;
    for (const d of drafts) await insertTransaction(db, { ...d, invoiceId });
  });
}

export async function getInvoiceImage(db: SQLiteDatabase, id: number): Promise<string | null> {
  return (await db.getFirstAsync<{ image: string }>('SELECT image FROM invoices WHERE id = ?', id))?.image ?? null;
}

/** An invoice photo goes with the last expense that used it. */
async function pruneInvoices(db: SQLiteDatabase): Promise<void> {
  await db.runAsync('DELETE FROM invoices WHERE id NOT IN (SELECT invoice_id FROM transactions WHERE invoice_id IS NOT NULL)');
}

export async function updateTransaction(db: SQLiteDatabase, id: number, t: TransactionDraft): Promise<void> {
  await db.runAsync(
    `UPDATE transactions SET type = ?, amount = ?, fee = ?, to_amount = ?, account_id = ?, to_account_id = ?,
     category = ?, note = ?, date = ?, original_currency = ?, original_amount = ?, rate = ?, rate_date = ?, project_id = ? WHERE id = ?`,
    t.type,
    t.amount,
    t.fee,
    t.toAmount,
    t.accountId,
    t.toAccountId,
    t.category,
    t.note,
    t.date,
    t.originalCurrency,
    t.originalAmount,
    t.rate,
    t.rateDate,
    t.type === 'expense' ? (t.projectId ?? null) : null,
    id,
  );
}

/**
 * Deleting a recurring payment also deletes its record (ON DELETE CASCADE): the occurrence
 * is due again. A recurring transfer would then be made again automatically, so its
 * occurrence is marked skipped instead.
 */
export async function deleteTransaction(db: SQLiteDatabase, id: number): Promise<void> {
  await db.withTransactionAsync(() => removeTransaction(db, id));
}

async function removeTransaction(db: SQLiteDatabase, id: number): Promise<void> {
  await db.runAsync(
    `UPDATE occurrence_records SET status = 'skipped', transaction_id = NULL
     WHERE transaction_id = ? AND recurring_id IN (SELECT id FROM recurrings WHERE kind = 'transfer')`,
    id,
  );
  await db.runAsync('DELETE FROM transactions WHERE id = ?', id);
  await pruneInvoices(db);
}

// Recurrings

export type RecurringDraft = Omit<Recurring, 'id' | 'createdAt'>;

export async function insertRecurring(db: SQLiteDatabase, r: RecurringDraft): Promise<number> {
  const res = await db.runAsync(
    `INSERT INTO recurrings (kind, name, amount, currency, rate, rate_currency, frequency, start_date, end_date, account_id,
     to_account_id, category, active, remind_days_before, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    r.kind,
    r.name.trim(),
    r.amount,
    r.currency,
    r.rate,
    r.rateCurrency,
    r.frequency,
    r.startDate,
    r.endDate,
    r.accountId,
    r.toAccountId,
    r.category,
    r.active ? 1 : 0,
    r.remindDaysBefore,
    now(),
  );
  return res.lastInsertRowId;
}

export class KindLockedError extends Error {}

/**
 * The kind of a recurring with paid or skipped occurrences cannot change: its history
 * (expenses paid, incomes received, transfers made) would silently mean something else.
 */
export async function updateRecurring(db: SQLiteDatabase, id: number, r: RecurringDraft): Promise<void> {
  await db.withTransactionAsync(async () => {
    const current = await db.getFirstAsync<{ kind: string }>('SELECT kind FROM recurrings WHERE id = ?', id);
    if (current && current.kind !== r.kind && (await recurringHasRecords(db, id))) {
      throw new KindLockedError('recurring has records');
    }
    await writeRecurring(db, id, r);
  });
}

export async function recurringHasRecords(db: SQLiteDatabase, id: number): Promise<boolean> {
  const used = await db.getFirstAsync<{ n: number }>('SELECT COUNT(*) AS n FROM occurrence_records WHERE recurring_id = ?', id);
  return !!used && used.n > 0;
}

async function writeRecurring(db: SQLiteDatabase, id: number, r: RecurringDraft): Promise<void> {
  await db.runAsync(
    `UPDATE recurrings SET kind = ?, name = ?, amount = ?, currency = ?, rate = ?, rate_currency = ?, frequency = ?,
     start_date = ?, end_date = ?, account_id = ?, to_account_id = ?, category = ?, active = ?, remind_days_before = ? WHERE id = ?`,
    r.kind,
    r.name.trim(),
    r.amount,
    r.currency,
    r.rate,
    r.rateCurrency,
    r.frequency,
    r.startDate,
    r.endDate,
    r.accountId,
    r.toAccountId,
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
  /** Destination account when the recurring is a transfer. */
  toAccountId?: number;
  date: ISODate;
  amount: number;
  note: string;
}

/**
 * Pays one occurrence: creates the expense (or the transfer, debiting and crediting both
 * accounts in one operation) and the record atomically. The UNIQUE (recurring_id, due_date)
 * key guarantees the same occurrence cannot be paid twice.
 */
export async function payOccurrence(db: SQLiteDatabase, r: Recurring, dueDate: ISODate, p: PaymentInput): Promise<void> {
  await db.withTransactionAsync(async () => {
    const existing = await db.getFirstAsync<{ id: number }>(
      'SELECT id FROM occurrence_records WHERE recurring_id = ? AND due_date = ?',
      r.id,
      dueDate,
    );
    if (existing) throw new AlreadyRecordedError('occurrence already recorded');
    const transfer = r.kind === 'transfer';
    if (transfer && (p.toAccountId == null || p.toAccountId === p.accountId)) throw new Error('transfer needs two accounts');
    const txId = await insertTransaction(db, {
      type: r.kind,
      amount: p.amount,
      fee: 0,
      toAmount: null,
      accountId: p.accountId,
      toAccountId: transfer ? p.toAccountId! : null,
      category: transfer ? null : r.category,
      note: p.note,
      date: p.date,
      recurringId: r.id,
      originalCurrency: null,
      originalAmount: null,
      rate: null,
      rateDate: null,
    });
    await db.runAsync(
      "INSERT INTO occurrence_records (recurring_id, due_date, status, transaction_id) VALUES (?, ?, 'paid', ?)",
      r.id,
      dueDate,
      txId,
    );
  });
}

/** Makes the recurring transfers that are due (see dueTransfers), each one atomically. Returns how many were made. */
export async function makeDueTransfers(db: SQLiteDatabase, due: DueTransfer[]): Promise<number> {
  let made = 0;
  for (const d of due) {
    try {
      await payOccurrence(db, d.recurring, d.dueDate, {
        accountId: d.accountId,
        toAccountId: d.toAccountId,
        date: d.dueDate,
        amount: d.amount,
        note: d.recurring.name,
      });
      made++;
    } catch (e) {
      if (!(e instanceof AlreadyRecordedError)) throw e;
    }
  }
  return made;
}

export async function skipOccurrence(db: SQLiteDatabase, recurringId: number, dueDate: ISODate): Promise<void> {
  await db.runAsync(
    "INSERT OR IGNORE INTO occurrence_records (recurring_id, due_date, status) VALUES (?, ?, 'skipped')",
    recurringId,
    dueDate,
  );
}

/**
 * Undoes a payment (deletes its transaction) or a skip. Undoing a recurring transfer
 * leaves its occurrence skipped, otherwise it would be made again at once.
 */
export async function resetOccurrence(db: SQLiteDatabase, record: OccurrenceRecord): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (record.transactionId == null) {
      await db.runAsync('DELETE FROM occurrence_records WHERE id = ?', record.id);
      return;
    }
    await removeTransaction(db, record.transactionId);
    // A transfer's record is now skipped and stays; an expense's goes with its payment.
    await db.runAsync("DELETE FROM occurrence_records WHERE id = ? AND status = 'paid'", record.id);
  });
}

// Loans

export async function insertLoan(db: SQLiteDatabase, l: LoanDraft): Promise<number> {
  const r = await db.runAsync(
    `INSERT INTO loans (borrower, principal, interest_rate, currency, start_date, due_date, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    l.borrower.trim(),
    l.principal,
    l.interestRate,
    l.currency,
    l.startDate,
    l.dueDate,
    l.note.trim(),
    now(),
  );
  return r.lastInsertRowId;
}

/** Thrown when a write would make the repaid amount exceed the total due. */
export class LoanOverpaidError extends Error {}

async function loanTotals(db: SQLiteDatabase, loanId: number): Promise<{ loan: Loan; repaid: number } | null> {
  const row = await db.getFirstAsync<LoanRow>('SELECT * FROM loans WHERE id = ?', loanId);
  if (!row) return null;
  const sum = await db.getFirstAsync<{ s: number | null }>('SELECT SUM(amount) AS s FROM loan_repayments WHERE loan_id = ?', loanId);
  return { loan: toLoan(row), repaid: sum?.s ?? 0 };
}

export async function updateLoan(db: SQLiteDatabase, id: number, l: LoanDraft): Promise<void> {
  await db.withTransactionAsync(async () => {
    const current = await loanTotals(db, id);
    if (current && l.principal + loanInterest(l.principal, l.interestRate) < current.repaid) {
      throw new LoanOverpaidError('total due below repaid');
    }
    await db.runAsync(
      `UPDATE loans SET borrower = ?, principal = ?, interest_rate = ?, currency = ?, start_date = ?, due_date = ?, note = ?
       WHERE id = ?`,
      l.borrower.trim(),
      l.principal,
      l.interestRate,
      l.currency,
      l.startDate,
      l.dueDate,
      l.note.trim(),
      id,
    );
  });
}

/** Its repayments go with it (ON DELETE CASCADE). */
export async function deleteLoan(db: SQLiteDatabase, id: number): Promise<void> {
  await db.runAsync('DELETE FROM loans WHERE id = ?', id);
}

/** Checked again inside the transaction, so a double tap cannot repay more than owed. */
export async function insertRepayment(db: SQLiteDatabase, r: RepaymentDraft): Promise<number> {
  let id = 0;
  await db.withTransactionAsync(async () => {
    const current = await loanTotals(db, r.loanId);
    if (!current) throw new Error('unknown loan');
    const due = current.loan.principal + loanInterest(current.loan.principal, current.loan.interestRate);
    if (current.repaid + r.amount > due) throw new LoanOverpaidError('repayment above remaining');
    const res = await db.runAsync(
      'INSERT INTO loan_repayments (loan_id, amount, date, note, created_at) VALUES (?, ?, ?, ?, ?)',
      r.loanId,
      r.amount,
      r.date,
      r.note.trim(),
      now(),
    );
    id = res.lastInsertRowId;
  });
  return id;
}

export async function deleteRepayment(db: SQLiteDatabase, id: number): Promise<void> {
  await db.runAsync('DELETE FROM loan_repayments WHERE id = ?', id);
}

// Credits

const CREDIT_COLUMNS = `bank, principal, currency, disbursement_date, first_payment_date, last_payment_date, monthly_payment,
  annual_rate, deferral_capitalized, bank_remaining, bank_remaining_date, prepayment_penalty, note`;

const creditValues = (c: CreditDraft) => [
  c.bank.trim(),
  c.principal,
  c.currency,
  c.disbursementDate,
  c.firstPaymentDate,
  c.lastPaymentDate,
  c.monthlyPayment,
  c.annualRate,
  c.deferralCapitalized ? 1 : 0,
  c.bankRemaining,
  c.bankRemaining == null ? null : c.bankRemainingDate,
  c.prepaymentPenalty,
  c.note.trim(),
];

export async function insertCredit(db: SQLiteDatabase, c: CreditDraft): Promise<number> {
  const r = await db.runAsync(
    `INSERT INTO credits (${CREDIT_COLUMNS}, recurring_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ...creditValues(c),
    c.recurringId,
    now(),
  );
  return r.lastInsertRowId;
}

/** The link to a recurring is not changed here. */
export async function updateCredit(db: SQLiteDatabase, id: number, c: CreditDraft): Promise<void> {
  await db.runAsync(
    `UPDATE credits SET bank = ?, principal = ?, currency = ?, disbursement_date = ?, first_payment_date = ?, last_payment_date = ?,
     monthly_payment = ?, annual_rate = ?, deferral_capitalized = ?, bank_remaining = ?, bank_remaining_date = ?,
     prepayment_penalty = ?, note = ? WHERE id = ?`,
    ...creditValues(c),
    id,
  );
}

/** Creates the credit's recurring payment and links it, atomically. Returns the recurring's id. */
export async function createCreditRecurring(db: SQLiteDatabase, creditId: number, r: RecurringDraft): Promise<number> {
  let id = 0;
  await db.withTransactionAsync(async () => {
    id = await insertRecurring(db, r);
    await db.runAsync('UPDATE credits SET recurring_id = ? WHERE id = ?', id, creditId);
  });
  return id;
}

/** Its recurring payment, if any, stays: it may already have payments. */
export async function deleteCredit(db: SQLiteDatabase, id: number): Promise<void> {
  await db.runAsync('DELETE FROM credits WHERE id = ?', id);
}

// Goals

export async function insertGoal(db: SQLiteDatabase, g: GoalDraft): Promise<number> {
  const r = await db.runAsync(
    `INSERT INTO goals (name, target_amount, currency, start_date, target_date, account_id, note, archived, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    g.name.trim(),
    g.targetAmount,
    g.currency,
    g.startDate,
    g.targetDate,
    g.accountId,
    g.note.trim(),
    g.archived ? 1 : 0,
    now(),
  );
  return r.lastInsertRowId;
}

export async function updateGoal(db: SQLiteDatabase, id: number, g: GoalDraft): Promise<void> {
  await db.runAsync(
    `UPDATE goals SET name = ?, target_amount = ?, currency = ?, start_date = ?, target_date = ?, account_id = ?, note = ?,
     archived = ? WHERE id = ?`,
    g.name.trim(),
    g.targetAmount,
    g.currency,
    g.startDate,
    g.targetDate,
    g.accountId,
    g.note.trim(),
    g.archived ? 1 : 0,
    id,
  );
}

/** Bought (or given up): the goal leaves the active ones, its contributions stay. */
export async function setGoalArchived(db: SQLiteDatabase, id: number, archived: boolean): Promise<void> {
  await db.runAsync('UPDATE goals SET archived = ? WHERE id = ?', archived ? 1 : 0, id);
}

/** Its contributions go with it (ON DELETE CASCADE). */
export async function deleteGoal(db: SQLiteDatabase, id: number): Promise<void> {
  await db.runAsync('DELETE FROM goals WHERE id = ?', id);
}

/** Thrown when a write would take back more than the goal holds. */
export class GoalOverdrawnError extends Error {}

async function goalSaved(db: SQLiteDatabase, goalId: number, exceptId = 0): Promise<number> {
  const sum = await db.getFirstAsync<{ s: number | null }>(
    'SELECT SUM(amount) AS s FROM goal_contributions WHERE goal_id = ? AND id <> ?',
    goalId,
    exceptId,
  );
  return sum?.s ?? 0;
}

/** Checked again inside the transaction, so a double tap cannot take back more than saved. */
export async function insertContribution(db: SQLiteDatabase, c: ContributionDraft): Promise<number> {
  let id = 0;
  await db.withTransactionAsync(async () => {
    if (!(await db.getFirstAsync('SELECT id FROM goals WHERE id = ?', c.goalId))) throw new Error('unknown goal');
    if ((await goalSaved(db, c.goalId)) + c.amount < 0) throw new GoalOverdrawnError('withdrawal above saved');
    const res = await db.runAsync(
      'INSERT INTO goal_contributions (goal_id, amount, date, note, created_at) VALUES (?, ?, ?, ?, ?)',
      c.goalId,
      c.amount,
      c.date,
      c.note.trim(),
      now(),
    );
    id = res.lastInsertRowId;
  });
  return id;
}

/** Deleting a contribution cannot leave the goal below zero (a later withdrawal relied on it). */
export async function deleteContribution(db: SQLiteDatabase, id: number): Promise<void> {
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<{ goal_id: number }>('SELECT goal_id FROM goal_contributions WHERE id = ?', id);
    if (!row) return;
    if ((await goalSaved(db, row.goal_id, id)) < 0) throw new GoalOverdrawnError('saved below zero');
    await db.runAsync('DELETE FROM goal_contributions WHERE id = ?', id);
  });
}

// Projects

export async function insertProject(db: SQLiteDatabase, p: ProjectDraft): Promise<number> {
  const r = await db.runAsync(
    'INSERT INTO projects (name, start_date, end_date, budget, currency, note, archived, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    p.name.trim(),
    p.startDate,
    p.endDate,
    p.budget,
    p.currency,
    p.note.trim(),
    p.archived ? 1 : 0,
    now(),
  );
  return r.lastInsertRowId;
}

/** The currency stays the one of the creation: the expenses' totals are computed in it. */
export async function updateProject(db: SQLiteDatabase, id: number, p: ProjectDraft): Promise<void> {
  await db.runAsync(
    'UPDATE projects SET name = ?, start_date = ?, end_date = ?, budget = ?, note = ?, archived = ? WHERE id = ?',
    p.name.trim(),
    p.startDate,
    p.endDate,
    p.budget,
    p.note.trim(),
    p.archived ? 1 : 0,
    id,
  );
}

/** Done (or reopened): out of the active projects; its expenses stay. */
export async function setProjectArchived(db: SQLiteDatabase, id: number, archived: boolean): Promise<void> {
  await db.runAsync('UPDATE projects SET archived = ? WHERE id = ?', archived ? 1 : 0, id);
}

/**
 * Deletes a project. Its expenses stay, unlinked (ON DELETE SET NULL, balances unchanged),
 * unless `withExpenses`: then they are deleted too and their accounts get the money back.
 */
export async function deleteProject(db: SQLiteDatabase, id: number, { withExpenses }: { withExpenses: boolean }): Promise<void> {
  await db.withTransactionAsync(async () => {
    if (withExpenses) {
      const rows = await db.getAllAsync<{ id: number }>('SELECT id FROM transactions WHERE project_id = ?', id);
      for (const r of rows) await removeTransaction(db, r.id);
    }
    await db.runAsync('DELETE FROM projects WHERE id = ?', id);
  });
}

/** Saves several expenses at once ("do again" a group), all or none. */
export async function insertProjectExpenses(db: SQLiteDatabase, drafts: TransactionDraft[]): Promise<void> {
  await db.withTransactionAsync(async () => {
    for (const d of drafts) await insertTransaction(db, d);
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
    await writeRateDay(db, table);
  });
}

/** Local day of a download timestamp, never before the publication day. */
function fetchedOn(publication: string, fetchedAt: string | null): string {
  const day = toISODate(fetchedAt ? new Date(fetchedAt) : new Date());
  return day > publication ? day : publication;
}

/** Adds a day to the market history; seeing a publication again extends its period. */
async function writeRateDay(db: SQLiteDatabase, table: RateTable): Promise<void> {
  await db.runAsync(
    `INSERT INTO rate_days (date, base, fetched_on) VALUES (?, ?, ?)
     ON CONFLICT(date) DO UPDATE SET base = excluded.base, fetched_on = max(fetched_on, excluded.fetched_on)`,
    table.date,
    table.base,
    fetchedOn(table.date, table.fetchedAt),
  );
  await db.runAsync('DELETE FROM rate_history WHERE date = ?', table.date);
  for (const [currency, rate] of Object.entries(table.rates)) {
    await db.runAsync('INSERT INTO rate_history (date, currency, rate) VALUES (?, ?, ?)', table.date, currency, rate);
  }
}

/** Market rates of a past day, downloaded for an operation of that day: history only, not the current rates. */
export async function saveRateDay(db: SQLiteDatabase, table: RateTable): Promise<void> {
  await db.withTransactionAsync(() => writeRateDay(db, table));
}

/** Every market and MCB rate seen, oldest first. */
export async function loadRateHistory(db: SQLiteDatabase): Promise<RateHistory> {
  const [days, rates, bankDays, bankRates] = await Promise.all([
    db.getAllAsync<{ date: string; base: string; fetched_on: string }>('SELECT * FROM rate_days ORDER BY date'),
    db.getAllAsync<{ date: string; currency: string; rate: number }>('SELECT * FROM rate_history'),
    db.getAllAsync<{ bank: string; date: string; fetched_on: string }>("SELECT * FROM bank_rate_days WHERE bank = 'mcb' ORDER BY date"),
    db.getAllAsync<{ date: string; currency: string; buy: number; sell: number }>(
      "SELECT date, currency, buy, sell FROM bank_rate_history WHERE bank = 'mcb' ORDER BY currency",
    ),
  ]);
  const market = new Map<string, DayRates>();
  for (const d of days) {
    if (isCurrency(d.base)) market.set(d.date, { date: d.date, fetchedOn: d.fetched_on, base: d.base, rates: {} });
  }
  for (const r of rates) {
    const day = market.get(r.date);
    if (day && isCurrency(r.currency)) day.rates[r.currency] = r.rate;
  }
  const mcb = new Map<string, DayBankRates>(
    bankDays.map((d) => [d.date, { bank: 'mcb', date: d.date, fetchedOn: d.fetched_on, rows: [] }]),
  );
  for (const r of bankRates) {
    if (isCurrency(r.currency)) mcb.get(r.date)?.rows.push({ currency: r.currency, buy: r.buy, sell: r.sell });
  }
  return { market: [...market.values()], mcb: [...mcb.values()] };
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
    await db.runAsync(
      `INSERT INTO bank_rate_days (bank, date, fetched_on) VALUES (?, ?, ?)
       ON CONFLICT(bank, date) DO UPDATE SET fetched_on = max(fetched_on, excluded.fetched_on)`,
      rates.bank,
      rates.date,
      fetchedOn(rates.date, rates.fetchedAt),
    );
    await db.runAsync('DELETE FROM bank_rate_history WHERE bank = ? AND date = ?', rates.bank, rates.date);
    for (const r of rates.rows) {
      await db.runAsync(
        'INSERT INTO bank_rate_history (bank, date, currency, buy, sell) VALUES (?, ?, ?, ?, ?)',
        rates.bank,
        rates.date,
        r.currency,
        r.buy,
        r.sell,
      );
    }
  });
}

// Backup

/** Settings that must not travel in a backup file (the PIN stays on the device). */
const LOCAL_ONLY_SETTINGS = ['pinHash', 'pinSalt', 'biometrics'];

/** Backup arrays and their table: rows keep their global uid across a backup. */
const UID_TABLES = [
  ['accounts', 'accounts'],
  ['transactions', 'transactions'],
  ['recurrings', 'recurrings'],
  ['records', 'occurrence_records'],
  ['loans', 'loans'],
  ['loanRepayments', 'loan_repayments'],
  ['goals', 'goals'],
  ['goalContributions', 'goal_contributions'],
  ['credits', 'credits'],
  ['invoices', 'invoices'],
  ['projects', 'projects'],
] as const;

export async function exportBackup(db: SQLiteDatabase): Promise<Backup> {
  const s = await loadSnapshot(db);
  const settings = Object.fromEntries(Object.entries(s.settings).filter(([k]) => !LOCAL_ONLY_SETTINGS.includes(k)));
  const invoices = await db.getAllAsync<{ id: number; image: string; created_at: string }>('SELECT * FROM invoices ORDER BY id');
  const backup: Backup = {
    app: 'arivo',
    version: BACKUP_VERSION,
    exportedAt: now(),
    ...s,
    invoices: invoices.map((i): Invoice => ({ id: i.id, image: i.image, createdAt: i.created_at })),
    settings,
  };
  for (const [key, table] of UID_TABLES) {
    const uids = new Map((await db.getAllAsync<{ id: number; uid: string }>(`SELECT id, uid FROM ${table}`)).map((r) => [r.id, r.uid]));
    backup[key] = backup[key].map((row: { id: number }) => ({ ...row, uid: uids.get(row.id) })) as never;
  }
  return backup;
}

/** This phone leaves its family: nothing is noted any more, and what was waiting is forgotten. */
export const LEAVE_FAMILY_SQL = `UPDATE sync_state SET enabled = 0, applying = 0, family_id = NULL, device_id = NULL, server_url = NULL,
  server_epoch = NULL, cursor = 0, last_sync = NULL, last_error = NULL, blocked_schema = NULL;
  DELETE FROM sync_rows; DELETE FROM sync_pending; DELETE FROM sync_conflicts;`;

/**
 * Erases everything the user entered (accounts, operations, projects, invoice photos, recurring payments,
 * loans, bank credits, savings goals, settings), atomically. Keeps the downloaded exchange rates: public data, not the user's.
 * The phone leaves its family first, so the deletions stay on this phone.
 */
export async function eraseAllData(db: SQLiteDatabase): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(LEAVE_FAMILY_SQL);
    await db.execAsync(
      'DELETE FROM credits; DELETE FROM occurrence_records; DELETE FROM transactions; DELETE FROM projects; DELETE FROM invoices; DELETE FROM recurrings; DELETE FROM goal_contributions; DELETE FROM goals; DELETE FROM accounts; DELETE FROM loan_repayments; DELETE FROM loans; DELETE FROM settings;',
    );
  });
}

/** Replaces all data with the backup's content, atomically. */
export async function restoreBackup(db: SQLiteDatabase, b: Backup): Promise<void> {
  await db.withTransactionAsync(async () => {
    await db.execAsync(
      'DELETE FROM credits; DELETE FROM occurrence_records; DELETE FROM transactions; DELETE FROM projects; DELETE FROM invoices; DELETE FROM recurrings; DELETE FROM goal_contributions; DELETE FROM goals; DELETE FROM accounts; DELETE FROM loan_repayments; DELETE FROM loans;',
    );
    for (const p of b.projects) {
      await db.runAsync(
        'INSERT INTO projects (id, name, start_date, end_date, budget, currency, note, archived, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        p.id,
        p.name,
        p.startDate,
        p.endDate,
        p.budget,
        p.currency,
        p.note,
        p.archived ? 1 : 0,
        p.createdAt,
      );
    }
    for (const i of b.invoices) {
      await db.runAsync('INSERT INTO invoices (id, image, created_at) VALUES (?, ?, ?)', i.id, i.image, i.createdAt);
    }
    for (const l of b.loans) {
      await db.runAsync(
        `INSERT INTO loans (id, borrower, principal, interest_rate, currency, start_date, due_date, note, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        l.id,
        l.borrower,
        l.principal,
        l.interestRate,
        l.currency,
        l.startDate,
        l.dueDate,
        l.note,
        l.createdAt,
      );
    }
    for (const r of b.loanRepayments) {
      await db.runAsync(
        'INSERT INTO loan_repayments (id, loan_id, amount, date, note, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        r.id,
        r.loanId,
        r.amount,
        r.date,
        r.note,
        r.createdAt,
      );
    }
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
    for (const g of b.goals) {
      await db.runAsync(
        `INSERT INTO goals (id, name, target_amount, currency, start_date, target_date, account_id, note, archived, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        g.id,
        g.name,
        g.targetAmount,
        g.currency,
        g.startDate,
        g.targetDate,
        g.accountId,
        g.note,
        g.archived ? 1 : 0,
        g.createdAt,
      );
    }
    for (const c of b.goalContributions) {
      await db.runAsync(
        'INSERT INTO goal_contributions (id, goal_id, amount, date, note, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        c.id,
        c.goalId,
        c.amount,
        c.date,
        c.note,
        c.createdAt,
      );
    }
    for (const r of b.recurrings) {
      await db.runAsync(
        `INSERT INTO recurrings (id, kind, name, amount, currency, rate, rate_currency, frequency, start_date, end_date,
         account_id, to_account_id, category, active, remind_days_before, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        r.id,
        r.kind,
        r.name,
        r.amount,
        r.currency,
        r.rate,
        r.rateCurrency,
        r.frequency,
        r.startDate,
        r.endDate,
        r.accountId,
        r.toAccountId,
        r.category,
        r.active ? 1 : 0,
        r.remindDaysBefore,
        r.createdAt,
      );
    }
    for (const t of b.transactions) {
      await db.runAsync(
        `INSERT INTO transactions (id, type, amount, fee, to_amount, account_id, to_account_id, category, note, date,
         created_at, recurring_id, original_currency, original_amount, rate, rate_date, invoice_id, project_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
        t.originalCurrency,
        t.originalAmount,
        t.rate,
        t.rateDate,
        t.invoiceId ?? null,
        t.projectId ?? null,
      );
    }
    for (const c of b.credits) {
      await db.runAsync(
        `INSERT INTO credits (id, ${CREDIT_COLUMNS}, recurring_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        c.id,
        ...creditValues(c),
        c.recurringId,
        c.createdAt,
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
    // Rows got new uids when inserted: those of a v11+ file are put back.
    for (const [key, table] of UID_TABLES) {
      for (const row of b[key] as { id: number; uid?: string }[]) {
        if (row.uid) await db.runAsync(`UPDATE ${table} SET uid = ? WHERE id = ?`, row.uid, row.id);
      }
    }
  });
}
