import { accountBalances, totalBalance, periodTotals, type BalanceScope } from './balances';
import { daysInMonth, endOfMonth, parts } from './dates';
import type { Fx } from './fx';
import type { Account, ISODate, Transaction } from './types';

const monthRange = (key: string): [ISODate, ISODate] => [`${key}-01`, endOfMonth(`${key}-01`)];

export interface MonthFlow {
  month: string;
  income: number;
  expense: number;
  /** income - expense */
  net: number;
  /** net / income, 0 when there is no income. */
  savingsRate: number;
}

export function monthlyFlows(transactions: Transaction[], months: string[]): MonthFlow[] {
  return months.map((month) => {
    const [from, to] = monthRange(month);
    const { income, expense } = periodTotals(transactions, from, to);
    const net = income - expense;
    return {
      month,
      income,
      expense,
      net,
      savingsRate: income > 0 ? net / income : 0,
    };
  });
}

export interface CategoryAmount {
  category: string;
  amount: number;
}

/** Expenses per category between two dates; transfer fees are grouped as "fees". */
export function expensesByCategory(transactions: Transaction[], from: ISODate, to: ISODate): CategoryAmount[] {
  const totals = new Map<string, number>();
  const add = (key: string, amount: number) => totals.set(key, (totals.get(key) ?? 0) + amount);
  for (const tx of transactions) {
    if (tx.date < from || tx.date > to) continue;
    if (tx.type === 'expense') add(tx.category ?? 'other', tx.amount);
    else if (tx.type === 'transfer' && tx.fee > 0) add('fees', tx.fee);
  }
  return [...totals].map(([category, amount]) => ({ category, amount })).sort((a, b) => b.amount - a.amount);
}

// Except balanceHistory, these functions expect transactions already converted to
// the main currency (see inMainCurrency).

/**
 * Total balance in the main currency at the end of each month (or at `today` for the
 * current month). Takes raw transactions; balances are converted at today's rates.
 */
export function balanceHistory(
  accounts: Account[],
  transactions: Transaction[],
  months: string[],
  today: ISODate,
  scope: BalanceScope,
  fx: Fx,
): { month: string; balance: number }[] {
  // An account exists from its creation date, or from its first transaction if entered earlier.
  const openedOn = new Map(accounts.map((a) => [a.id, a.createdAt.slice(0, 10)]));
  for (const tx of transactions) {
    for (const id of [tx.accountId, tx.toAccountId]) {
      if (id != null && openedOn.has(id) && tx.date < openedOn.get(id)!) openedOn.set(id, tx.date);
    }
  }
  return months.map((month) => {
    const end = monthRange(month)[1];
    const upTo = end < today ? end : today;
    const open = accounts.filter((a) => openedOn.get(a.id)! <= upTo);
    return {
      month,
      balance: totalBalance(open, accountBalances(open, transactions, upTo), scope, fx),
    };
  });
}

/** Expenses (fees included) for each day of the month `YYYY-MM`. */
export function dailyExpenses(transactions: Transaction[], month: string): number[] {
  const [y, m] = parts(`${month}-01`);
  const days = new Array<number>(daysInMonth(y, m)).fill(0);
  for (const tx of transactions) {
    if (!tx.date.startsWith(month)) continue;
    const amount = tx.type === 'expense' ? tx.amount : tx.type === 'transfer' ? tx.fee : 0;
    days[parts(tx.date)[2] - 1] += amount;
  }
  return days;
}

/** Fixed expenses (paid recurrings) versus variable ones, per month. */
export function fixedVsVariable(transactions: Transaction[], months: string[]): { month: string; fixed: number; variable: number }[] {
  return months.map((month) => {
    let fixed = 0;
    let variable = 0;
    for (const tx of transactions) {
      if (!tx.date.startsWith(month)) continue;
      if (tx.type === 'expense') {
        if (tx.recurringId != null) fixed += tx.amount;
        else variable += tx.amount;
      } else if (tx.type === 'transfer') variable += tx.fee;
    }
    return { month, fixed, variable };
  });
}
