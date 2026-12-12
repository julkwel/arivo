import { isValidISODate } from './dates';
import type { Currency } from './money';
import type { ISODate } from './types';

/**
 * Money lent to someone (a client), repaid little by little. Loans are a separate ledger:
 * they do not move account balances.
 */
export interface Loan {
  id: number;
  /** Who borrowed. */
  borrower: string;
  /** Capital lent, integer in minor units of `currency`. */
  principal: number;
  /** Simple interest in percent of the capital, for the whole loan (10 = 10 %). */
  interestRate: number;
  currency: Currency;
  startDate: ISODate;
  /** Date by which everything should be repaid; null = no deadline. */
  dueDate: ISODate | null;
  note: string;
  createdAt: string;
}

export interface LoanRepayment {
  id: number;
  loanId: number;
  /** Integer in minor units of the loan's currency, > 0. */
  amount: number;
  date: ISODate;
  note: string;
  createdAt: string;
}

export type LoanDraft = Omit<Loan, 'id' | 'createdAt'>;
export type RepaymentDraft = Omit<LoanRepayment, 'id' | 'createdAt'>;

export type LoanStatus = 'active' | 'overdue' | 'repaid';

export interface LoanState {
  loan: Loan;
  principal: number;
  interest: number;
  /** principal + interest. */
  totalDue: number;
  repaid: number;
  /** Never below 0. */
  remaining: number;
  /** Share of the total already repaid, 0..1. */
  progress: number;
  status: LoanStatus;
  /** Repayments of this loan, newest first. */
  repayments: LoanRepayment[];
}

export interface LoansSummary {
  principal: number;
  interest: number;
  totalDue: number;
  repaid: number;
  remaining: number;
  active: number;
  overdue: number;
  repaidCount: number;
}

/** Simple interest on the capital, rounded to the minor unit. */
export function loanInterest(principal: number, interestRate: number): number {
  return Math.round((principal * interestRate) / 100);
}

export function loanState(loan: Loan, repayments: LoanRepayment[], today: ISODate): LoanState {
  const own = repayments.filter((r) => r.loanId === loan.id).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const interest = loanInterest(loan.principal, loan.interestRate);
  const totalDue = loan.principal + interest;
  const repaid = own.reduce((s, r) => s + r.amount, 0);
  const remaining = Math.max(0, totalDue - repaid);
  const status: LoanStatus = remaining === 0 ? 'repaid' : loan.dueDate && loan.dueDate < today ? 'overdue' : 'active';
  return {
    loan,
    principal: loan.principal,
    interest,
    totalDue,
    repaid,
    remaining,
    progress: totalDue > 0 ? Math.min(1, repaid / totalDue) : 0,
    status,
    repayments: own,
  };
}

const STATUS_ORDER: Record<LoanStatus, number> = { overdue: 0, active: 1, repaid: 2 };

/** Every loan with its state: overdue first, then active, then repaid; by borrower inside. */
export function loanStates(loans: Loan[], repayments: LoanRepayment[], today: ISODate): LoanState[] {
  return loans
    .map((l) => loanState(l, repayments, today))
    .sort(
      (a, b) =>
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        a.loan.borrower.localeCompare(b.loan.borrower, undefined, { sensitivity: 'base' }) ||
        a.loan.id - b.loan.id,
    );
}

export function summarizeLoans(states: LoanState[]): LoansSummary {
  const sum = (pick: (s: LoanState) => number) => states.reduce((t, s) => t + pick(s), 0);
  return {
    principal: sum((s) => s.principal),
    interest: sum((s) => s.interest),
    totalDue: sum((s) => s.totalDue),
    repaid: sum((s) => s.repaid),
    remaining: sum((s) => s.remaining),
    active: states.filter((s) => s.status === 'active').length,
    overdue: states.filter((s) => s.status === 'overdue').length,
    repaidCount: states.filter((s) => s.status === 'repaid').length,
  };
}

export type LoanError = 'borrowerRequired' | 'principalRequired' | 'invalidRate' | 'invalidDate' | 'dueBeforeStart' | 'belowRepaid';

/** Highest interest rate accepted, to catch typos (1000 instead of 10). */
export const MAX_INTEREST_RATE = 1000;

/**
 * First problem of a loan draft, or null. `alreadyRepaid` (when editing) forbids a total
 * due below what was already received.
 */
export function validateLoan(d: LoanDraft, alreadyRepaid = 0): LoanError | null {
  if (!d.borrower.trim()) return 'borrowerRequired';
  if (!Number.isSafeInteger(d.principal) || d.principal <= 0) return 'principalRequired';
  if (!Number.isFinite(d.interestRate) || d.interestRate < 0 || d.interestRate > MAX_INTEREST_RATE) return 'invalidRate';
  if (!isValidISODate(d.startDate) || (d.dueDate != null && !isValidISODate(d.dueDate))) return 'invalidDate';
  if (d.dueDate != null && d.dueDate < d.startDate) return 'dueBeforeStart';
  if (d.principal + loanInterest(d.principal, d.interestRate) < alreadyRepaid) return 'belowRepaid';
  return null;
}

export type RepaymentError = 'amountRequired' | 'exceedsRemaining' | 'invalidDate' | 'beforeStart';

/** First problem of a repayment, or null. `remaining` is what is still owed before it. */
export function validateRepayment(d: RepaymentDraft, loan: Loan, remaining: number): RepaymentError | null {
  if (!Number.isSafeInteger(d.amount) || d.amount <= 0) return 'amountRequired';
  if (d.amount > remaining) return 'exceedsRemaining';
  if (!isValidISODate(d.date)) return 'invalidDate';
  if (d.date < loan.startDate) return 'beforeStart';
  return null;
}

/** Parses a percentage typed with a comma or a dot ("12,5"); null when invalid or negative. */
export function parseRate(input: string): number | null {
  const s = input.replace(/\s/g, '').replace(',', '.');
  if (!s) return 0;
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return Number(s);
}
