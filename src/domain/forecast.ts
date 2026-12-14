import { accountBalances, countedAccounts, totalBalance, type BalanceScope } from './balances';
import { addDays, daysBetween, endOfMonth } from './dates';
import type { Fx } from './fx';
import { goalState, type Goal, type GoalContribution } from './goals';
import { recurringAmount, unpaidUntil } from './recurring';
import type { Account, ISODate, Occurrence, OccurrenceRecord, Recurring, Transaction } from './types';

export type Alert =
  | { kind: 'overdue'; count: number; amount: number }
  | { kind: 'dueSoon'; occurrence: Occurrence; days: number }
  | { kind: 'incomeLate'; occurrence: Occurrence; days: number }
  | { kind: 'negativeProjection'; amount: number }
  | { kind: 'lowDailyBudget'; amount: number }
  | { kind: 'negativeAccount'; account: Account; balance: number };

export interface ForecastInput {
  accounts: Account[];
  transactions: Transaction[];
  recurrings: Recurring[];
  records: OccurrenceRecord[];
  today: ISODate;
  scope: BalanceScope;
  /** Daily budget under this amount raises an alert. */
  lowBudgetThreshold: number;
  /** Payments due within this many days raise an alert. */
  dueSoonDays: number;
  fx: Fx;
  /** Savings goals whose money set aside is not spendable; leave out to ignore them. */
  goals?: Goal[];
  goalContributions?: GoalContribution[];
}

/** Every amount is in the main currency (`fx.main`), except account balances in alerts. */
export interface Forecast {
  balance: number;
  /** Unpaid fixed expenses (overdue + upcoming) until the end of the month. */
  pending: Occurrence[];
  pendingTotal: number;
  /** Fixed incomes not received yet (overdue + upcoming) until the end of the month. */
  expectedIncome: Occurrence[];
  expectedIncomeTotal: number;
  /** Balance at the end of the month once pending fixed expenses are paid and expected incomes received. */
  projectedEndOfMonth: number;
  /** Days left in the month, today included. */
  daysLeft: number;
  /** Money set aside for active goals and still counted in the balance. */
  reserved: number;
  /** What can be spent per day until the end of the month, money set aside excluded, never negative. */
  dailyBudget: number;
  nextPayment: Occurrence | null;
  /** Days until the next unpaid payment (0 = today, negative = overdue). */
  daysToNextPayment: number | null;
  alerts: Alert[];
}

/**
 * What one occurrence takes out of the counted total, in the main currency. An expense
 * counts unless debited from an account left out, an income likewise but adds (negative);
 * a transfer only when it crosses between a counted account and one left out (e.g. to an
 * excluded savings account).
 */
export function pendingEffect(r: Recurring, counted: Set<number>, fx: Fx): number {
  const amount = recurringAmount(r, fx);
  if (r.kind === 'transfer') {
    const from = r.accountId != null && counted.has(r.accountId);
    const to = r.toAccountId != null && counted.has(r.toAccountId);
    return from === to ? 0 : from ? amount : -amount;
  }
  const effect = r.kind === 'income' ? -amount : amount;
  return r.accountId == null || counted.has(r.accountId) ? effect : 0;
}

/**
 * Money set aside for the active goals, in the main currency. A goal kept on an account
 * left out of the total (an excluded savings account) is already out of the balance: it is
 * not taken out a second time.
 */
export function reservedInBalance(
  goals: Goal[],
  contributions: GoalContribution[],
  counted: Set<number>,
  today: ISODate,
  fx: Fx,
): number {
  return goals
    .filter((g) => !g.archived && (g.accountId == null || counted.has(g.accountId)))
    .reduce((s, g) => s + fx.convert(goalState(g, contributions, today).saved, g.currency), 0);
}

export function computeForecast(input: ForecastInput): Forecast {
  const { accounts, transactions, recurrings, records, today, scope, fx } = input;
  const balances = accountBalances(accounts, transactions);
  const balance = totalBalance(accounts, balances, scope, fx);
  const counted = new Set(countedAccounts(accounts, scope).map((a) => a.id));

  const monthEnd = endOfMonth(today);
  const unpaid = unpaidUntil(recurrings, records, today, monthEnd).filter((o) => pendingEffect(o.recurring, counted, fx) !== 0);
  const pending = unpaid.filter((o) => o.recurring.kind !== 'income');
  const expectedIncome = unpaid.filter((o) => o.recurring.kind === 'income');
  const pendingTotal = pending.reduce((s, o) => s + pendingEffect(o.recurring, counted, fx), 0);
  const expectedIncomeTotal = expectedIncome.reduce((s, o) => s - pendingEffect(o.recurring, counted, fx), 0);
  const projectedEndOfMonth = balance - pendingTotal + expectedIncomeTotal;
  const daysLeft = daysBetween(today, monthEnd) + 1;
  const reserved = reservedInBalance(input.goals ?? [], input.goalContributions ?? [], counted, today, fx);
  const dailyBudget = Math.max(0, Math.floor((projectedEndOfMonth - reserved) / daysLeft));

  // The next payment may fall after the end of the month. Transfers are made by
  // themselves and incomes are not payments: neither is a payment to remember.
  const expenses = recurrings.filter((r) => r.kind === 'expense');
  const horizon = unpaidUntil(expenses, records, today, addDays(today, 400));
  const nextPayment = horizon[0] ?? null;
  const daysToNextPayment = nextPayment ? daysBetween(today, nextPayment.dueDate) : null;

  const alerts: Alert[] = [];
  const overdue = pending.filter((o) => o.status === 'overdue' && o.recurring.kind === 'expense');
  if (overdue.length) {
    alerts.push({
      kind: 'overdue',
      count: overdue.length,
      amount: overdue.reduce((s, o) => s + recurringAmount(o.recurring, fx), 0),
    });
  }
  for (const o of horizon) {
    const days = daysBetween(today, o.dueDate);
    if (days >= 0 && days <= input.dueSoonDays) alerts.push({ kind: 'dueSoon', occurrence: o, days });
  }
  // Every late income, even on an account left out of the total: the money is still owed.
  const incomes = recurrings.filter((r) => r.kind === 'income');
  for (const o of unpaidUntil(incomes, records, today, addDays(today, -1))) {
    alerts.push({ kind: 'incomeLate', occurrence: o, days: daysBetween(o.dueDate, today) });
  }
  if (projectedEndOfMonth < 0) alerts.push({ kind: 'negativeProjection', amount: projectedEndOfMonth });
  else if (counted.size > 0 && dailyBudget < input.lowBudgetThreshold) alerts.push({ kind: 'lowDailyBudget', amount: dailyBudget });
  for (const a of accounts) {
    const b = balances.get(a.id) ?? 0;
    if (!a.archived && b < 0) alerts.push({ kind: 'negativeAccount', account: a, balance: b });
  }

  return {
    balance,
    pending,
    pendingTotal,
    expectedIncome,
    expectedIncomeTotal,
    projectedEndOfMonth,
    daysLeft,
    reserved,
    dailyBudget,
    nextPayment,
    daysToNextPayment,
    alerts,
  };
}
