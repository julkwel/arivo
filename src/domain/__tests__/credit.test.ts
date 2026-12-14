import { describe, expect, it } from 'vitest';
import {
  amortize,
  annuity,
  annuityBalance,
  bankGap,
  creditRecurring,
  creditState,
  deferralMonths,
  dueDate,
  earlyRepayment,
  prepaymentPenaltyOf,
  monthsBetween,
  paymentCount,
  paymentsMadeBy,
  payoff,
  realRate,
  simulate,
  suggestedPenalty,
  validateCredit,
  type Credit,
} from '../credit';

/** The user's MCB credit: 60 M, disbursed in June 2024, 52 payments of 1,35 M from June 2025. */
function mcb(p: Partial<Credit> = {}): Credit {
  return {
    id: 1,
    bank: 'MCB',
    principal: 60_000_000,
    currency: 'MGA',
    disbursementDate: '2024-06-02',
    firstPaymentDate: '2025-06-02',
    lastPaymentDate: '2029-09-02',
    monthlyPayment: 1_350_000,
    annualRate: null,
    deferralCapitalized: true,
    bankRemaining: null,
    bankRemainingDate: null,
    prepaymentPenalty: 5,
    recurringId: null,
    note: '',
    createdAt: '',
    ...p,
  };
}

const TODAY = '2026-12-14';

describe('credit dates', () => {
  it('counts the monthly payments, both ends included', () => {
    expect(paymentCount('2025-06-02', '2029-09-02')).toBe(52);
    expect(paymentCount('2025-06-02', '2025-06-02')).toBe(1);
  });

  it('counts the payments made by a date', () => {
    expect(paymentsMadeBy('2025-06-02', 52, '2025-06-01')).toBe(0);
    expect(paymentsMadeBy('2025-06-02', 52, '2025-06-02')).toBe(1);
    expect(paymentsMadeBy('2025-06-02', 52, '2026-12-01')).toBe(18);
    expect(paymentsMadeBy('2025-06-02', 52, TODAY)).toBe(19);
    expect(paymentsMadeBy('2025-06-02', 52, '2031-01-01')).toBe(52);
    // A 31st falls on the last day of shorter months, then back on the 31st.
    expect(dueDate('2025-01-31', 1)).toBe('2025-02-28');
    expect(dueDate('2025-01-31', 2)).toBe('2025-03-31');
  });

  it('measures the deferral up to one month before the first payment', () => {
    expect(deferralMonths('2024-06-02', '2025-06-02')).toBe(11);
    expect(deferralMonths('2025-05-02', '2025-06-02')).toBe(0);
    expect(monthsBetween('2025-01-01', '2025-01-16')).toBeCloseTo(15 / 31);
  });
});

describe('rate maths', () => {
  it('repays the capital with the annuity payment', () => {
    expect(annuity(1_200_000, 0, 12)).toBe(100_000);
    // 1 % a month over 12 months: the classic 88 848,79 per 1 M.
    expect(annuity(1_000_000, 0.01, 12)).toBeCloseTo(88_848.79, 1);
    expect(annuityBalance(1_000_000, 0.01, 12, 12)).toBe(0);
    expect(annuityBalance(1_200_000, 0, 12, 3)).toBe(900_000);
  });

  it('finds the real rate back from the payment (dichotomy)', () => {
    const rate = realRate(1_000_000, 88_849, 12);
    expect(rate?.annual).toBeCloseTo(12, 2);
    // The TAEG is actuarial: (1 + 1 %)^12 − 1.
    expect(rate?.apr).toBeCloseTo(12.68, 2);
    expect(realRate(1_200_000, 100_000, 12)?.annual).toBeCloseTo(0, 6);
    // The payments do not even repay the capital.
    expect(realRate(1_200_000, 99_999, 12)).toBeNull();
  });

  it('gives a lower rate when the deferral interest is in the capital', () => {
    const apart = realRate(60_000_000, 1_350_000, 52, 11, false)!;
    const capitalized = realRate(60_000_000, 1_350_000, 52, 11, true)!;
    expect(apart.annual).toBeCloseTo(7.32, 2);
    expect(capitalized.annual).toBeCloseTo(5.1, 2);
  });

  it('rounds every row and clears the balance with the last payment', () => {
    const rows = amortize(1_000_000, 0.01, 88_849, 12);
    expect(rows).toHaveLength(12);
    expect(rows[0]).toEqual({ index: 1, payment: 88_849, interest: 10_000, principal: 78_849, balance: 921_151 });
    expect(rows.at(-1)?.balance).toBe(0);
    expect(rows.reduce((s, r) => s + r.principal, 0)).toBe(1_000_000);
  });
});

describe('credit state', () => {
  it('tracks the MCB credit: payments made, capital, interest, what is left', () => {
    const s = creditState(mcb(), TODAY);
    expect(s).toMatchObject({ n: 52, deferral: 11, paid: 19, nextDueDate: '2027-01-02', done: false });
    expect(s.rate?.annual).toBeCloseTo(5.1, 2);
    // 11 months of interest added to the capital, repaid by the 52 payments.
    expect(s.base).toBe(60_000_000 + s.deferralInterest);
    expect(s.remaining).toBeGreaterThan(41_000_000);
    expect(s.remaining).toBeLessThan(42_000_000);
    expect(s.capitalRepaid).toBe(60_000_000 - s.remaining);
    expect(s.remainingToPay).toBe(33 * 1_350_000 - 3);
    expect(s.interestPaid + s.capitalRepaid).toBe(19 * 1_350_000);
    // Real cost: 52 × 1,35 M = 70,2 M paid for 60 M (rounding of the last payment).
    expect(s.totalPaid).toBe(70_199_997);
    expect(s.cost).toBe(10_199_997);
    expect(s.costRatio).toBeCloseTo(0.17, 4);
    expect(s.progress).toBeCloseTo(s.capitalRepaid / 60_000_000);
  });

  it('adds the deferral interest paid apart to the cost', () => {
    const s = creditState(mcb({ deferralCapitalized: false }), TODAY);
    expect(s.base).toBe(60_000_000);
    expect(s.deferralInterest).toBeGreaterThan(0);
    expect(s.totalPaid).toBe(70_199_997 + s.deferralInterest);
    expect(s.interestPaid + s.capitalRepaid).toBe(19 * 1_350_000 + s.deferralInterest);
  });

  it('is done after the last payment, untouched before the first one', () => {
    expect(creditState(mcb(), '2029-09-02')).toMatchObject({ done: true, remaining: 0, remainingToPay: 0, nextDueDate: null });
    const before = creditState(mcb(), '2025-01-01');
    expect(before).toMatchObject({ paid: 0, capitalRepaid: 0, interestPaid: 0, nextDueDate: '2025-06-02' });
    expect(before.remaining).toBe(before.base);
  });

  it('shows the fees hidden in the payment against the announced rate', () => {
    const s = creditState(mcb({ annualRate: 4, deferralCapitalized: false, disbursementDate: '2025-05-02' }), TODAY);
    expect(s.announcedPayment).toBe(Math.round(annuity(60_000_000, 4 / 1200, 52)));
    expect(s.feesPerMonth).toBe(1_350_000 - s.announcedPayment!);
    expect(creditState(mcb(), TODAY).feesPerMonth).toBeNull();
  });
});

describe('gap with the bank', () => {
  it('shows the MCB gap: even at 0 % the capital left would be above the bank figure', () => {
    const gap = bankGap(creditState(mcb({ bankRemaining: 36_000_000, bankRemainingDate: TODAY }), TODAY))!;
    expect(gap.paidAtDate).toBe(19);
    expect(gap.computed).toBeGreaterThan(41_000_000);
    expect(gap.gap).toBe(gap.computed - 36_000_000);
    expect(gap.zeroRateBalance).toBe(Math.round((60_000_000 * 33) / 52));
    expect(gap.impliedAnnualRate).toBeNull();
  });

  it('finds the rate that explains a bank figure, and the fees in the payment', () => {
    // Bank schedule at 3 %: its capital left after 19 payments, the rest of 1,35 M being insurance.
    const r = 3 / 1200;
    const bank = Math.round(annuityBalance(60_000_000, r, 52, 19));
    const credit = mcb({ disbursementDate: '2025-05-02', bankRemaining: bank, bankRemainingDate: TODAY });
    const gap = bankGap(creditState(credit, TODAY))!;
    expect(gap.impliedAnnualRate).toBeCloseTo(3, 3);
    expect(gap.impliedPayment).toBe(Math.round(annuity(60_000_000, r, 52)));
    expect(gap.impliedFeesPerMonth).toBe(1_350_000 - gap.impliedPayment!);
    expect(gap.gap).toBeGreaterThan(0);
  });

  it('needs a bank figure', () => {
    expect(bankGap(creditState(mcb(), TODAY))).toBeNull();
  });
});

describe('simulator', () => {
  it('gives the payment, the total cost and the table', () => {
    const s = simulate({ principal: 1_000_000, annualRate: 12, months: 12, deferral: 0, capitalized: true })!;
    expect(s.payment).toBe(88_849);
    expect(s.schedule).toHaveLength(12);
    expect(s.totalPaid).toBe(s.schedule.reduce((t, r) => t + r.payment, 0));
    expect(s.cost).toBe(s.totalPaid - 1_000_000);
    expect(s.apr).toBeCloseTo(12.68, 2);
  });

  it('handles a deferral, capitalized or paid apart', () => {
    const capitalized = simulate({ principal: 1_000_000, annualRate: 12, months: 12, deferral: 3, capitalized: true })!;
    expect(capitalized.base).toBe(1_030_301);
    const apart = simulate({ principal: 1_000_000, annualRate: 12, months: 12, deferral: 3, capitalized: false })!;
    expect(apart.base).toBe(1_000_000);
    expect(apart.deferralInterest).toBe(30_000);
    expect(apart.totalPaid).toBe(apart.schedule.reduce((t, r) => t + r.payment, 0) + 30_000);
    expect(simulate({ principal: 0, annualRate: 12, months: 12, deferral: 0, capitalized: true })).toBeNull();
  });

  it('works at 0 %', () => {
    const s = simulate({ principal: 1_200_000, annualRate: 0, months: 12, deferral: 0, capitalized: true })!;
    expect(s).toMatchObject({ payment: 100_000, cost: 0 });
  });
});

describe('early repayment', () => {
  const base = { balance: 1_000_000, r: 0.01, payment: 88_849, remainingPayments: 12, lump: 0, newPayment: 0, mode: 'shorter' as const };

  it('ends sooner with the same payment after a lump sum', () => {
    const res = earlyRepayment({ ...base, lump: 300_000 })!;
    expect(res.payment).toBe(88_849);
    expect(res.payments).toBe(9);
    expect(res.paymentsSaved).toBe(3);
    expect(res.interestSaved).toBe(res.interestBefore - res.interestAfter);
    expect(res.interestSaved).toBeGreaterThan(0);
  });

  it('pays less until the same end with the "lower" mode', () => {
    const res = earlyRepayment({ ...base, lump: 300_000, mode: 'lower' })!;
    expect(res.payments).toBe(12);
    expect(res.payment).toBe(Math.ceil(annuity(700_000, 0.01, 12)));
    // Keeping the duration saves less interest than shortening it.
    expect(res.interestSaved).toBeLessThan(earlyRepayment({ ...base, lump: 300_000 })!.interestSaved);
  });

  it('ends sooner with a higher payment', () => {
    const res = earlyRepayment({ ...base, newPayment: 120_000 })!;
    expect(res.payment).toBe(120_000);
    expect(res.payments).toBe(9);
    expect(res.interestSaved).toBeGreaterThan(0);
  });

  it('clears everything with a lump of the whole balance, refuses more', () => {
    expect(earlyRepayment({ ...base, lump: 1_000_000 })).toMatchObject({ payments: 0, interestAfter: 0, payment: 0 });
    expect(earlyRepayment({ ...base, lump: 1_000_001 })).toBeNull();
    expect(earlyRepayment(base)).toMatchObject({ interestSaved: 0, paymentsSaved: 0 });
  });

  it('charges the penalty on the lump and gives the net saving', () => {
    expect(prepaymentPenaltyOf(300_000, 5)).toBe(15_000);
    expect(prepaymentPenaltyOf(300_000, null)).toBe(0);
    expect(prepaymentPenaltyOf(333_333, 1.5)).toBe(5_000);
    const res = earlyRepayment({ ...base, lump: 300_000, penaltyRate: 5 })!;
    expect(res.penalty).toBe(15_000);
    expect(res.netSaved).toBe(res.interestSaved - 15_000);
    expect(earlyRepayment({ ...base, lump: 300_000 })!).toMatchObject({ penalty: 0, netSaved: res.interestSaved });
    // Clearing everything: the penalty is on the whole capital left.
    expect(earlyRepayment({ ...base, lump: 1_000_000, penaltyRate: 5 })).toMatchObject({ penalty: 50_000 });
    // A higher payment alone is not charged.
    expect(earlyRepayment({ ...base, newPayment: 120_000, penaltyRate: 5 })).toMatchObject({ penalty: 0 });
  });

  it('can cost more than it saves near the end', () => {
    // 2 payments left: little interest to save, 5 % of the lump is more.
    const res = earlyRepayment({ ...base, balance: 200_000, payment: 100_500, remainingPayments: 2, lump: 100_000, penaltyRate: 5 })!;
    expect(res.interestSaved).toBeLessThan(res.penalty);
    expect(res.netSaved).toBeLessThan(0);
  });

  it('on the MCB credit, 10 M ahead with 5 % stays worth it in both modes', () => {
    const s = creditState(mcb(), TODAY);
    const run = (mode: 'shorter' | 'lower') =>
      earlyRepayment({
        balance: s.remaining,
        r: s.rate!.monthly,
        payment: 1_350_000,
        remainingPayments: s.n - s.paid,
        lump: 10_000_000,
        newPayment: 0,
        mode,
        penaltyRate: 5,
      })!;
    expect(run('shorter').penalty).toBe(500_000);
    expect(run('shorter').netSaved).toBe(run('shorter').interestSaved - 500_000);
    expect(run('shorter').netSaved).toBeGreaterThan(0);
    expect(run('lower').netSaved).toBeGreaterThan(0);
    expect(run('lower').netSaved).toBeLessThan(run('shorter').netSaved);
  });
});

describe('paying the credit off today', () => {
  it('pays the capital left plus 5 % of it on the MCB credit', () => {
    const s = creditState(mcb(), TODAY);
    const p = payoff(s)!;
    expect(p.capital).toBe(s.remaining);
    expect(p.penalty).toBe(Math.round(s.remaining * 0.05));
    expect(p.total).toBe(s.remaining + p.penalty);
    // The interest left is what the remaining payments carry beyond the capital.
    expect(p.interestSaved).toBe(s.remainingToPay - s.remaining);
    expect(p.netSaved).toBe(p.interestSaved - p.penalty);
    expect(p.netSaved).toBeGreaterThan(0);
  });

  it("works from the bank's figure, without a penalty, and not once paid", () => {
    const s = creditState(mcb(), TODAY);
    expect(payoff(s, 36_000_000)).toMatchObject({ capital: 36_000_000, penalty: 1_800_000, total: 37_800_000 });
    expect(payoff(creditState(mcb({ prepaymentPenalty: null }), TODAY))).toMatchObject({ penalty: 0, total: s.remaining });
    expect(payoff(creditState(mcb(), '2029-09-02'))).toBeNull();
    expect(payoff(creditState(mcb({ monthlyPayment: 1_000 }), TODAY))).toBeNull();
  });

  it('is not worth it when little interest is left', () => {
    // 2 payments before the end: 5 % of the capital left is more than its interest.
    const p = payoff(creditState(mcb(), '2029-07-02'))!;
    expect(p.netSaved).toBeLessThan(0);
  });
});

describe('link with the recurring payments', () => {
  it('starts at the next due date and ends with the last payment', () => {
    expect(creditRecurring(mcb(), TODAY, 3, 'Crédit MCB')).toMatchObject({
      kind: 'expense',
      name: 'Crédit MCB',
      amount: 1_350_000,
      frequency: 'monthly',
      startDate: '2027-01-02',
      endDate: '2029-09-02',
      accountId: 3,
    });
    expect(creditRecurring(mcb(), '2025-01-01', null, 'x')?.startDate).toBe('2025-06-02');
    expect(creditRecurring(mcb(), '2029-09-02', null, 'x')).toBeNull();
  });
});

describe('credit validation', () => {
  const draft = () => {
    const { id: _id, createdAt: _c, ...d } = mcb();
    return d;
  };

  it('accepts the MCB credit', () => {
    expect(validateCredit(draft())).toBeNull();
  });

  it('reports the first problem', () => {
    expect(validateCredit({ ...draft(), bank: ' ' })).toBe('bankRequired');
    expect(validateCredit({ ...draft(), principal: 0 })).toBe('principalRequired');
    expect(validateCredit({ ...draft(), monthlyPayment: 0 })).toBe('paymentRequired');
    expect(validateCredit({ ...draft(), firstPaymentDate: '2024-06-02' })).toBe('firstBeforeDisbursement');
    expect(validateCredit({ ...draft(), lastPaymentDate: '2025-05-02' })).toBe('lastBeforeFirst');
    expect(validateCredit({ ...draft(), annualRate: -1 })).toBe('invalidRate');
    // 52 × 1 M does not repay 60 M.
    expect(validateCredit({ ...draft(), monthlyPayment: 1_000_000 })).toBe('paymentTooLow');
    expect(validateCredit({ ...draft(), bankRemaining: -5 })).toBe('invalidBankRemaining');
    expect(validateCredit({ ...draft(), bankRemainingDate: '2026-02-30' })).toBe('invalidDate');
    expect(validateCredit({ ...draft(), prepaymentPenalty: -1 })).toBe('invalidPenalty');
    expect(validateCredit({ ...draft(), prepaymentPenalty: Number.NaN })).toBe('invalidPenalty');
    expect(validateCredit({ ...draft(), prepaymentPenalty: 101 })).toBe('invalidPenalty');
    expect(validateCredit({ ...draft(), prepaymentPenalty: null })).toBeNull();
    expect(validateCredit({ ...draft(), prepaymentPenalty: 0 })).toBeNull();
  });

  it('proposes the penalty of known banks by name', () => {
    expect(suggestedPenalty('MCB')).toBe(5);
    expect(suggestedPenalty(' mcb Ivato ')).toBe(5);
    expect(suggestedPenalty('MCB-Madagascar')).toBe(5);
    expect(suggestedPenalty('BNI')).toBeNull();
    expect(suggestedPenalty('AMCBX')).toBeNull();
    expect(suggestedPenalty('')).toBeNull();
  });
});
