import { describe, expect, it } from 'vitest';
import { accountBalances, accountDistribution, periodTotals, totalBalance } from '../balances';
import { normalizeTransaction, parseTransactionType, validateTransaction } from '../validation';
import { account, fx, tx } from './fixtures';

describe('balances', () => {
  const wallet = account({
    name: 'Cash',
    type: 'cash',
    initialBalance: 100000,
  });
  const bank = account({ name: 'Banque', initialBalance: 500000 });
  const savings = account({
    name: 'Épargne',
    type: 'savings',
    initialBalance: 1000000,
  });
  const old = account({
    name: 'Ancien',
    archived: true,
    initialBalance: 20000,
  });
  const accounts = [wallet, bank, savings, old];

  it('applies income, expense and transfers with fees', () => {
    const txs = [
      tx({ type: 'income', amount: 800000, accountId: bank.id }),
      tx({ type: 'expense', amount: 25000, accountId: wallet.id }),
      // 200 000 from bank to wallet with 1 500 fee: bank -201 500, wallet +200 000
      tx({
        type: 'transfer',
        amount: 200000,
        fee: 1500,
        accountId: bank.id,
        toAccountId: wallet.id,
      }),
    ];
    const b = accountBalances(accounts, txs);
    expect(b.get(bank.id)).toBe(500000 + 800000 - 201500);
    expect(b.get(wallet.id)).toBe(100000 - 25000 + 200000);
    expect(b.get(savings.id)).toBe(1000000);
  });

  it('a transfer only changes the total by its fee', () => {
    const before = totalBalance(accounts, accountBalances(accounts, []), { excludeSavings: false }, fx);
    const after = totalBalance(
      accounts,
      accountBalances(accounts, [
        tx({
          type: 'transfer',
          amount: 300000,
          fee: 2000,
          accountId: bank.id,
          toAccountId: savings.id,
        }),
      ]),
      { excludeSavings: false },
      fx,
    );
    expect(before - after).toBe(2000);
  });

  it('excludes archived accounts and optionally savings from the total', () => {
    const b = accountBalances(accounts, []);
    expect(totalBalance(accounts, b, { excludeSavings: false }, fx)).toBe(1600000);
    expect(totalBalance(accounts, b, { excludeSavings: true }, fx)).toBe(600000);
  });

  it('counts balances up to a date', () => {
    const txs = [
      tx({
        type: 'income',
        amount: 1000,
        accountId: bank.id,
        date: '2026-11-30',
      }),
      tx({
        type: 'income',
        amount: 2000,
        accountId: bank.id,
        date: '2026-12-01',
      }),
    ];
    expect(accountBalances(accounts, txs, '2026-11-30').get(bank.id)).toBe(501000);
  });

  it('editing or deleting a transaction is reflected (balances are derived)', () => {
    const t = tx({ type: 'expense', amount: 10000, accountId: wallet.id });
    expect(accountBalances(accounts, [t]).get(wallet.id)).toBe(90000);
    expect(accountBalances(accounts, [{ ...t, amount: 4000 }]).get(wallet.id)).toBe(96000);
    expect(accountBalances(accounts, [{ ...t, accountId: bank.id }]).get(wallet.id)).toBe(100000);
    expect(accountBalances(accounts, []).get(wallet.id)).toBe(100000);
  });

  it('month totals ignore transfers except their fees', () => {
    const txs = [
      tx({
        type: 'income',
        amount: 800000,
        accountId: bank.id,
        date: '2026-12-02',
      }),
      tx({
        type: 'expense',
        amount: 50000,
        accountId: bank.id,
        date: '2026-12-03',
      }),
      tx({
        type: 'transfer',
        amount: 300000,
        fee: 1000,
        accountId: bank.id,
        toAccountId: wallet.id,
        date: '2026-12-04',
      }),
      tx({
        type: 'expense',
        amount: 99999,
        accountId: bank.id,
        date: '2026-11-30',
      }),
    ];
    expect(periodTotals(txs, '2026-12-01', '2026-12-31')).toEqual({
      income: 800000,
      expense: 51000,
      fees: 1000,
    });
  });

  it('distributes the balance across accounts', () => {
    const b = accountBalances(accounts, [tx({ type: 'expense', amount: 200000, accountId: wallet.id })]);
    const d = accountDistribution(accounts, b, { excludeSavings: true }, fx);
    expect(d.map((r) => r.account.name)).toEqual(['Banque', 'Cash']);
    expect(d[0].share).toBe(1); // wallet is negative, so it has no share
    expect(d[1].balance).toBe(-100000);
  });
});

describe('transaction validation', () => {
  const base = {
    type: 'transfer' as const,
    amount: 1000,
    fee: 0,
    accountId: 1,
    toAccountId: 2,
    category: 'food',
    note: '  hello ',
    date: '2026-12-11',
    recurringId: null,
    toAmount: null,
    originalCurrency: null,
    originalAmount: null,
    rate: null,
    rateDate: null,
  };

  it('rejects invalid drafts', () => {
    expect(validateTransaction({ ...base, amount: 0 })).toBe('amountRequired');
    expect(validateTransaction({ ...base, toAccountId: null })).toBe('destinationRequired');
    expect(validateTransaction({ ...base, toAccountId: 1 })).toBe('sameAccount');
    expect(validateTransaction({ ...base, fee: -1 })).toBe('invalidFee');
    expect(validateTransaction({ ...base, date: '2026-02-30' })).toBe('invalidDate');
    expect(validateTransaction(base)).toBeNull();
  });

  it('normalizes fields per type', () => {
    expect(normalizeTransaction(base)).toMatchObject({
      category: null,
      note: 'hello',
      toAccountId: 2,
    });
    expect(normalizeTransaction({ ...base, type: 'expense', fee: 500 })).toMatchObject({
      fee: 0,
      toAccountId: null,
      category: 'food',
    });
  });
});

describe('type asked for in the route', () => {
  it('keeps the three known types and falls back to an expense', () => {
    expect(parseTransactionType('income')).toBe('income');
    expect(parseTransactionType('transfer')).toBe('transfer');
    expect(parseTransactionType('expense')).toBe('expense');
    expect(parseTransactionType(['income', 'transfer'])).toBe('income');
    expect(parseTransactionType(undefined)).toBe('expense');
    expect(parseTransactionType('')).toBe('expense');
    expect(parseTransactionType('foo')).toBe('expense');
    expect(parseTransactionType('INCOME')).toBe('expense');
  });
});
