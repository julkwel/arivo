import { describe, expect, it } from 'vitest';
import { dailyExpenses, expensesByCategory, fixedVsVariable, monthlyFlows } from '../analytics';
import { accountBalances, balanceAfterSave, periodTotals, totalBalance } from '../balances';
import { computeForecast, pendingEffect } from '../forecast';
import { groupByMonth } from '../history';
import { dueTransfers, validateRecurringTransfer } from '../recurring';
import { account, fx, paid, recurring, tx } from './fixtures';

const scope = { excludeSavings: false };

describe('transfers between accounts', () => {
  it('debits the source and credits the destination in one operation', () => {
    const main = account({ name: 'Principal', initialBalance: 500000 });
    const savings = account({ name: 'Épargne', type: 'savings' });
    const move = tx({ type: 'transfer', amount: 200000, accountId: main.id, toAccountId: savings.id });
    const balances = accountBalances([main, savings], [move]);
    expect(balances.get(main.id)).toBe(300000);
    expect(balances.get(savings.id)).toBe(200000);
    expect(totalBalance([main, savings], balances, scope, fx)).toBe(500000);
  });

  it('is neither an expense nor an income in stats, budgets and reports', () => {
    const main = account();
    const mvola = account({ type: 'mobile' });
    const all = [
      tx({ type: 'income', amount: 1000000, accountId: main.id, category: 'salary' }),
      tx({ type: 'expense', amount: 100000, accountId: main.id, category: 'food' }),
      tx({ type: 'transfer', amount: 400000, accountId: main.id, toAccountId: mvola.id, recurringId: 99 }),
    ];
    expect(periodTotals(all, '2026-12-01', '2026-12-31')).toEqual({ income: 1000000, expense: 100000, fees: 0 });
    expect(monthlyFlows(all, ['2026-12'])[0]).toMatchObject({ income: 1000000, expense: 100000, net: 900000 });
    expect(expensesByCategory(all, '2026-12-01', '2026-12-31')).toEqual([{ category: 'food', amount: 100000 }]);
    expect(dailyExpenses(all, '2026-12')[0]).toBe(100000);
    // A recurring transfer is not a fixed expense.
    expect(fixedVsVariable(all, ['2026-12'])[0]).toEqual({ month: '2026-12', fixed: 0, variable: 100000 });
    expect(groupByMonth(all)[0]).toMatchObject({ income: 1000000, expense: 100000 });
  });

  it('only counts the optional fee as an expense', () => {
    const main = account({ initialBalance: 100000 });
    const mvola = account({ type: 'mobile' });
    const move = tx({ type: 'transfer', amount: 50000, fee: 500, accountId: main.id, toAccountId: mvola.id });
    expect(periodTotals([move], '2026-12-01', '2026-12-31')).toEqual({ income: 0, expense: 500, fees: 500 });
    expect(expensesByCategory([move], '2026-12-01', '2026-12-31')).toEqual([{ category: 'fees', amount: 500 }]);
    expect(accountBalances([main, mvola], [move]).get(main.id)).toBe(49500);
  });

  it('goes through when the source is short: the account becomes negative and is flagged', () => {
    const main = account({ name: 'Principal', initialBalance: 100000 });
    const savings = account({ name: 'Épargne', type: 'savings' });
    const draft = tx({ type: 'transfer', amount: 150000, fee: 1000, accountId: main.id, toAccountId: savings.id });
    const before = accountBalances([main, savings], []);
    expect(balanceAfterSave(before, draft)).toBe(-51000);
    // Editing replaces the old effect instead of adding to it.
    const after = accountBalances([main, savings], [draft]);
    expect(balanceAfterSave(after, { ...draft, amount: 120000 }, draft)).toBe(-21000);

    const forecast = computeForecast({
      accounts: [main, savings],
      transactions: [draft],
      recurrings: [],
      records: [],
      today: '2026-12-12',
      scope,
      lowBudgetThreshold: 0,
      dueSoonDays: 3,
      fx,
    });
    expect(forecast.alerts).toContainEqual({ kind: 'negativeAccount', account: main, balance: -51000 });
  });
});

describe('recurring transfers', () => {
  const main = account({ name: 'Principal', initialBalance: 1000000 });
  const savings = account({ name: 'Épargne', type: 'savings' });
  const euro = account({ name: 'Wise', currency: 'EUR' });
  const monthly = recurring({
    kind: 'transfer',
    name: 'Épargne mensuelle',
    amount: 200000,
    accountId: main.id,
    toAccountId: savings.id,
    startDate: '2026-10-01',
    createdAt: '2026-10-01T08:00:00Z',
  });

  it('requires two different accounts in the same currency', () => {
    const accounts = [main, savings, euro];
    expect(validateRecurringTransfer(accounts, main.id, savings.id)).toBeNull();
    expect(validateRecurringTransfer(accounts, null, savings.id)).toBe('fromRequired');
    expect(validateRecurringTransfer(accounts, main.id, null)).toBe('toRequired');
    expect(validateRecurringTransfer(accounts, main.id, main.id)).toBe('sameAccount');
    expect(validateRecurringTransfer(accounts, main.id, euro.id)).toBe('currencyMismatch');
  });

  it('makes every due occurrence not made yet, up to today included', () => {
    const due = dueTransfers([monthly], [paid(monthly, '2026-10-01')], [main, savings], '2026-12-01', fx);
    expect(due.map((d) => [d.dueDate, d.accountId, d.toAccountId, d.amount])).toEqual([
      ['2026-11-01', main.id, savings.id, 200000],
      ['2026-12-01', main.id, savings.id, 200000],
    ]);
    // Nothing before the day it was created, nothing in the future, nothing skipped.
    const late = recurring({ ...monthly, id: 500, createdAt: '2026-12-05T00:00:00Z' });
    expect(dueTransfers([late], [], [main, savings], '2026-12-31', fx)).toEqual([]);
    expect(dueTransfers([monthly], [paid(monthly, '2026-10-01'), paid(monthly, '2026-11-01', 'skipped')], [main, savings], '2026-11-30', fx)).toEqual([]);
  });

  it('updates both balances once made, as a transfer of its own', () => {
    const [d] = dueTransfers([monthly], [], [main, savings], '2026-10-01', fx);
    const made = tx({ type: 'transfer', amount: d.amount, accountId: d.accountId, toAccountId: d.toAccountId, date: d.dueDate, recurringId: monthly.id });
    const balances = accountBalances([main, savings], [made]);
    expect(balances.get(main.id)).toBe(800000);
    expect(balances.get(savings.id)).toBe(200000);
    expect(periodTotals([made], '2026-10-01', '2026-10-31').expense).toBe(0);
  });

  it('is left to the user when an account is archived, missing or in another currency', () => {
    const archived = { ...savings, archived: true };
    expect(dueTransfers([monthly], [], [main, archived], '2026-10-01', fx)).toEqual([]);
    expect(dueTransfers([monthly], [], [main], '2026-10-01', fx)).toEqual([]);
    const toEuro = recurring({ ...monthly, id: 501, toAccountId: euro.id });
    expect(dueTransfers([toEuro], [], [main, euro], '2026-10-01', fx)).toEqual([]);
    // Recurring expenses are never made automatically.
    expect(dueTransfers([recurring({ accountId: main.id })], [], [main], '2026-12-31', fx)).toEqual([]);
  });

  it('only weighs on the forecast when it leaves the counted accounts', () => {
    const both = new Set([main.id, savings.id]);
    expect(pendingEffect(monthly, both, fx)).toBe(0);
    expect(pendingEffect(monthly, new Set([main.id]), fx)).toBe(200000);
    expect(pendingEffect(monthly, new Set([savings.id]), fx)).toBe(-200000);

    const forecast = computeForecast({
      accounts: [main, savings],
      transactions: [],
      recurrings: [{ ...monthly, startDate: '2026-12-20' }],
      records: [],
      today: '2026-12-12',
      scope: { excludeSavings: true },
      lowBudgetThreshold: 0,
      dueSoonDays: 10,
      fx,
    });
    expect(forecast.pendingTotal).toBe(200000);
    // Made by itself: no payment to remember.
    expect(forecast.nextPayment).toBeNull();
    expect(forecast.alerts.filter((a) => a.kind === 'dueSoon')).toEqual([]);
  });
});
