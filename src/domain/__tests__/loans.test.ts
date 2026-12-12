import { describe, expect, it } from 'vitest';
import {
  loanInterest,
  loanState,
  loanStates,
  parseRate,
  summarizeLoans,
  validateLoan,
  validateRepayment,
  type Loan,
  type LoanRepayment,
} from '../loans';

let nextId = 1;

function loan(p: Partial<Loan> = {}): Loan {
  return {
    id: nextId++,
    borrower: 'Rakoto',
    principal: 1_000_000,
    interestRate: 10,
    currency: 'MGA',
    startDate: '2026-10-01',
    dueDate: null,
    note: '',
    createdAt: '2026-10-01T00:00:00.000Z',
    ...p,
  };
}

function repayment(loanId: number, amount: number, date = '2026-11-01'): LoanRepayment {
  return { id: nextId++, loanId, amount, date, note: '', createdAt: '' };
}

const TODAY = '2026-12-12';

describe('loans', () => {
  it('computes simple interest on the capital', () => {
    expect(loanInterest(1_000_000, 10)).toBe(100_000);
    expect(loanInterest(1_000_000, 0)).toBe(0);
    expect(loanInterest(333_333, 12.5)).toBe(41_667); // 41 666,625 rounded
  });

  it('tracks repaid and remaining amounts as repayments come in', () => {
    const l = loan();
    const reps = [repayment(l.id, 300_000, '2026-10-15'), repayment(l.id, 200_000, '2026-11-15'), repayment(999, 50_000)];
    const s = loanState(l, reps, TODAY);
    expect(s).toMatchObject({ principal: 1_000_000, interest: 100_000, totalDue: 1_100_000, repaid: 500_000, remaining: 600_000 });
    expect(s.status).toBe('active');
    expect(s.progress).toBeCloseTo(500 / 1100);
    // Only this loan's repayments, newest first.
    expect(s.repayments.map((r) => r.date)).toEqual(['2026-11-15', '2026-10-15']);
  });

  it('is repaid when the total due is received, overdue after the deadline', () => {
    const l = loan({ dueDate: '2026-12-01' });
    expect(loanState(l, [repayment(l.id, 1_100_000)], TODAY)).toMatchObject({ status: 'repaid', remaining: 0, progress: 1 });
    expect(loanState(l, [repayment(l.id, 1_000_000)], TODAY)).toMatchObject({ status: 'overdue', remaining: 100_000 });
    expect(loanState(l, [], '2026-12-01').status).toBe('active');
  });

  it('sums every client and sorts overdue first, repaid last', () => {
    const a = loan({ borrower: 'Soa', principal: 500_000, interestRate: 20 });
    const b = loan({ borrower: 'Bema', principal: 200_000, interestRate: 0 });
    const c = loan({ borrower: 'Hery', principal: 100_000, interestRate: 10, dueDate: '2026-11-30' });
    const reps = [repayment(a.id, 100_000), repayment(b.id, 200_000), repayment(c.id, 10_000)];
    const states = loanStates([a, b, c], reps, TODAY);
    expect(states.map((s) => s.loan.borrower)).toEqual(['Hery', 'Soa', 'Bema']);
    expect(summarizeLoans(states)).toEqual({
      principal: 800_000,
      interest: 110_000,
      totalDue: 910_000,
      repaid: 310_000,
      remaining: 600_000,
      active: 1,
      overdue: 1,
      repaidCount: 1,
    });
    expect(summarizeLoans([])).toMatchObject({ principal: 0, remaining: 0 });
  });

  it('validates loans', () => {
    const d = { ...loan(), id: undefined };
    expect(validateLoan(d)).toBeNull();
    expect(validateLoan({ ...d, borrower: '  ' })).toBe('borrowerRequired');
    expect(validateLoan({ ...d, principal: 0 })).toBe('principalRequired');
    expect(validateLoan({ ...d, principal: 10.5 })).toBe('principalRequired');
    expect(validateLoan({ ...d, interestRate: -1 })).toBe('invalidRate');
    expect(validateLoan({ ...d, interestRate: Number.NaN })).toBe('invalidRate');
    expect(validateLoan({ ...d, startDate: '2026-02-30' })).toBe('invalidDate');
    expect(validateLoan({ ...d, dueDate: '2026-09-30' })).toBe('dueBeforeStart');
    // Editing: the total due cannot drop below what was already repaid.
    expect(validateLoan({ ...d, principal: 500_000 }, 600_000)).toBe('belowRepaid');
    expect(validateLoan({ ...d, principal: 500_000 }, 550_000)).toBeNull();
  });

  it('validates repayments against what is still owed', () => {
    const l = loan();
    const r = { loanId: l.id, amount: 100_000, date: '2026-11-01', note: '' };
    expect(validateRepayment(r, l, 600_000)).toBeNull();
    expect(validateRepayment({ ...r, amount: 600_000 }, l, 600_000)).toBeNull();
    expect(validateRepayment({ ...r, amount: 600_001 }, l, 600_000)).toBe('exceedsRemaining');
    expect(validateRepayment({ ...r, amount: 0 }, l, 600_000)).toBe('amountRequired');
    expect(validateRepayment({ ...r, amount: -5 }, l, 600_000)).toBe('amountRequired');
    expect(validateRepayment({ ...r, date: '2026-13-01' }, l, 600_000)).toBe('invalidDate');
    expect(validateRepayment({ ...r, date: '2026-09-30' }, l, 600_000)).toBe('beforeStart');
  });

  it('parses typed rates', () => {
    expect(parseRate('10')).toBe(10);
    expect(parseRate('12,5')).toBe(12.5);
    expect(parseRate(' 7.25 ')).toBe(7.25);
    expect(parseRate('')).toBe(0);
    expect(parseRate('-3')).toBeNull();
    expect(parseRate('abc')).toBeNull();
  });
});
