import { daysBetween, isValidISODate } from './dates';
import type { Fx } from './fx';
import { DAYS_PER_MONTH } from './goals';
import type { Currency } from './money';
import type { Account, ISODate, Transaction } from './types';

/**
 * Something the user spends on over a while (a house, a car), docs/projets-depenses.md.
 * Not a ledger: its expenses are ordinary transactions carrying its id, they debit their account.
 */
export interface Project {
  id: number;
  name: string;
  startDate: ISODate;
  /** Planned end, null for a project without one ("car upkeep"). */
  endDate: ISODate | null;
  /** Optional budget, integer in minor units of `currency`. */
  budget: number | null;
  /** Main currency when the project was created: its totals are in it. */
  currency: Currency;
  note: string;
  /** Done: out of the active projects and of the project field of new expenses. */
  archived: boolean;
  createdAt: string;
}

export type ProjectDraft = Omit<Project, 'id' | 'createdAt'>;

export type ProjectError = 'nameRequired' | 'invalidDate' | 'endBeforeStart' | 'invalidBudget';

/** First problem of a project draft, or null. */
export function validateProject(d: ProjectDraft): ProjectError | null {
  if (!d.name.trim()) return 'nameRequired';
  if (!isValidISODate(d.startDate) || (d.endDate != null && !isValidISODate(d.endDate))) return 'invalidDate';
  if (d.endDate != null && d.endDate < d.startDate) return 'endBeforeStart';
  if (d.budget != null && (!Number.isSafeInteger(d.budget) || d.budget <= 0)) return 'invalidBudget';
  return null;
}

/** done: archived. overBudget and overdue never block anything, they are only shown. */
export type ProjectStatus = 'notStarted' | 'active' | 'overdue' | 'overBudget' | 'done';

export interface CategoryShare {
  category: string | null;
  amount: number;
}

export interface ProjectState {
  project: Project;
  /** Expenses of the project, newest first. */
  expenses: Transaction[];
  /** Sum of the expenses, in the project's currency. */
  spent: number;
  /** budget − spent (negative once over budget); null without a budget. */
  remaining: number | null;
  /** spent / budget, not capped (1.2 = 20 % over); null without a budget. */
  progress: number | null;
  /** Days of the project, start and end included; null without an end date. */
  daysTotal: number | null;
  /** Days gone since the start, today included (0 before it), at most daysTotal. */
  daysElapsed: number;
  /** Days left until the end (0 once passed); null without an end date. */
  daysLeft: number | null;
  /** Days past the end date while not done, else 0. */
  daysLate: number;
  /** daysElapsed / daysTotal, compared with `progress`; null without an end date. */
  timeProgress: number | null;
  /** spent per month gone (at least one month). */
  monthlyAverage: number;
  /** Spent at the end date if the pace goes on: only with a budget, an end date, in progress for a month at least. */
  projected: number | null;
  status: ProjectStatus;
  count: number;
  firstDate: ISODate | null;
  lastDate: ISODate | null;
  /** Largest first. */
  byCategory: CategoryShare[];
}

/**
 * What an expense weighs in a project, in the project's currency: the typed amount when it
 * was typed in that currency, the amount when the account is in it, converted otherwise.
 */
export function amountInProject(tx: Transaction, project: Project, accountCurrency: Currency, fx: Fx): number {
  if (tx.originalCurrency === project.currency && tx.originalAmount != null) return tx.originalAmount;
  if (accountCurrency === project.currency) return tx.amount;
  return fx.convert(tx.amount, accountCurrency, project.currency);
}

const MIN_DAYS_TO_PROJECT = 30;

const isProjectExpense = (tx: Transaction, projectId: number) => tx.type === 'expense' && tx.projectId === projectId;

export function projectState(project: Project, transactions: Transaction[], accounts: Account[], today: ISODate, fx: Fx): ProjectState {
  const currency = new Map(accounts.map((a) => [a.id, a.currency]));
  const expenses = transactions
    .filter((tx) => isProjectExpense(tx, project.id))
    .sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const byCat = new Map<string | null, number>();
  let spent = 0;
  for (const tx of expenses) {
    const amount = amountInProject(tx, project, currency.get(tx.accountId) ?? fx.main, fx);
    spent += amount;
    byCat.set(tx.category, (byCat.get(tx.category) ?? 0) + amount);
  }
  const { budget, startDate, endDate } = project;
  const daysTotal = endDate ? daysBetween(startDate, endDate) + 1 : null;
  const sinceStart = Math.max(0, daysBetween(startDate, today) + 1);
  const daysElapsed = daysTotal == null ? sinceStart : Math.min(sinceStart, daysTotal);
  const passed = endDate != null && today > endDate;
  const daysLeft = endDate == null ? null : passed ? 0 : daysBetween(today, endDate);
  const daysLate = passed && !project.archived ? daysBetween(endDate!, today) : 0;
  const inProgress = !project.archived && today >= startDate && !passed;
  const status: ProjectStatus = project.archived
    ? 'done'
    : budget != null && spent > budget
      ? 'overBudget'
      : passed
        ? 'overdue'
        : today < startDate
          ? 'notStarted'
          : 'active';
  return {
    project,
    expenses,
    spent,
    remaining: budget == null ? null : budget - spent,
    progress: budget == null ? null : spent / budget,
    daysTotal,
    daysElapsed,
    daysLeft,
    daysLate,
    timeProgress: daysTotal == null ? null : daysElapsed / daysTotal,
    monthlyAverage: Math.round(spent / Math.max(1, daysElapsed / DAYS_PER_MONTH)),
    // Before a month, one purchase would make the pace (and the projection) meaningless.
    projected:
      budget != null && daysTotal != null && inProgress && daysElapsed >= MIN_DAYS_TO_PROJECT ? Math.round((spent * daysTotal) / daysElapsed) : null,
    status,
    count: expenses.length,
    firstDate: expenses.length ? expenses[expenses.length - 1].date : null,
    lastDate: expenses.length ? expenses[0].date : null,
    byCategory: [...byCat].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount),
  };
}

const STATUS_ORDER: Record<ProjectStatus, number> = { overBudget: 0, overdue: 1, active: 2, notStarted: 3, done: 4 };

/** Active projects first (over budget, late, in progress, not started; newest start first), done ones last. */
export function projectStates(projects: Project[], transactions: Transaction[], accounts: Account[], today: ISODate, fx: Fx): ProjectState[] {
  return projects
    .map((p) => projectState(p, transactions, accounts, today, fx))
    .sort(
      (a, b) =>
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        b.project.startDate.localeCompare(a.project.startDate) ||
        b.project.id - a.project.id,
    );
}

/** Where an expense dated `date` falls against the project's dates (allowed, only pointed out). */
export function outsideDates(project: Project, date: ISODate): 'beforeStart' | 'afterEnd' | null {
  if (date < project.startDate) return 'beforeStart';
  if (project.endDate != null && date > project.endDate) return 'afterEnd';
  return null;
}

// Suggestions

/** Lower case, no accents, single spaces: "  Huile  MOTEUR " and "huile moteur" are the same expense. */
export function normalizeNote(note: string): string {
  return note
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export interface ExpenseSuggestion {
  /** As last typed. */
  note: string;
  category: string | null;
  /** Of the last expense with this note, in its account's currency. */
  amount: number;
  accountId: number;
  count: number;
  lastDate: ISODate;
}

export interface SuggestOptions {
  projectId: number | null;
  /** What is typed in the note; suggestions start at 2 letters. */
  query: string;
  today: ISODate;
  limit?: number;
}

/**
 * Past expenses worth typing again. Before anything is typed: the most frequent ones of the
 * project. Then the ones whose note contains the query: the project's first, then other
 * projects', then any expense ("fuel"). Within a tier, frequency weighed by freshness.
 */
export function suggestExpenses(transactions: Transaction[], { projectId, query, today, limit = 5 }: SuggestOptions): ExpenseSuggestion[] {
  const q = normalizeNote(query);
  if (q.length > 0 && q.length < 2) return [];
  if (!q && projectId == null) return [];
  const groups = new Map<string, { tier: number; count: number; score: number; last: Transaction }>();
  for (const tx of transactions) {
    if (tx.type !== 'expense') continue;
    const key = normalizeNote(tx.note);
    if (!key || (q ? !key.includes(q) : tx.projectId !== projectId)) continue;
    const tier = projectId != null && tx.projectId === projectId ? 0 : tx.projectId != null ? 1 : 2;
    const freshness = 1 / (1 + Math.max(0, daysBetween(tx.date, today)) / 30);
    const g = groups.get(key);
    if (!g) {
      groups.set(key, { tier, count: 1, score: freshness, last: tx });
      continue;
    }
    g.count++;
    g.score += freshness;
    if (tier < g.tier || (tier === g.tier && (tx.date > g.last.date || (tx.date === g.last.date && tx.id > g.last.id)))) g.last = tx;
    g.tier = Math.min(g.tier, tier);
  }
  return [...groups.values()]
    .sort((a, b) => a.tier - b.tier || b.score - a.score || b.last.date.localeCompare(a.last.date))
    .slice(0, limit)
    .map((g) => ({
      note: g.last.note,
      category: g.last.category,
      amount: g.last.amount,
      accountId: g.last.accountId,
      count: g.count,
      lastDate: g.last.date,
    }));
}

export interface ExpenseGroup {
  date: ISODate;
  /** Oldest first, as they were typed. */
  expenses: Transaction[];
}

/**
 * Expenses of a project made on the same day ("oil change: oil + filter"), newest day first,
 * to be done again together. A group is deduced, not stored; single expenses are not groups.
 */
export function expenseGroups(transactions: Transaction[], projectId: number): ExpenseGroup[] {
  const byDate = new Map<ISODate, Transaction[]>();
  for (const tx of transactions) {
    if (!isProjectExpense(tx, projectId)) continue;
    byDate.set(tx.date, [...(byDate.get(tx.date) ?? []), tx]);
  }
  return [...byDate]
    .filter(([, list]) => list.length > 1)
    .map(([date, list]) => ({ date, expenses: list.sort((a, b) => a.id - b.id) }))
    .sort((a, b) => b.date.localeCompare(a.date));
}
