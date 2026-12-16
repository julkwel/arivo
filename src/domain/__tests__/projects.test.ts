import { describe, expect, it } from 'vitest';
import { makeFx } from '../fx';
import {
  expenseGroups,
  normalizeNote,
  outsideDates,
  projectState,
  projectStates,
  suggestExpenses,
  validateProject,
  type Project,
  type ProjectDraft,
} from '../projects';
import type { Transaction } from '../types';
import { duplicateTransaction, normalizeTransaction } from '../validation';
import { account, fx, tx } from './fixtures';

const house: Project = {
  id: 1,
  name: 'Maison',
  startDate: '2026-01-01',
  endDate: '2026-12-31',
  budget: 10_000_000,
  currency: 'MGA',
  note: '',
  archived: false,
  createdAt: '2026-01-01T00:00:00Z',
};

const mga = account();
const spend = (amount: number, date: string, p: Partial<Transaction> = {}) =>
  tx({ type: 'expense', amount, accountId: mga.id, date, projectId: house.id, ...p });

describe('validateProject', () => {
  const draft: ProjectDraft = { ...house };
  it('accepts a project, with or without end date and budget', () => {
    expect(validateProject(draft)).toBeNull();
    expect(validateProject({ ...draft, endDate: null, budget: null })).toBeNull();
    expect(validateProject({ ...draft, endDate: draft.startDate })).toBeNull();
  });
  it('rejects an empty name, bad dates and a budget that is not positive', () => {
    expect(validateProject({ ...draft, name: '  ' })).toBe('nameRequired');
    expect(validateProject({ ...draft, startDate: '2026-02-30' })).toBe('invalidDate');
    expect(validateProject({ ...draft, endDate: '2025-12-31' })).toBe('endBeforeStart');
    expect(validateProject({ ...draft, budget: 0 })).toBe('invalidBudget');
    expect(validateProject({ ...draft, budget: 1.5 })).toBe('invalidBudget');
  });
});

describe('projectState', () => {
  it('adds up the expenses of the project only, by category', () => {
    const list = [
      spend(3_000_000, '2026-03-01', { category: 'housing' }),
      spend(1_000_000, '2026-04-01', { category: 'shopping' }),
      spend(500_000, '2026-04-02', { category: 'housing' }),
      tx({ type: 'expense', amount: 99, accountId: mga.id, projectId: 2 }),
      tx({ type: 'expense', amount: 99, accountId: mga.id }),
    ];
    const s = projectState(house, list, [mga], '2026-07-01', fx);
    expect(s.spent).toBe(4_500_000);
    expect(s.count).toBe(3);
    expect(s.remaining).toBe(5_500_000);
    expect(s.progress).toBeCloseTo(0.45);
    expect(s.firstDate).toBe('2026-03-01');
    expect(s.lastDate).toBe('2026-04-02');
    expect(s.expenses.map((e) => e.amount)).toEqual([500_000, 1_000_000, 3_000_000]);
    expect(s.byCategory).toEqual([
      { category: 'housing', amount: 3_500_000 },
      { category: 'shopping', amount: 1_000_000 },
    ]);
    expect(s.status).toBe('active');
  });

  it('measures time: 365 days, half gone on July 2, projection at that pace', () => {
    const s = projectState(house, [spend(4_000_000, '2026-03-01')], [mga], '2026-07-02', fx);
    expect(s.daysTotal).toBe(365);
    expect(s.daysElapsed).toBe(183);
    expect(s.daysLeft).toBe(182);
    expect(s.timeProgress).toBeCloseTo(183 / 365);
    expect(s.projected).toBe(Math.round((4_000_000 * 365) / 183));
    // 183 days ≈ 6 months.
    expect(s.monthlyAverage).toBe(Math.round(4_000_000 / (183 / 30.4375)));
    // No projection during the first month: one purchase is not a pace.
    expect(projectState(house, [spend(4_000_000, '2026-01-02')], [mga], '2026-01-29', fx).projected).toBeNull();
    expect(projectState(house, [spend(4_000_000, '2026-01-02')], [mga], '2026-01-30', fx).projected).not.toBeNull();
  });

  it('works without budget nor end date', () => {
    const open = { ...house, budget: null, endDate: null };
    const s = projectState(open, [spend(200_000, '2026-01-10')], [mga], '2026-01-20', fx);
    expect(s.remaining).toBeNull();
    expect(s.progress).toBeNull();
    expect(s.daysTotal).toBeNull();
    expect(s.daysLeft).toBeNull();
    expect(s.timeProgress).toBeNull();
    expect(s.projected).toBeNull();
    expect(s.daysElapsed).toBe(20);
    // Less than a month gone: the average is what was spent.
    expect(s.monthlyAverage).toBe(200_000);
    expect(s.status).toBe('active');
  });

  it('says not started, overdue, over budget and done', () => {
    expect(projectState(house, [], [mga], '2025-12-01', fx)).toMatchObject({ status: 'notStarted', daysElapsed: 0, projected: null });
    const late = projectState(house, [], [mga], '2027-01-12', fx);
    expect(late).toMatchObject({ status: 'overdue', daysLeft: 0, daysLate: 12, daysElapsed: 365, projected: null });
    expect(projectState(house, [spend(10_000_001, '2026-05-01')], [mga], '2026-06-01', fx)).toMatchObject({
      status: 'overBudget',
      remaining: -1,
    });
    const done = projectState({ ...house, archived: true }, [spend(10_000_001, '2026-05-01')], [mga], '2027-01-12', fx);
    expect(done).toMatchObject({ status: 'done', daysLate: 0, projected: null });
  });

  it('converts expenses from accounts in another currency, keeping an amount typed in the project currency', () => {
    const eur = account({ currency: 'EUR' });
    const rates = makeFx('MGA', { base: 'EUR', rates: { EUR: 1, MGA: 5000 }, date: '2026-01-01', source: 'er-api', fetchedAt: null });
    const list = [
      // 10,00 EUR on a EUR account = 50 000 Ar at today's rate.
      tx({ type: 'expense', amount: 1000, accountId: eur.id, projectId: 1 }),
      // Typed 60 000 Ar, debited 11,00 EUR: the real cost is what was typed.
      tx({ type: 'expense', amount: 1100, accountId: eur.id, projectId: 1, originalCurrency: 'MGA', originalAmount: 60_000, rate: 1 / 5000 }),
    ];
    expect(projectState(house, list, [eur], '2026-02-01', rates).spent).toBe(110_000);
  });

  it('sorts problems first and done projects last', () => {
    const states = projectStates(
      [
        { ...house, id: 1, archived: true },
        { ...house, id: 2, startDate: '2027-01-01', endDate: null },
        { ...house, id: 3, endDate: '2026-02-01' },
        { ...house, id: 4 },
      ],
      [],
      [mga],
      '2026-06-01',
      fx,
    );
    expect(states.map((s) => s.project.id)).toEqual([3, 4, 2, 1]);
  });

  it('points out an expense outside the dates', () => {
    expect(outsideDates(house, '2025-12-31')).toBe('beforeStart');
    expect(outsideDates(house, '2027-01-01')).toBe('afterEnd');
    expect(outsideDates(house, '2026-06-01')).toBeNull();
    expect(outsideDates({ ...house, endDate: null }, '2030-01-01')).toBeNull();
  });
});

describe('suggestExpenses', () => {
  const today = '2026-12-01';
  const list = [
    spend(45_000, '2026-06-01', { note: 'Huile moteur', category: 'transport' }),
    spend(48_000, '2026-11-01', { note: 'huile  moteur ', category: 'transport' }),
    spend(15_000, '2026-11-01', { note: 'Filtre à huile', category: 'transport' }),
    tx({ type: 'expense', amount: 30_000, accountId: mga.id, note: 'Huile de cuisine', date: '2026-11-30', projectId: 2 }),
    tx({ type: 'expense', amount: 20_000, accountId: mga.id, note: 'Essence', date: '2026-11-30' }),
    tx({ type: 'income', amount: 20_000, accountId: mga.id, note: 'Essence remboursée', date: '2026-11-30' }),
  ];

  it('groups notes without case, accents nor extra spaces', () => {
    expect(normalizeNote('  Filtre À   HUILE ')).toBe('filtre a huile');
  });

  it('shows the project expenses before anything is typed, most frequent first', () => {
    const s = suggestExpenses(list, { projectId: house.id, query: '', today });
    expect(s.map((x) => x.note)).toEqual(['huile  moteur ', 'Filtre à huile']);
    // The last amount and account are suggested.
    expect(s[0]).toMatchObject({ amount: 48_000, accountId: mga.id, count: 2, category: 'transport', lastDate: '2026-11-01' });
    expect(suggestExpenses(list, { projectId: null, query: '', today })).toEqual([]);
  });

  it('matches what is typed, project first, then other projects, then any expense', () => {
    expect(suggestExpenses(list, { projectId: house.id, query: 'HUI', today }).map((x) => x.note)).toEqual([
      'huile  moteur ',
      'Filtre à huile',
      'Huile de cuisine',
    ]);
    expect(suggestExpenses(list, { projectId: house.id, query: 'ess', today }).map((x) => x.note)).toEqual(['Essence']);
    expect(suggestExpenses(list, { projectId: house.id, query: 'h', today })).toEqual([]);
    expect(suggestExpenses(list, { projectId: house.id, query: 'hui', today, limit: 1 })).toHaveLength(1);
  });

  it('prefers fresh expenses within a tier', () => {
    const old = [spend(1, '2025-01-01', { note: 'Ciment' }), spend(1, '2025-01-02', { note: 'Ciment' })];
    const fresh = [spend(1, '2026-11-30', { note: 'Ciment blanc' })];
    expect(suggestExpenses([...old, ...fresh], { projectId: house.id, query: 'cim', today })[0].note).toBe('Ciment blanc');
  });
});

describe('expense groups', () => {
  it('groups the project expenses of a same day, newest day first', () => {
    const oil = spend(48_000, '2026-11-01', { note: 'Huile' });
    const filter = spend(15_000, '2026-11-01', { note: 'Filtre' });
    const alone = spend(5_000, '2026-11-02');
    const other = tx({ type: 'expense', amount: 1, accountId: mga.id, date: '2026-11-01', projectId: 2 });
    const before = [spend(40_000, '2026-05-01'), spend(14_000, '2026-05-01')];
    const groups = expenseGroups([filter, oil, alone, other, ...before], house.id);
    expect(groups.map((g) => g.date)).toEqual(['2026-11-01', '2026-05-01']);
    expect(groups[0].expenses).toEqual([oil, filter]);
  });
});

describe('transactions and projects', () => {
  it('keeps a project on expenses only', () => {
    const base = spend(1000, '2026-01-01');
    const { id: _id, createdAt: _c, ...draft } = base;
    expect(normalizeTransaction(draft).projectId).toBe(house.id);
    expect(normalizeTransaction({ ...draft, type: 'income' }).projectId).toBeNull();
    expect(normalizeTransaction({ ...draft, type: 'transfer', toAccountId: 99 }).projectId).toBeNull();
    expect(normalizeTransaction({ ...draft, projectId: undefined }).projectId).toBeNull();
  });

  it('duplicates an operation for today, without its invoice nor its recurring payment', () => {
    const t = spend(48_000, '2026-11-01', { note: 'Huile', category: 'transport', invoiceId: 3, recurringId: 4 });
    expect(duplicateTransaction(t, '2026-12-16')).toMatchObject({
      type: 'expense',
      amount: 48_000,
      accountId: mga.id,
      note: 'Huile',
      category: 'transport',
      projectId: house.id,
      date: '2026-12-16',
      invoiceId: null,
      recurringId: null,
    });
  });
});
