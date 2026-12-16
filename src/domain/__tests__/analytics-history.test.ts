import { describe, expect, it } from 'vitest';
import { balanceHistory, dailyExpenses, expensesByCategory, fixedVsVariable, monthlyFlows } from '../analytics';
import { BACKUP_VERSION, transactionsToCSV, validateBackup } from '../exchange';
import { EMPTY_FILTERS, filterTransactions, groupByMonth } from '../history';
import { account, fx, recurring, tx } from './fixtures';

const bank = account({ name: 'Banque', initialBalance: 100000 });
const cash = account({ name: 'Cash, poche', type: 'cash' });
const txs = [
  tx({
    type: 'income',
    amount: 500000,
    accountId: bank.id,
    date: '2026-11-01',
    category: 'salary',
  }),
  tx({
    type: 'expense',
    amount: 20000,
    accountId: bank.id,
    date: '2026-11-15',
    category: 'food',
    note: 'Marché Analakely',
  }),
  tx({
    type: 'expense',
    amount: 300000,
    accountId: bank.id,
    date: '2026-12-05',
    category: 'housing',
    recurringId: 99,
  }),
  tx({
    type: 'expense',
    amount: 5000,
    accountId: cash.id,
    date: '2026-12-05',
    category: 'food',
    note: 'Café',
  }),
  tx({
    type: 'transfer',
    amount: 50000,
    fee: 700,
    accountId: bank.id,
    toAccountId: cash.id,
    date: '2026-12-06',
  }),
];

describe('analytics', () => {
  it('computes monthly flows and savings rate', () => {
    const [nov, dec] = monthlyFlows(txs, ['2026-11', '2026-12']);
    expect(nov).toMatchObject({
      income: 500000,
      expense: 20000,
      net: 480000,
      savingsRate: 0.96,
    });
    expect(dec).toMatchObject({ income: 0, expense: 305700, savingsRate: 0 });
  });

  it('groups expenses by category with fees apart', () => {
    expect(expensesByCategory(txs, '2026-12-01', '2026-12-31')).toEqual([
      { category: 'housing', amount: 300000 },
      { category: 'food', amount: 5000 },
      { category: 'fees', amount: 700 },
    ]);
  });

  it('tracks the balance at each month end', () => {
    expect(balanceHistory([bank, cash], txs, ['2026-10', '2026-11', '2026-12'], '2026-12-11', { excludeSavings: false }, fx)).toEqual([
      { month: '2026-10', balance: 100000 },
      { month: '2026-11', balance: 580000 },
      { month: '2026-12', balance: 274300 },
    ]);
  });

  it('ignores accounts before they were opened', () => {
    const late = account({
      initialBalance: 70000,
      createdAt: '2026-12-01T10:00:00Z',
    });
    expect(
      balanceHistory([bank, late], [], ['2026-11', '2026-12'], '2026-12-11', { excludeSavings: false }, fx).map((h) => h.balance),
    ).toEqual([100000, 170000]);
  });

  it('computes daily expenses and fixed vs variable', () => {
    const days = dailyExpenses(txs, '2026-12');
    expect(days).toHaveLength(31);
    expect(days[4]).toBe(305000);
    expect(days[5]).toBe(700);
    expect(fixedVsVariable(txs, ['2026-12'])).toEqual([{ month: '2026-12', fixed: 300000, variable: 5700 }]);
  });
});

describe('history', () => {
  it('filters by text (accent-insensitive), type, account and amount', () => {
    expect(filterTransactions(txs, { ...EMPTY_FILTERS, query: 'marche' })).toHaveLength(1);
    expect(filterTransactions(txs, { ...EMPTY_FILTERS, query: '300' })).toHaveLength(1);
    expect(filterTransactions(txs, { ...EMPTY_FILTERS, type: 'expense' })).toHaveLength(3);
    // The transfer touches the cash account as destination.
    expect(filterTransactions(txs, { ...EMPTY_FILTERS, accountId: cash.id })).toHaveLength(2);
    expect(
      filterTransactions(txs, {
        ...EMPTY_FILTERS,
        from: '2026-12-01',
        category: 'food',
      }),
    ).toHaveLength(1);
  });

  it('filters the expenses of a project', () => {
    const list = [tx({ type: 'expense', amount: 1, accountId: cash.id, projectId: 3 }), tx({ type: 'expense', amount: 2, accountId: cash.id })];
    expect(filterTransactions(list, { ...EMPTY_FILTERS, projectId: 3 }).map((x) => x.amount)).toEqual([1]);
    expect(filterTransactions(list, EMPTY_FILTERS)).toHaveLength(2);
  });

  it('groups by month, newest first, with totals', () => {
    const groups = groupByMonth(txs);
    expect(groups.map((g) => g.month)).toEqual(['2026-12', '2026-11']);
    expect(groups[0]).toMatchObject({ income: 0, expense: 305700 });
    expect(groups[0].transactions[0].date).toBe('2026-12-06');
  });
});

describe('exchange', () => {
  const labels = {
    header: ['ID', 'Date', 'Type', 'Montant', 'Frais', 'Reçu', 'Devise', 'Compte', 'Vers', 'Catégorie', 'Note', 'Projet'],
    type: { income: 'Revenu', expense: 'Dépense', transfer: 'Transfert' },
    category: (k: string) => (k === 'food' ? 'Alimentation' : k),
  };

  it('exports CSV with translated labels and escaping', () => {
    const lines = transactionsToCSV(txs, [bank, cash], labels, 'en').trim().split('\n');
    expect(lines[0]).toBe('ID,Date,Type,Montant,Frais,Reçu,Devise,Compte,Vers,Catégorie,Note,Projet');
    expect(lines).toHaveLength(6);
    expect(lines[2]).toBe(`${txs[1].id},2026-11-15,Dépense,20000,0,,MGA,Banque,,Alimentation,Marché Analakely,`);
    expect(lines[5]).toContain('"Cash, poche"');
  });

  it('uses spreadsheet conventions of the language', () => {
    const euros = account({ name: 'Euros', currency: 'EUR' });
    const csv = transactionsToCSV([tx({ type: 'expense', amount: 1250, accountId: euros.id, note: 'a;b' })], [euros], labels, 'fr');
    expect(csv.split('\n')[1]).toContain(';Dépense;12,50;0,00;;EUR;Euros;;;"a;b";');
  });

  it('validates backups', () => {
    const r = recurring();
    const backup = {
      app: 'arivo',
      version: 1,
      exportedAt: '',
      accounts: [bank, cash],
      transactions: txs,
      recurrings: [r],
      records: [
        {
          id: 1,
          recurringId: r.id,
          dueDate: '2026-12-05',
          status: 'paid',
          transactionId: null,
        },
      ],
      settings: { theme: 'dark' },
    };
    expect(validateBackup(backup).accounts).toHaveLength(2);
    expect(() =>
      validateBackup({
        ...backup,
        accounts: [{ ...bank, currency: 'XXX' }, cash],
      }),
    ).toThrow(/currency/);
    expect(() => validateBackup({ ...backup, app: 'x' })).toThrow('not an Arivo backup');
    expect(() => validateBackup({ ...backup, accounts: [bank] })).toThrow(/unknown/);
    expect(() => validateBackup(null)).toThrow();
  });

  it('keeps recurring transfers in v5 backups; older recurrings are expenses', () => {
    const accounts = [
      { id: 1, name: 'Principal', type: 'bank', color: '#000', currency: 'MGA', initialBalance: 0, archived: false, createdAt: '' },
      { id: 2, name: 'Épargne', type: 'savings', color: '#111', currency: 'MGA', initialBalance: 0, archived: false, createdAt: '' },
    ];
    const base = { app: 'arivo', exportedAt: '', accounts, transactions: [], records: [], settings: {} };
    const rent = { id: 1, name: 'Loyer', amount: 300000, currency: 'MGA', rate: null, rateCurrency: null, startDate: '2026-10-05' };
    expect(validateBackup({ ...base, version: 4, recurrings: [rent] }).recurrings[0]).toMatchObject({ kind: 'expense', toAccountId: null });
    const saving = { ...rent, id: 2, kind: 'transfer', accountId: 1, toAccountId: 2 };
    expect(validateBackup({ ...base, version: 5, recurrings: [saving] }).recurrings[0]).toMatchObject({ kind: 'transfer', toAccountId: 2 });
    expect(() => validateBackup({ ...base, version: 5, recurrings: [{ ...saving, toAccountId: 9 }] })).toThrow(/unknown destination/);
  });

  it('keeps loans in v4 backups and defaults them for older files', () => {
    const base = { app: 'arivo', exportedAt: '', accounts: [], transactions: [], recurrings: [], records: [], settings: {} };
    const loan = {
      id: 1,
      borrower: 'Rakoto',
      principal: 1000000,
      interestRate: 10,
      currency: 'MGA',
      startDate: '2026-10-01',
      dueDate: null,
      note: '',
      createdAt: '',
    };
    const repayment = { id: 1, loanId: 1, amount: 300000, date: '2026-11-01', note: '', createdAt: '' };
    const b = validateBackup({ ...base, version: 4, loans: [loan], loanRepayments: [repayment] });
    expect(b.loans).toEqual([loan]);
    expect(b.loanRepayments).toEqual([repayment]);
    expect(validateBackup({ ...base, version: 3 })).toMatchObject({ loans: [], loanRepayments: [] });
    expect(() => validateBackup({ ...base, version: 4, loans: [loan], loanRepayments: [{ ...repayment, loanId: 2 }] })).toThrow(
      /unknown loan/,
    );
    expect(() => validateBackup({ ...base, version: 4, loans: [{ ...loan, principal: 0 }] })).toThrow(/invalid loan/);
    expect(() => validateBackup({ ...base, version: 4, loans: [loan], loanRepayments: [{ ...repayment, amount: -1 }] })).toThrow(
      /invalid repayment/,
    );
  });

  it('upgrades Ariary-only v1 backups', () => {
    const v1 = {
      app: 'arivo',
      version: 1,
      exportedAt: '',
      accounts: [
        {
          id: 1,
          name: 'MVola',
          type: 'mobile',
          color: '#fff',
          initialBalance: 500,
          archived: false,
          createdAt: '',
        },
      ],
      transactions: [
        {
          id: 2,
          type: 'expense',
          amount: 100,
          fee: 0,
          accountId: 1,
          toAccountId: null,
          category: 'food',
          note: '',
          date: '2026-12-01',
          createdAt: '',
          recurringId: null,
        },
      ],
      recurrings: [
        {
          id: 3,
          name: 'Netflix',
          amount: 1399,
          currency: 'EUR',
          rate: 5000,
          frequency: 'monthly',
          startDate: '2026-12-01',
          endDate: null,
          accountId: null,
          category: 'leisure',
          active: true,
          remindDaysBefore: 2,
          createdAt: '',
        },
        {
          id: 4,
          name: 'Loyer',
          amount: 300000,
          currency: 'MGA',
          rate: 1,
          frequency: 'monthly',
          startDate: '2026-12-01',
          endDate: null,
          accountId: null,
          category: 'housing',
          active: true,
          remindDaysBefore: 2,
          createdAt: '',
        },
      ],
      records: [],
      settings: {},
    };
    const b = validateBackup(v1);
    expect(b.version).toBe(BACKUP_VERSION);
    expect(b.accounts[0].currency).toBe('MGA');
    expect(b.transactions[0].toAmount).toBeNull();
    expect(b.recurrings.map((r) => [r.rate, r.rateCurrency])).toEqual([
      [5000, 'MGA'],
      [null, null],
    ]);
  });
});
