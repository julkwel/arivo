import { describe, expect, it } from 'vitest';
import { computeForecast } from '../forecast';
import type { Goal, GoalContribution } from '../goals';
import { dueDatesBetween, monthlyEquivalent, nextUnpaid, occurrencesBetween, overdueOccurrences, recurringAmount } from '../recurring';
import { account, fx, paid, recurring, tx } from './fixtures';

describe('recurring schedule', () => {
  it('keeps month-end due dates without drifting', () => {
    const r = recurring({ startDate: '2026-01-31' });
    expect(dueDatesBetween(r, '2026-01-01', '2026-05-31')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31']);
  });

  it('supports weekly, quarterly and yearly frequencies and end dates', () => {
    expect(dueDatesBetween(recurring({ frequency: 'weekly', startDate: '2026-12-01' }), '2026-12-01', '2026-12-31')).toEqual([
      '2026-12-01',
      '2026-12-08',
      '2026-12-15',
      '2026-12-22',
      '2026-12-29',
    ]);
    expect(dueDatesBetween(recurring({ frequency: 'quarterly', startDate: '2026-01-10' }), '2026-01-01', '2026-12-31')).toEqual([
      '2026-01-10',
      '2026-04-10',
      '2026-07-10',
      '2026-10-10',
    ]);
    expect(dueDatesBetween(recurring({ frequency: 'yearly', startDate: '2024-02-29' }), '2025-01-01', '2028-12-31')).toEqual([
      '2025-02-28',
      '2026-02-28',
      '2027-02-28',
      '2028-02-29',
    ]);
    expect(dueDatesBetween(recurring({ endDate: '2026-03-05' }), '2026-01-01', '2026-12-31')).toHaveLength(3);
  });

  it('converts foreign amounts with a fixed rate, or the exchange rates', () => {
    const netflix = recurring({
      amount: 1399,
      currency: 'EUR',
      rate: 5000,
      rateCurrency: 'MGA',
    });
    expect(recurringAmount(netflix, fx)).toBe(69950);
    // 1 EUR = 5000 Ar fixed, then Ariary → USD at the market rate.
    expect(recurringAmount(netflix, fx, 'USD')).toBe(fx.convert(69950, 'MGA', 'USD'));
    const market = recurring({ amount: 1000, currency: 'USD' });
    expect(recurringAmount(market, fx)).toBe(46206);
    expect(monthlyEquivalent(recurring({ amount: 12000, frequency: 'weekly' }), fx)).toBe(52000);
    expect(monthlyEquivalent(recurring({ amount: 90000, frequency: 'quarterly' }), fx)).toBe(30000);
  });

  it('derives paid / upcoming / overdue status', () => {
    const r = recurring({
      startDate: '2026-10-05',
      createdAt: '2026-10-01T00:00:00Z',
    });
    const occ = occurrencesBetween([r], [paid(r, '2026-10-05')], '2026-10-01', '2026-12-31', '2026-12-11');
    expect(occ.map((o) => [o.dueDate, o.status])).toEqual([
      ['2026-10-05', 'paid'],
      ['2026-11-05', 'overdue'],
      ['2026-12-05', 'overdue'],
    ]);
    const skip = occurrencesBetween([r], [paid(r, '2026-11-05', 'skipped')], '2026-11-01', '2026-11-30', '2026-12-11');
    expect(skip[0].status).toBe('skipped');
    expect(occurrencesBetween([r], [], '2027-01-01', '2027-01-31', '2026-12-11')[0].status).toBe('upcoming');
  });

  it('ignores occurrences before the creation month and inactive recurrings', () => {
    const r = recurring({
      startDate: '2020-01-05',
      createdAt: '2026-12-10T08:00:00Z',
    });
    expect(overdueOccurrences([r], [], '2026-12-11').map((o) => o.dueDate)).toEqual(['2026-12-05']);
    expect(overdueOccurrences([{ ...r, active: false }], [], '2026-12-11')).toEqual([]);
  });

  it('finds the next unpaid occurrence, overdue first', () => {
    const r = recurring({
      startDate: '2026-11-05',
      createdAt: '2026-11-01T00:00:00Z',
    });
    expect(nextUnpaid(r, [], '2026-12-11')?.dueDate).toBe('2026-11-05');
    expect(nextUnpaid(r, [paid(r, '2026-11-05'), paid(r, '2026-12-05')], '2026-12-11')?.dueDate).toBe('2027-01-05');
    expect(nextUnpaid({ ...r, endDate: '2026-12-31' }, [paid(r, '2026-11-05'), paid(r, '2026-12-05')], '2026-12-11')).toBeNull();
  });
});

describe('forecast', () => {
  const bank = account({ initialBalance: 1000000 });
  const savings = account({ type: 'savings', initialBalance: 5000000 });
  const base = {
    accounts: [bank, savings],
    transactions: [
      tx({
        type: 'expense',
        amount: 100000,
        accountId: bank.id,
        date: '2026-12-02',
      }),
    ],
    records: [],
    today: '2026-12-11',
    scope: { excludeSavings: true },
    lowBudgetThreshold: 10000,
    dueSoonDays: 3,
    fx,
  };

  it('projects the end of month balance and daily budget', () => {
    const rent = recurring({
      amount: 300000,
      startDate: '2026-12-20',
      createdAt: '2026-12-01T00:00:00Z',
    });
    const f = computeForecast({ ...base, recurrings: [rent] });
    expect(f.balance).toBe(900000);
    expect(f.pendingTotal).toBe(300000);
    expect(f.projectedEndOfMonth).toBe(600000);
    expect(f.daysLeft).toBe(21);
    expect(f.dailyBudget).toBe(Math.floor(600000 / 21));
    expect(f.daysToNextPayment).toBe(9);
    expect(f.alerts).toEqual([]);
  });

  it('a paid occurrence no longer counts in the projection', () => {
    const rent = recurring({
      amount: 300000,
      startDate: '2026-12-05',
      createdAt: '2026-12-01T00:00:00Z',
    });
    const unpaid = computeForecast({ ...base, recurrings: [rent] });
    expect(unpaid.projectedEndOfMonth).toBe(600000);
    expect(unpaid.alerts[0]).toMatchObject({
      kind: 'overdue',
      count: 1,
      amount: 300000,
    });

    // Paying creates a transaction AND a record: the amount is counted once, in the balance.
    const payment = tx({
      type: 'expense',
      amount: 300000,
      accountId: bank.id,
      date: '2026-12-11',
      recurringId: rent.id,
    });
    const done = computeForecast({
      ...base,
      transactions: [...base.transactions, payment],
      recurrings: [rent],
      records: [paid(rent, '2026-12-05')],
    });
    expect(done.balance).toBe(600000);
    expect(done.projectedEndOfMonth).toBe(600000);
    expect(done.nextPayment?.dueDate).toBe('2027-01-05');
  });

  it('ignores recurrings paid from an excluded savings account', () => {
    const r = recurring({
      amount: 50000,
      startDate: '2026-12-20',
      accountId: savings.id,
      createdAt: '2026-12-01T00:00:00Z',
    });
    expect(computeForecast({ ...base, recurrings: [r] }).pendingTotal).toBe(0);
    expect(
      computeForecast({
        ...base,
        scope: { excludeSavings: false },
        recurrings: [r],
      }).pendingTotal,
    ).toBe(50000);
  });

  it('raises alerts', () => {
    const big = recurring({
      amount: 2000000,
      startDate: '2026-12-12',
      createdAt: '2026-12-01T00:00:00Z',
    });
    const f = computeForecast({ ...base, recurrings: [big] });
    expect(f.dailyBudget).toBe(0);
    expect(f.alerts.map((a) => a.kind)).toEqual(['dueSoon', 'negativeProjection']);

    expect(
      computeForecast({
        ...base,
        accounts: [],
        transactions: [],
        recurrings: [],
      }).alerts,
    ).toEqual([]);

    const low = computeForecast({
      ...base,
      recurrings: [{ ...big, amount: 800000, startDate: '2026-12-25' }],
    });
    expect(low.alerts.map((a) => a.kind)).toEqual(['lowDailyBudget']);
  });

  describe('fixed incomes', () => {
    const salary = recurring({
      kind: 'income',
      name: 'Salaire',
      amount: 400000,
      startDate: '2026-12-30',
      accountId: bank.id,
      category: 'salary',
      createdAt: '2026-12-01T00:00:00Z',
    });

    it('adds the incomes expected this month to the projection and daily budget', () => {
      const rent = recurring({ amount: 300000, startDate: '2026-12-20', createdAt: '2026-12-01T00:00:00Z' });
      const f = computeForecast({ ...base, recurrings: [rent, salary] });
      expect(f.balance).toBe(900000);
      expect(f.pendingTotal).toBe(300000);
      expect(f.pending.map((o) => o.recurring.name)).toEqual(['Loyer']);
      expect(f.expectedIncomeTotal).toBe(400000);
      expect(f.expectedIncome.map((o) => o.dueDate)).toEqual(['2026-12-30']);
      expect(f.projectedEndOfMonth).toBe(1000000);
      expect(f.dailyBudget).toBe(Math.floor(1000000 / 21));
    });

    it('ignores incomes received on an account left out of the total', () => {
      const f = computeForecast({ ...base, recurrings: [{ ...salary, accountId: savings.id }] });
      expect(f.expectedIncomeTotal).toBe(0);
      expect(f.projectedEndOfMonth).toBe(900000);
    });

    it('a received income counts once, in the balance', () => {
      const early = { ...salary, startDate: '2026-12-10' };
      const received = tx({ type: 'income', amount: 400000, accountId: bank.id, date: '2026-12-10', recurringId: early.id });
      const f = computeForecast({
        ...base,
        transactions: [...base.transactions, received],
        recurrings: [early],
        records: [paid(early, '2026-12-10')],
      });
      expect(f.balance).toBe(1300000);
      expect(f.expectedIncomeTotal).toBe(0);
      expect(f.projectedEndOfMonth).toBe(1300000);
      // Deleting the income transaction deletes its record: the income is expected again.
      const undone = computeForecast({ ...base, recurrings: [early] });
      expect(undone.expectedIncomeTotal).toBe(400000);
    });

    it('warns about a late income and keeps it out of the next payment', () => {
      const late = { ...salary, startDate: '2026-12-08' };
      const f = computeForecast({ ...base, recurrings: [late] });
      expect(f.nextPayment).toBeNull();
      expect(f.alerts).toEqual([{ kind: 'incomeLate', occurrence: expect.objectContaining({ dueDate: '2026-12-08' }), days: 3 }]);
      // Still expected: it counts in the projection until received or skipped.
      expect(f.expectedIncomeTotal).toBe(400000);
      const skipped = computeForecast({ ...base, recurrings: [late], records: [paid(late, '2026-12-08', 'skipped')] });
      expect(skipped.alerts).toEqual([]);
      expect(skipped.expectedIncomeTotal).toBe(0);
    });
  });

  describe('savings goals', () => {
    const goal = (p: Partial<Goal> = {}): Goal => ({
      id: 900,
      name: 'Moto',
      targetAmount: 1950000,
      currency: 'MGA',
      startDate: '2026-12-01',
      targetDate: '2027-06-30',
      accountId: null,
      note: '',
      archived: false,
      createdAt: '',
      ...p,
    });
    const put = (goalId: number, amount: number): GoalContribution => ({ id: goalId + 1, goalId, amount, date: '2026-12-05', note: '', createdAt: '' });

    it('takes the money set aside out of the daily budget, not out of the balance', () => {
      const f = computeForecast({ ...base, recurrings: [], goals: [goal()], goalContributions: [put(900, 270000)] });
      expect(f.balance).toBe(900000);
      expect(f.projectedEndOfMonth).toBe(900000);
      expect(f.reserved).toBe(270000);
      expect(f.dailyBudget).toBe(Math.floor(630000 / 21));
      // Without goals (setting off), nothing is set aside.
      expect(computeForecast({ ...base, recurrings: [] }).dailyBudget).toBe(Math.floor(900000 / 21));
    });

    it('does not take out twice a goal kept on an excluded savings account, nor an archived goal', () => {
      const onSavings = goal({ accountId: savings.id });
      const bought = goal({ id: 950, archived: true });
      const f = computeForecast({
        ...base,
        recurrings: [],
        goals: [onSavings, bought],
        goalContributions: [put(900, 270000), put(950, 500000)],
      });
      expect(f.reserved).toBe(0);
      const counted = computeForecast({
        ...base,
        scope: { excludeSavings: false },
        recurrings: [],
        goals: [onSavings],
        goalContributions: [put(900, 270000)],
      });
      expect(counted.reserved).toBe(270000);
    });

    it('a low daily budget after setting money aside raises the alert', () => {
      const f = computeForecast({ ...base, recurrings: [], goals: [goal()], goalContributions: [put(900, 800000)] });
      expect(f.dailyBudget).toBe(Math.floor(100000 / 21));
      expect(f.alerts.map((a) => a.kind)).toEqual(['lowDailyBudget']);
    });
  });
});
