import { isValidISODate } from './dates';
import type { Credit } from './credit';
import type { Goal, GoalContribution } from './goals';
import type { Loan, LoanRepayment } from './loans';
import type { Project } from './projects';
import { CURRENCY_INFO, DEFAULT_CURRENCY, isCurrency, type NumberLocale } from './money';
import type { Account, Invoice, OccurrenceRecord, Recurring, Transaction, TransactionType } from './types';

/**
 * v2: accounts have a currency, transfers a received amount, recurrings an optional fixed rate.
 * v3: incomes and expenses may keep the foreign amount typed and its rate.
 * v4: loans and their repayments.
 * v5: recurring transfers (recurrings have a kind and a destination account).
 * v6: photos of scanned invoices kept by the user, linked from their expenses.
 * v7: recurring incomes (kind 'income').
 * v8: savings goals and their contributions.
 * v9: bank credits (fixed monthly payment, optional link to their recurring).
 * v10: credits have an optional early repayment penalty (percent).
 * v11: rows carry their global uid (family sync); older files get new ones when restored.
 * v12: projects; expenses may carry the project they belong to.
 */
export const BACKUP_VERSION = 12;

/** A row with the global id shared by the phones of a family (backups only, absent before v11). */
export type WithUid<T> = T & { uid?: string };

export interface Backup {
  app: 'arivo';
  version: number;
  exportedAt: string;
  accounts: WithUid<Account>[];
  transactions: WithUid<Transaction>[];
  recurrings: WithUid<Recurring>[];
  records: WithUid<OccurrenceRecord>[];
  loans: WithUid<Loan>[];
  loanRepayments: WithUid<LoanRepayment>[];
  goals: WithUid<Goal>[];
  goalContributions: WithUid<GoalContribution>[];
  credits: WithUid<Credit>[];
  invoices: WithUid<Invoice>[];
  projects: WithUid<Project>[];
  settings: Record<string, string>;
}

export interface CSVLabels {
  /** Column titles: id, date, type, amount, fee, received amount, currency, account, destination, category, note, project. */
  header: string[];
  type: Record<TransactionType, string>;
  category: (key: string) => string;
}

/** Dated export file name, e.g. "arivo-sauvegarde-2026-12-14.json": several exports never overwrite each other. */
export function exportFileName(base: string, date: string, extension: 'json' | 'csv'): string {
  return `${base}-${date}.${extension}`;
}

/** Spreadsheet conventions: French Excel expects ";" between cells and a decimal comma. */
const CSV_FORMAT: Record<NumberLocale, { separator: string; decimal: string }> = {
  fr: { separator: ';', decimal: ',' },
  en: { separator: ',', decimal: '.' },
};

function csvCell(value: string | number, separator: string): string {
  const s = String(value);
  return s.includes(separator) || /["\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** CSV of transactions, oldest first, with amounts in each account's currency. */
export function transactionsToCSV(
  transactions: Transaction[],
  accounts: Account[],
  labels: CSVLabels,
  locale: NumberLocale,
  projects: Project[] = [],
): string {
  const { separator, decimal } = CSV_FORMAT[locale];
  const byId = new Map(accounts.map((a) => [a.id, a]));
  const projectName = new Map(projects.map((p) => [p.id, p.name]));
  const amount = (minor: number, account: Account | undefined) => {
    const decimals = CURRENCY_INFO[account?.currency ?? DEFAULT_CURRENCY].decimals;
    return (minor / 10 ** decimals).toFixed(decimals).replace('.', decimal);
  };
  const rows = [...transactions]
    .sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id)
    .map((tx) => {
      const from = byId.get(tx.accountId);
      const to = tx.toAccountId != null ? byId.get(tx.toAccountId) : undefined;
      return [
        tx.id,
        tx.date,
        labels.type[tx.type],
        amount(tx.amount, from),
        amount(tx.fee, from),
        tx.type === 'transfer' ? amount(tx.toAmount ?? tx.amount, to) : '',
        from?.currency ?? '',
        from?.name ?? '',
        to?.name ?? '',
        tx.category ? labels.category(tx.category) : '',
        tx.note,
        tx.projectId != null ? (projectName.get(tx.projectId) ?? '') : '',
      ]
        .map((v) => csvCell(v, separator))
        .join(separator);
    });
  return [labels.header.map((h) => csvCell(h, separator)).join(separator), ...rows].join('\n') + '\n';
}

const isInt = (v: unknown): v is number => Number.isSafeInteger(v);
const isStr = (v: unknown): v is string => typeof v === 'string';
const UID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/**
 * Validates a parsed backup file. Returns the backup or throws an Error whose
 * message explains the first problem found.
 */
export function validateBackup(data: unknown): Backup {
  const fail = (msg: string): never => {
    throw new Error(msg);
  };
  if (!data || typeof data !== 'object') fail('not an object');
  const b = data as Backup;
  if (b.app !== 'arivo') fail('not an Arivo backup');
  if (!isInt(b.version) || b.version > BACKUP_VERSION) fail(`unsupported version ${b.version}`);
  for (const key of ['accounts', 'transactions', 'recurrings', 'records'] as const) {
    if (!Array.isArray(b[key])) fail(`missing ${key}`);
  }
  if (b.version < 2) upgradeFromV1(b);
  const accountIds = new Set<number>();
  for (const a of b.accounts) {
    if (!isInt(a.id) || !isStr(a.name) || !isInt(a.initialBalance)) fail('invalid account');
    if (!isCurrency(a.currency)) fail(`invalid currency ${a.currency}`);
    accountIds.add(a.id);
  }
  // Files before v6 have no invoice photos.
  b.invoices ??= [];
  if (!Array.isArray(b.invoices)) fail('invalid invoices');
  const invoiceIds = new Set<number>();
  for (const i of b.invoices) {
    if (!isInt(i.id) || !isStr(i.image) || !i.image.startsWith('data:image/')) fail('invalid invoice');
    i.createdAt ??= '';
    invoiceIds.add(i.id);
  }
  // Files before v12 have no projects.
  b.projects ??= [];
  if (!Array.isArray(b.projects)) fail('invalid projects');
  const projectIds = new Set<number>();
  for (const p of b.projects) {
    if (!isInt(p.id) || !isStr(p.name) || !isCurrency(p.currency) || !isValidISODate(p.startDate)) fail('invalid project');
    p.endDate ??= null;
    p.budget ??= null;
    if (p.endDate != null && (!isValidISODate(p.endDate) || p.endDate < p.startDate)) fail(`invalid project ${p.id}`);
    if (p.budget != null && (!isInt(p.budget) || p.budget <= 0)) fail(`invalid project ${p.id}`);
    p.note ??= '';
    p.archived = !!p.archived;
    p.createdAt ??= '';
    projectIds.add(p.id);
  }
  for (const tx of b.transactions) {
    if (!isInt(tx.id) || !isInt(tx.amount) || tx.amount < 0 || !isInt(tx.fee)) fail(`invalid transaction ${tx.id}`);
    if (tx.toAmount != null && (!isInt(tx.toAmount) || tx.toAmount <= 0)) fail(`invalid transaction ${tx.id}`);
    if (!['income', 'expense', 'transfer'].includes(tx.type)) fail(`invalid transaction type ${tx.type}`);
    if (!isValidISODate(tx.date)) fail(`invalid date ${tx.date}`);
    if (!accountIds.has(tx.accountId)) fail(`transaction ${tx.id}: unknown account`);
    if (tx.type === 'transfer' && (tx.toAccountId == null || !accountIds.has(tx.toAccountId))) {
      fail(`transaction ${tx.id}: unknown destination account`);
    }
    tx.originalCurrency ??= null;
    tx.originalAmount ??= null;
    tx.rate ??= null;
    tx.rateDate ??= null;
    tx.invoiceId ??= null;
    if (tx.invoiceId != null && !invoiceIds.has(tx.invoiceId)) fail(`transaction ${tx.id}: unknown invoice`);
    tx.projectId ??= null;
    if (tx.projectId != null && !projectIds.has(tx.projectId)) fail(`transaction ${tx.id}: unknown project`);
    // Only expenses belong to a project.
    if (tx.type !== 'expense') tx.projectId = null;
    if (
      tx.originalCurrency != null &&
      (!isCurrency(tx.originalCurrency) ||
        !isInt(tx.originalAmount) ||
        tx.originalAmount <= 0 ||
        !(typeof tx.rate === 'number' && tx.rate > 0) ||
        (tx.rateDate != null && !isValidISODate(tx.rateDate)))
    ) {
      fail(`transaction ${tx.id}: invalid foreign amount`);
    }
  }
  const recurringIds = new Set<number>();
  for (const r of b.recurrings) {
    if (!isInt(r.id) || !isStr(r.name) || !isInt(r.amount) || !isValidISODate(r.startDate)) fail('invalid recurring');
    if (!isCurrency(r.currency)) fail(`invalid currency ${r.currency}`);
    if (r.rate != null && (!(r.rate > 0) || !isCurrency(r.rateCurrency))) fail('invalid recurring rate');
    // Files before v5 only have expenses.
    r.kind ??= 'expense';
    r.toAccountId ??= null;
    if (!['expense', 'income', 'transfer'].includes(r.kind)) fail(`invalid recurring kind ${r.kind}`);
    if (r.toAccountId != null && !accountIds.has(r.toAccountId)) fail(`recurring ${r.id}: unknown destination account`);
    recurringIds.add(r.id);
  }
  for (const rec of b.records) {
    if (!recurringIds.has(rec.recurringId) || !isValidISODate(rec.dueDate)) fail('invalid occurrence');
  }
  // Files before v4 have no loans: restoring one leaves no loan, like any other data it lacks.
  b.loans ??= [];
  b.loanRepayments ??= [];
  if (!Array.isArray(b.loans) || !Array.isArray(b.loanRepayments)) fail('invalid loans');
  const loanIds = new Set<number>();
  for (const l of b.loans) {
    if (!isInt(l.id) || !isStr(l.borrower) || !isInt(l.principal) || l.principal <= 0) fail('invalid loan');
    if (!(typeof l.interestRate === 'number' && l.interestRate >= 0) || !isCurrency(l.currency)) fail(`invalid loan ${l.id}`);
    if (!isValidISODate(l.startDate) || (l.dueDate != null && !isValidISODate(l.dueDate))) fail(`invalid loan ${l.id}`);
    l.dueDate ??= null;
    l.note ??= '';
    loanIds.add(l.id);
  }
  for (const r of b.loanRepayments) {
    if (!isInt(r.id) || !isInt(r.amount) || r.amount <= 0 || !isValidISODate(r.date)) fail('invalid repayment');
    if (!loanIds.has(r.loanId)) fail(`repayment ${r.id}: unknown loan`);
    r.note ??= '';
  }
  // Files before v8 have no goals.
  b.goals ??= [];
  b.goalContributions ??= [];
  if (!Array.isArray(b.goals) || !Array.isArray(b.goalContributions)) fail('invalid goals');
  const goalIds = new Set<number>();
  for (const g of b.goals) {
    if (!isInt(g.id) || !isStr(g.name) || !isInt(g.targetAmount) || g.targetAmount <= 0 || !isCurrency(g.currency)) fail('invalid goal');
    if (!isValidISODate(g.startDate) || !isValidISODate(g.targetDate) || g.targetDate <= g.startDate) fail(`invalid goal ${g.id}`);
    g.accountId ??= null;
    if (g.accountId != null && !accountIds.has(g.accountId)) fail(`goal ${g.id}: unknown account`);
    g.note ??= '';
    g.archived = !!g.archived;
    goalIds.add(g.id);
  }
  for (const c of b.goalContributions) {
    if (!isInt(c.id) || !isInt(c.amount) || c.amount === 0 || !isValidISODate(c.date)) fail('invalid contribution');
    if (!goalIds.has(c.goalId)) fail(`contribution ${c.id}: unknown goal`);
    c.note ??= '';
  }
  // Files before v9 have no credits.
  b.credits ??= [];
  if (!Array.isArray(b.credits)) fail('invalid credits');
  for (const c of b.credits) {
    if (!isInt(c.id) || !isStr(c.bank) || !isInt(c.principal) || c.principal <= 0 || !isCurrency(c.currency)) fail('invalid credit');
    if (!isInt(c.monthlyPayment) || c.monthlyPayment <= 0) fail(`invalid credit ${c.id}`);
    if (![c.disbursementDate, c.firstPaymentDate, c.lastPaymentDate].every((d) => isStr(d) && isValidISODate(d))) fail(`invalid credit ${c.id}`);
    if (c.firstPaymentDate <= c.disbursementDate || c.lastPaymentDate < c.firstPaymentDate) fail(`invalid credit ${c.id}`);
    c.annualRate ??= null;
    if (c.annualRate != null && !(typeof c.annualRate === 'number' && c.annualRate >= 0)) fail(`invalid credit ${c.id}`);
    c.deferralCapitalized = c.deferralCapitalized !== false;
    c.bankRemaining ??= null;
    c.bankRemainingDate ??= null;
    if (c.bankRemaining != null && (!isInt(c.bankRemaining) || c.bankRemaining < 0)) fail(`invalid credit ${c.id}`);
    if (c.bankRemainingDate != null && !isValidISODate(c.bankRemainingDate)) fail(`invalid credit ${c.id}`);
    // Files before v10 have no penalty: unknown.
    c.prepaymentPenalty ??= null;
    if (c.prepaymentPenalty != null && !(typeof c.prepaymentPenalty === 'number' && c.prepaymentPenalty >= 0 && c.prepaymentPenalty <= 100)) {
      fail(`invalid credit ${c.id}`);
    }
    c.recurringId ??= null;
    if (c.recurringId != null && !recurringIds.has(c.recurringId)) fail(`credit ${c.id}: unknown recurring`);
    c.note ??= '';
    c.createdAt ??= '';
  }
  if (b.settings != null && typeof b.settings !== 'object') fail('invalid settings');
  for (const rows of [b.accounts, b.transactions, b.recurrings, b.records, b.loans, b.loanRepayments, b.goals, b.goalContributions, b.credits, b.invoices, b.projects]) {
    const seen = new Set<string>();
    for (const { uid } of rows as { uid?: unknown }[]) {
      if (uid == null) continue;
      if (!isStr(uid) || !UID.test(uid) || seen.has(uid)) return fail(`invalid uid ${String(uid)}`);
      seen.add(uid);
    }
  }
  return { ...b, version: BACKUP_VERSION, settings: b.settings ?? {} };
}

/**
 * v1 files were Ariary-only: accounts in MGA, transfers without a received amount,
 * recurring rates expressed in Ariary (1 for MGA recurrings, which means no rate).
 */
function upgradeFromV1(b: Backup): void {
  for (const a of b.accounts ?? []) a.currency = a.currency ?? 'MGA';
  for (const tx of b.transactions ?? []) tx.toAmount = tx.toAmount ?? null;
  for (const r of b.recurrings ?? []) {
    if (r.rateCurrency !== undefined) continue;
    const foreign = r.currency !== 'MGA' && typeof r.rate === 'number' && r.rate > 0;
    r.rate = foreign ? r.rate : null;
    r.rateCurrency = foreign ? 'MGA' : null;
  }
}
