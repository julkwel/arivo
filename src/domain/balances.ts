import type { Fx } from './fx';
import type { Account, ISODate, Transaction } from './types';

type Movement = Pick<Transaction, 'type' | 'amount' | 'fee' | 'toAmount' | 'accountId' | 'toAccountId'>;

/** Amount credited to the destination of a transfer (in the destination currency). */
export const receivedAmount = (tx: Movement) => tx.toAmount ?? tx.amount;

/**
 * Effect of one transaction on one account's balance.
 * Income +amount, expense -amount, transfer: source -(amount+fee), destination +received amount.
 */
export function transactionEffect(tx: Movement, accountId: number): number {
  let delta = 0;
  if (tx.accountId === accountId) {
    if (tx.type === 'income') delta += tx.amount;
    else if (tx.type === 'expense') delta -= tx.amount;
    else delta -= tx.amount + tx.fee;
  }
  if (tx.type === 'transfer' && tx.toAccountId === accountId) delta += receivedAmount(tx);
  return delta;
}

/** Balance of every account (archived included), optionally only counting transactions up to `upTo`. */
export function accountBalances(accounts: Account[], transactions: Transaction[], upTo?: ISODate): Map<number, number> {
  const balances = new Map<number, number>();
  for (const a of accounts) balances.set(a.id, a.initialBalance);
  for (const tx of transactions) {
    if (upTo && tx.date > upTo) continue;
    if (balances.has(tx.accountId)) {
      balances.set(tx.accountId, balances.get(tx.accountId)! + transactionEffect(tx, tx.accountId));
    }
    if (tx.type === 'transfer' && tx.toAccountId != null && balances.has(tx.toAccountId)) {
      balances.set(tx.toAccountId, balances.get(tx.toAccountId)! + receivedAmount(tx));
    }
  }
  return balances;
}

/**
 * Balance of the account debited by `draft` once it is saved (replacing `existing` when
 * editing). Overdrafts are allowed: the caller warns when this is negative.
 */
export function balanceAfterSave(balances: Map<number, number>, draft: Movement, existing?: Movement): number {
  const id = draft.accountId;
  const before = (balances.get(id) ?? 0) - (existing ? transactionEffect(existing, id) : 0);
  return before + transactionEffect(draft, id);
}

export interface BalanceScope {
  /** Leave savings accounts out of the total. */
  excludeSavings: boolean;
}

/** Accounts that count in the total: not archived, and not savings when excluded. */
export function countedAccounts(accounts: Account[], scope: BalanceScope): Account[] {
  return accounts.filter((a) => !a.archived && !(scope.excludeSavings && a.type === 'savings'));
}

/** Sum of the counted accounts, converted to the main currency. */
export function totalBalance(accounts: Account[], balances: Map<number, number>, scope: BalanceScope, fx: Fx): number {
  return countedAccounts(accounts, scope).reduce((sum, a) => sum + fx.convert(balances.get(a.id) ?? 0, a.currency), 0);
}

/**
 * Transactions with amounts converted to the main currency, for totals that mix
 * accounts (income/expense of a period, analytics, history totals).
 */
export function inMainCurrency(transactions: Transaction[], accounts: Account[], fx: Fx): Transaction[] {
  const currency = new Map(accounts.map((a) => [a.id, a.currency]));
  return transactions.map((tx) => {
    const from = currency.get(tx.accountId) ?? fx.main;
    const to = tx.toAccountId != null ? (currency.get(tx.toAccountId) ?? fx.main) : fx.main;
    if (from === fx.main && to === fx.main) return tx;
    return {
      ...tx,
      amount: fx.convert(tx.amount, from),
      fee: fx.convert(tx.fee, from),
      toAmount: tx.toAmount == null ? null : fx.convert(tx.toAmount, to),
    };
  });
}

export interface PeriodTotals {
  income: number;
  /** Expenses including transfer fees. */
  expense: number;
  fees: number;
}

/**
 * Income and expenses between two dates (inclusive). Transfers are neither, only
 * their fees count as an expense.
 */
export function periodTotals(transactions: Transaction[], from: ISODate, to: ISODate): PeriodTotals {
  const totals: PeriodTotals = { income: 0, expense: 0, fees: 0 };
  for (const tx of transactions) {
    if (tx.date < from || tx.date > to) continue;
    if (tx.type === 'income') totals.income += tx.amount;
    else if (tx.type === 'expense') totals.expense += tx.amount;
    else totals.fees += tx.fee;
  }
  totals.expense += totals.fees;
  return totals;
}

export interface AccountShare {
  account: Account;
  /** In the account's currency. */
  balance: number;
  /** In the main currency. */
  mainBalance: number;
  /** Share of the positive total, 0..1. */
  share: number;
}

/** Distribution of the balance across counted accounts, largest first (compared in the main currency). */
export function accountDistribution(accounts: Account[], balances: Map<number, number>, scope: BalanceScope, fx: Fx): AccountShare[] {
  const rows = countedAccounts(accounts, scope).map((account) => {
    const balance = balances.get(account.id) ?? 0;
    return {
      account,
      balance,
      mainBalance: fx.convert(balance, account.currency),
    };
  });
  const positive = rows.reduce((s, r) => s + Math.max(0, r.mainBalance), 0);
  return rows
    .map((r) => ({
      ...r,
      share: positive > 0 ? Math.max(0, r.mainBalance) / positive : 0,
    }))
    .sort((a, b) => b.mainBalance - a.mainBalance);
}
