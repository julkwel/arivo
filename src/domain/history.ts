import { monthKey } from './dates';
import type { ISODate, Transaction, TransactionType } from './types';

export interface HistoryFilters {
  query: string;
  type: TransactionType | 'all';
  accountId: number | null;
  category: string | null;
  /** Expenses of one project. */
  projectId: number | null;
  from: ISODate | null;
  to: ISODate | null;
}

export const EMPTY_FILTERS: HistoryFilters = {
  query: '',
  type: 'all',
  accountId: null,
  category: null,
  projectId: null,
  from: null,
  to: null,
};

const normalize = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/**
 * Filters transactions. The query matches the note, the category label and the
 * amount digits; `labelOf` provides translated labels (category, account names).
 */
export function filterTransactions(
  transactions: Transaction[],
  filters: HistoryFilters,
  labelOf: (tx: Transaction) => string = () => '',
): Transaction[] {
  const q = normalize(filters.query.trim());
  const digits = q.replace(/\s/g, '');
  return transactions.filter((tx) => {
    if (filters.type !== 'all' && tx.type !== filters.type) return false;
    if (filters.accountId != null && tx.accountId !== filters.accountId && tx.toAccountId !== filters.accountId) {
      return false;
    }
    if (filters.category && tx.category !== filters.category) return false;
    if (filters.projectId != null && tx.projectId !== filters.projectId) return false;
    if (filters.from && tx.date < filters.from) return false;
    if (filters.to && tx.date > filters.to) return false;
    if (!q) return true;
    if (normalize(`${tx.note} ${tx.category ?? ''} ${labelOf(tx)}`).includes(q)) return true;
    return /^\d+$/.test(digits) && String(tx.amount).includes(digits);
  });
}

export interface MonthGroup {
  month: string;
  transactions: Transaction[];
  income: number;
  expense: number;
}

/**
 * Groups by month, newest first; transactions sorted by date then creation, newest first.
 * `inMain` gives each transaction converted to the main currency for the month totals.
 */
export function groupByMonth(transactions: Transaction[], inMain: (tx: Transaction) => Transaction = (tx) => tx): MonthGroup[] {
  const sorted = [...transactions].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
  const groups: MonthGroup[] = [];
  for (const tx of sorted) {
    const month = monthKey(tx.date);
    let g = groups[groups.length - 1];
    if (!g || g.month !== month) {
      g = { month, transactions: [], income: 0, expense: 0 };
      groups.push(g);
    }
    g.transactions.push(tx);
    const m = inMain(tx);
    if (m.type === 'income') g.income += m.amount;
    else if (m.type === 'expense') g.expense += m.amount;
    else g.expense += m.fee;
  }
  return groups;
}
