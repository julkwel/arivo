import { addMonths, daysBetween, isValidISODate, parts } from './dates';
import type { Currency } from './money';
import type { ISODate, Recurring } from './types';

/**
 * Money the user borrowed from a bank and repays with a fixed monthly payment ("crédit").
 * Unlike `Loan` (money lent to clients), nothing is recorded per payment: every due date
 * passed counts as paid. A separate ledger: account balances are not touched.
 */
export interface Credit {
  id: number;
  bank: string;
  /** Capital received, integer in minor units of `currency`. */
  principal: number;
  currency: Currency;
  disbursementDate: ISODate;
  firstPaymentDate: ISODate;
  lastPaymentDate: ISODate;
  /** Fixed monthly payment, integer in minor units, > 0. */
  monthlyPayment: number;
  /** Nominal annual rate announced by the bank, in percent (8.5 = 8,5 %); null = unknown. */
  annualRate: number | null;
  /** Interest of the period before the first payment added to the capital (true) or paid apart. */
  deferralCapitalized: boolean;
  /** Remaining capital according to the bank, at `bankRemainingDate`; null = not given. */
  bankRemaining: number | null;
  bankRemainingDate: ISODate | null;
  /**
   * Early repayment penalty in percent of the capital repaid ahead (5 = 5 %); null = unknown.
   * Paying everything off, the penalty applies to the whole remaining capital.
   */
  prepaymentPenalty: number | null;
  /** Recurring payment created from this credit (its monthly payment as a due date), if any. */
  recurringId: number | null;
  note: string;
  createdAt: string;
}

export type CreditDraft = Omit<Credit, 'id' | 'createdAt'>;

// ---------------------------------------------------------------------------
// Rate maths (r = monthly rate, 0.01 = 1 % per month)

/** Fixed payment repaying `base` in `n` monthly payments at rate `r`. */
export function annuity(base: number, r: number, n: number): number {
  if (n <= 0) return base;
  return r === 0 ? base / n : (base * r) / (1 - (1 + r) ** -n);
}

/** Capital left after `k` of `n` annuity payments of `base` at rate `r`. */
export function annuityBalance(base: number, r: number, n: number, k: number): number {
  if (k >= n) return 0;
  if (r === 0) return (base * (n - k)) / n;
  return (base * ((1 + r) ** n - (1 + r) ** k)) / ((1 + r) ** n - 1);
}

/** Nominal annual rate in percent (12 × monthly). */
export const nominalAnnual = (r: number) => r * 1200;
/** Actuarial annual rate in percent, what a TAEG expresses: (1 + r)^12 − 1. */
export const actuarialAnnual = (r: number) => ((1 + r) ** 12 - 1) * 100;
/** Monthly rate of a nominal annual rate in percent. */
export const monthlyRate = (annualPercent: number) => annualPercent / 1200;

/** Highest monthly rate searched (50 % a month): beyond, the inputs are wrong. */
const MAX_MONTHLY_RATE = 0.5;

/**
 * Smallest r in [0, MAX_MONTHLY_RATE] where the increasing function `f` reaches `target`
 * (dichotomy); null when `target` is out of [f(0), f(max)].
 */
export function solveIncreasing(f: (r: number) => number, target: number): number | null {
  let lo = 0;
  let hi = MAX_MONTHLY_RATE;
  if (target < f(lo) - 1e-6 || target > f(hi) + 1e-6) return null;
  for (let i = 0; i < 200 && hi - lo > 1e-13; i++) {
    const mid = (lo + hi) / 2;
    if (f(mid) < target) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

// ---------------------------------------------------------------------------
// Dates

/** Number of monthly payments from the first to the last due date, both included. */
export function paymentCount(first: ISODate, last: ISODate): number {
  const [y1, m1] = parts(first);
  const [y2, m2] = parts(last);
  return y2 * 12 + m2 - (y1 * 12 + m1) + 1;
}

/** Months (with a fraction for the days left) from `a` to `b`; 0 when b is not later. */
export function monthsBetween(a: ISODate, b: ISODate): number {
  if (b <= a) return 0;
  const [ya, ma] = parts(a);
  const [yb, mb] = parts(b);
  let whole = yb * 12 + mb - (ya * 12 + ma);
  if (addMonths(a, whole) > b) whole--;
  const from = addMonths(a, whole);
  return whole + daysBetween(from, b) / daysBetween(from, addMonths(a, whole + 1));
}

/** Due date of payment `i` (0 = first), on the day of the first payment. */
export function dueDate(first: ISODate, i: number): ISODate {
  return addMonths(first, i, parts(first)[2]);
}

/** Due dates on or before `date`: the payments made by then. */
export function paymentsMadeBy(first: ISODate, n: number, date: ISODate): number {
  if (date < first) return 0;
  let k = Math.min(n, paymentCount(first, date));
  if (k > 0 && dueDate(first, k - 1) > date) k--;
  return k;
}

// ---------------------------------------------------------------------------
// Deferral: the period between the disbursement and one month before the first payment

/** Months of deferral: interest runs on the capital before the regular schedule starts. */
export function deferralMonths(disbursement: ISODate, first: ISODate): number {
  return monthsBetween(disbursement, addMonths(first, -1));
}

/** Interest of the deferral at monthly rate r on `principal`. */
export function deferralInterest(principal: number, r: number, months: number, capitalized: boolean): number {
  // Capitalized: compounded into the capital. Paid apart: simple interest, month after month.
  return capitalized ? principal * ((1 + r) ** months - 1) : principal * r * months;
}

// ---------------------------------------------------------------------------
// Real rate

export interface RealRate {
  /** Monthly rate where the payments exactly repay the capital (and the capitalized deferral). */
  monthly: number;
  /** Nominal annual rate in percent. */
  annual: number;
  /** Approximate TAEG in percent: actuarial rate of the real cash flows. */
  apr: number;
}

/**
 * Rate implied by the capital, the fixed payment and the number of payments, found by
 * dichotomy. With a capitalized deferral the capital grows first, so the rate is lower.
 * Null when the payments do not even repay the capital (or need more than 50 % a month).
 */
export function realRate(principal: number, payment: number, n: number, deferral = 0, capitalized = false): RealRate | null {
  if (principal <= 0 || payment <= 0 || n <= 0) return null;
  const base = (r: number) => (capitalized ? principal * (1 + r) ** deferral : principal);
  const monthly = solveIncreasing((r) => annuity(base(r), r, n), payment);
  if (monthly == null) return null;
  return { monthly, annual: nominalAnnual(monthly), apr: actuarialAnnual(monthly) };
}

// ---------------------------------------------------------------------------
// Amortization table

export interface ScheduleRow {
  /** 1-based payment number. */
  index: number;
  payment: number;
  interest: number;
  principal: number;
  /** Capital left after this payment. */
  balance: number;
}

/**
 * Rows of a fixed-payment schedule, rounded to the minor unit; the last payment clears
 * what is left. At most `maxRows` rows: the last one pays everything still due.
 */
export function amortize(base: number, r: number, payment: number, maxRows = 1200): ScheduleRow[] {
  const rows: ScheduleRow[] = [];
  let balance = Math.round(base);
  for (let i = 1; balance > 0 && i <= maxRows; i++) {
    const interest = Math.round(balance * r);
    const last = balance + interest <= payment || i === maxRows;
    const pay = last ? balance + interest : payment;
    const principal = pay - interest;
    balance -= principal;
    rows.push({ index: i, payment: pay, interest, principal, balance });
  }
  return rows;
}

// ---------------------------------------------------------------------------
// State of a credit at a date

export interface CreditState {
  credit: Credit;
  n: number;
  /** Months of deferral before the regular schedule. */
  deferral: number;
  /** Null when the payment cannot repay the capital: every figure below is then 0. */
  rate: RealRate | null;
  /** Interest of the deferral: in the capital when capitalized, paid apart otherwise. */
  deferralInterest: number;
  /** Capital at the start of the schedule (principal + capitalized deferral). */
  base: number;
  schedule: ScheduleRow[];
  paid: number;
  /** Capital of the principal repaid (capitalized interest is repaid first). */
  capitalRepaid: number;
  /** Interest paid so far, the deferral's included. */
  interestPaid: number;
  /** Capital left according to the real rate. */
  remaining: number;
  /** What is left to pay: the remaining payments. */
  remainingToPay: number;
  /** Capital repaid / principal, 0..1. */
  progress: number;
  totalPaid: number;
  /** totalPaid − principal. */
  cost: number;
  /** cost / principal, 0.12 = 12 %. */
  costRatio: number;
  /** Monthly payment the announced rate gives, null without one. */
  announcedPayment: number | null;
  /** Payment above what the announced rate needs: fees or insurance, per month. */
  feesPerMonth: number | null;
  nextDueDate: ISODate | null;
  done: boolean;
}

export function creditState(credit: Credit, today: ISODate): CreditState {
  const n = paymentCount(credit.firstPaymentDate, credit.lastPaymentDate);
  const deferral = deferralMonths(credit.disbursementDate, credit.firstPaymentDate);
  const cap = credit.deferralCapitalized;
  const rate = realRate(credit.principal, credit.monthlyPayment, n, deferral, cap);
  const r = rate?.monthly ?? 0;
  const dInterest = rate ? Math.round(deferralInterest(credit.principal, r, deferral, cap)) : 0;
  const base = credit.principal + (cap ? dInterest : 0);
  // n rows at the real rate: the last payment absorbs the rounding.
  const schedule = rate ? amortize(base, r, credit.monthlyPayment, n) : [];
  const paid = paymentsMadeBy(credit.firstPaymentDate, n, today);
  const done = rate != null && paid >= schedule.length;
  const remaining = !rate ? 0 : paid === 0 ? base : (schedule[paid - 1]?.balance ?? 0);
  const paidPayments = schedule.slice(0, paid).reduce((s, row) => s + row.payment, 0);
  const allPayments = schedule.reduce((s, row) => s + row.payment, 0);
  const apart = cap ? 0 : dInterest;
  // Paid apart, the deferral interest is due by the first payment.
  const paidSoFar = paidPayments + (paid > 0 ? apart : 0);
  const capitalRepaid = rate ? Math.max(0, Math.min(credit.principal, credit.principal - remaining)) : 0;
  const totalPaid = rate ? allPayments + apart : 0;
  const announced = credit.annualRate != null && credit.annualRate > 0 ? monthlyRate(credit.annualRate) : credit.annualRate === 0 ? 0 : null;
  const announcedBase =
    announced == null ? 0 : credit.principal + (cap ? deferralInterest(credit.principal, announced, deferral, true) : 0);
  const announcedPayment = announced == null ? null : Math.round(annuity(announcedBase, announced, n));
  return {
    credit,
    n,
    deferral,
    rate,
    deferralInterest: dInterest,
    base,
    schedule,
    paid,
    capitalRepaid,
    interestPaid: rate ? Math.max(0, paidSoFar - capitalRepaid) : 0,
    remaining,
    remainingToPay: rate ? allPayments - paidPayments + (paid > 0 ? 0 : apart) : 0,
    progress: rate ? capitalRepaid / credit.principal : 0,
    totalPaid,
    cost: rate ? totalPaid - credit.principal : 0,
    costRatio: rate ? (totalPaid - credit.principal) / credit.principal : 0,
    announcedPayment,
    feesPerMonth: announcedPayment == null ? null : credit.monthlyPayment - announcedPayment,
    nextDueDate: done || paid >= n ? null : dueDate(credit.firstPaymentDate, paid),
    done,
  };
}

// ---------------------------------------------------------------------------
// Gap with the bank's remaining capital

export interface BankGap {
  /** Payments made at the bank's date. */
  paidAtDate: number;
  /** Capital left by the real rate at the bank's date. */
  computed: number;
  bank: number;
  /** computed − bank: > 0 when the bank counts less than the calculation. */
  gap: number;
  /** Annual rate (percent) for which the schedule leaves the bank's figure; null when none does. */
  impliedAnnualRate: number | null;
  /** Payment that rate needs; the rest of the real payment would be fees or insurance. */
  impliedPayment: number | null;
  /** monthlyPayment − impliedPayment (negative: the payment would not cover that rate). */
  impliedFeesPerMonth: number | null;
  /** Capital left even at 0 %: the bank counting less means more capital was repaid. */
  zeroRateBalance: number;
}

/** Null when the credit has no bank figure, or no real rate to compare with. */
export function bankGap(state: CreditState): BankGap | null {
  const { credit, n, deferral, rate, schedule } = state;
  if (credit.bankRemaining == null || !rate) return null;
  const date = credit.bankRemainingDate ?? credit.disbursementDate;
  const k = paymentsMadeBy(credit.firstPaymentDate, n, date);
  const computed = k === 0 ? state.base : (schedule[k - 1]?.balance ?? 0);
  const cap = credit.deferralCapitalized;
  const base = (r: number) => (cap ? credit.principal * (1 + r) ** deferral : credit.principal);
  const balanceAt = (r: number) => annuityBalance(base(r), r, n, k);
  // The capital left after k payments grows with the rate: one rate at most gives the bank's figure.
  const implied = k > 0 && k < n ? solveIncreasing(balanceAt, credit.bankRemaining) : null;
  const impliedPayment = implied == null ? null : Math.round(annuity(base(implied), implied, n));
  return {
    paidAtDate: k,
    computed,
    bank: credit.bankRemaining,
    gap: computed - credit.bankRemaining,
    impliedAnnualRate: implied == null ? null : nominalAnnual(implied),
    impliedPayment,
    impliedFeesPerMonth: impliedPayment == null ? null : credit.monthlyPayment - impliedPayment,
    zeroRateBalance: Math.round(annuityBalance(credit.principal, 0, n, k)),
  };
}

// ---------------------------------------------------------------------------
// Simulator (no credit saved)

export interface SimulationInput {
  principal: number;
  /** Nominal annual rate in percent. */
  annualRate: number;
  /** Number of monthly payments. */
  months: number;
  /** Whole months of deferral before the first payment. */
  deferral: number;
  capitalized: boolean;
}

export interface Simulation {
  payment: number;
  deferralInterest: number;
  base: number;
  schedule: ScheduleRow[];
  totalPaid: number;
  cost: number;
  costRatio: number;
  apr: number;
}

export function simulate(input: SimulationInput): Simulation | null {
  const { principal, annualRate, months, deferral, capitalized } = input;
  if (!(principal > 0) || !(months > 0) || !(annualRate >= 0) || !(deferral >= 0)) return null;
  const r = monthlyRate(annualRate);
  const dInterest = Math.round(deferralInterest(principal, r, deferral, capitalized));
  const base = principal + (capitalized ? dInterest : 0);
  const payment = Math.ceil(annuity(base, r, months));
  const schedule = amortize(base, r, payment, months);
  const totalPaid = schedule.reduce((s, row) => s + row.payment, 0) + (capitalized ? 0 : dInterest);
  return {
    payment,
    deferralInterest: dInterest,
    base,
    schedule,
    totalPaid,
    cost: totalPaid - principal,
    costRatio: (totalPaid - principal) / principal,
    apr: actuarialAnnual(r),
  };
}

// ---------------------------------------------------------------------------
// Early repayment

export type EarlyMode = 'shorter' | 'lower';

export interface EarlyInput {
  /** Capital left now. */
  balance: number;
  /** Monthly rate. */
  r: number;
  payment: number;
  /** Payments left in the current schedule. */
  remainingPayments: number;
  /** One-off amount paid now (0 = none). */
  lump: number;
  /** New monthly payment (0 or the current one = unchanged). */
  newPayment: number;
  /** After a lump: keep the payment and end sooner, or keep the end and pay less. */
  mode: EarlyMode;
  /** Penalty in percent of the lump (the capital repaid ahead); null or 0 = none counted. */
  penaltyRate?: number | null;
}

export interface EarlyResult {
  /** Interest of the remaining schedule without, then with the early repayment. */
  interestBefore: number;
  interestAfter: number;
  interestSaved: number;
  /** Payments left after the early repayment. */
  payments: number;
  /** Payments no longer due. */
  paymentsSaved: number;
  /** Monthly payment from now on. */
  payment: number;
  /** Penalty the bank charges on the lump: rate × lump (rate × capital left when it clears it). */
  penalty: number;
  /** interestSaved − penalty: what the early repayment really brings. */
  netSaved: number;
}

/** Penalty on capital repaid ahead, rounded to the minor unit. */
export const prepaymentPenaltyOf = (amount: number, ratePercent: number | null | undefined) =>
  ratePercent ? Math.round((amount * ratePercent) / 100) : 0;

const interestOf = (rows: ScheduleRow[]) => rows.reduce((s, row) => s + row.interest, 0);

export function earlyRepayment(input: EarlyInput): EarlyResult | null {
  const { balance, r, payment, remainingPayments, mode } = input;
  const lump = Math.max(0, Math.round(input.lump || 0));
  if (balance <= 0 || remainingPayments <= 0 || lump > balance) return null;
  const before = amortize(balance, r, payment, remainingPayments);
  const left = balance - lump;
  const higher = input.newPayment > payment ? Math.round(input.newPayment) : 0;
  let after: ScheduleRow[];
  let newPayment: number;
  if (left === 0) {
    after = [];
    newPayment = 0;
  } else if (higher) {
    // A higher payment always ends sooner.
    newPayment = higher;
    after = amortize(left, r, higher, remainingPayments);
  } else if (mode === 'lower') {
    newPayment = Math.ceil(annuity(left, r, remainingPayments));
    after = amortize(left, r, newPayment, remainingPayments);
  } else {
    newPayment = payment;
    after = amortize(left, r, payment, remainingPayments);
  }
  const interestBefore = interestOf(before);
  const interestAfter = interestOf(after);
  // A higher monthly payment is not charged: only the capital paid ahead at once is.
  const penalty = prepaymentPenaltyOf(lump, input.penaltyRate);
  return {
    interestBefore,
    interestAfter,
    interestSaved: interestBefore - interestAfter,
    payments: after.length,
    paymentsSaved: before.length - after.length,
    payment: newPayment,
    penalty,
    netSaved: interestBefore - interestAfter - penalty,
  };
}

export interface Payoff {
  /** Capital left, what clears the credit before the penalty. */
  capital: number;
  /** Penalty on the whole capital left. */
  penalty: number;
  /** capital + penalty: what to pay the bank today. */
  total: number;
  /** Interest of the payments left, no longer due. */
  interestSaved: number;
  /** interestSaved − penalty. */
  netSaved: number;
}

/**
 * Paying the whole credit off today: the capital left (the calculated one, or `capital` such
 * as the bank's figure) plus the penalty on it. Null when nothing is left or there is no rate.
 */
export function payoff(state: CreditState, capital = state.remaining): Payoff | null {
  if (!state.rate || state.done || capital <= 0) return null;
  const penalty = prepaymentPenaltyOf(capital, state.credit.prepaymentPenalty);
  const interestSaved = interestOf(state.schedule.slice(state.paid));
  return { capital, penalty, total: capital + penalty, interestSaved, netSaved: interestSaved - penalty };
}

// ---------------------------------------------------------------------------
// Link with the recurring payments

/**
 * Recurring expense for the payments still to come: the monthly payment from the next due
 * date to the last one, so it shows in the schedule and the forecast. Null when nothing is due.
 */
export function creditRecurring(
  credit: Credit,
  today: ISODate,
  accountId: number | null,
  name: string,
): Omit<Recurring, 'id' | 'createdAt'> | null {
  const n = paymentCount(credit.firstPaymentDate, credit.lastPaymentDate);
  const paid = paymentsMadeBy(credit.firstPaymentDate, n, today);
  if (paid >= n) return null;
  return {
    kind: 'expense',
    name,
    amount: credit.monthlyPayment,
    currency: credit.currency,
    rate: null,
    rateCurrency: null,
    frequency: 'monthly',
    startDate: dueDate(credit.firstPaymentDate, paid),
    endDate: credit.lastPaymentDate,
    accountId,
    toAccountId: null,
    category: 'bills',
    active: true,
    remindDaysBefore: 2,
  };
}

// ---------------------------------------------------------------------------
// Validation

export type CreditError =
  | 'bankRequired'
  | 'principalRequired'
  | 'paymentRequired'
  | 'invalidDate'
  | 'firstBeforeDisbursement'
  | 'lastBeforeFirst'
  | 'paymentTooLow'
  | 'invalidRate'
  | 'invalidBankRemaining'
  | 'invalidPenalty';

const isPenalty = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;

/** Early repayment penalties of known banks, in percent of the capital repaid ahead. */
const BANK_PENALTIES: Record<string, number> = { MCB: 5 };

/** Penalty proposed for a bank by its name ("MCB", "mcb Ivato" → 5), null when unknown. */
export function suggestedPenalty(bank: string): number | null {
  const words = bank.toUpperCase().split(/[^A-Z0-9]+/);
  const known = Object.keys(BANK_PENALTIES).find((b) => words.includes(b));
  return known ? BANK_PENALTIES[known] : null;
}

/** Longest schedule accepted: 50 years of monthly payments. */
export const MAX_PAYMENTS = 600;

export function validateCredit(d: CreditDraft): CreditError | null {
  if (!d.bank.trim()) return 'bankRequired';
  if (!Number.isSafeInteger(d.principal) || d.principal <= 0) return 'principalRequired';
  if (!Number.isSafeInteger(d.monthlyPayment) || d.monthlyPayment <= 0) return 'paymentRequired';
  for (const date of [d.disbursementDate, d.firstPaymentDate, d.lastPaymentDate]) if (!isValidISODate(date)) return 'invalidDate';
  if (d.bankRemainingDate != null && !isValidISODate(d.bankRemainingDate)) return 'invalidDate';
  if (d.firstPaymentDate <= d.disbursementDate) return 'firstBeforeDisbursement';
  const n = paymentCount(d.firstPaymentDate, d.lastPaymentDate);
  if (d.lastPaymentDate < d.firstPaymentDate || n > MAX_PAYMENTS) return 'lastBeforeFirst';
  if (d.annualRate != null && (!Number.isFinite(d.annualRate) || d.annualRate < 0 || d.annualRate > 100)) return 'invalidRate';
  if (!realRate(d.principal, d.monthlyPayment, n, deferralMonths(d.disbursementDate, d.firstPaymentDate), d.deferralCapitalized)) {
    return 'paymentTooLow';
  }
  if (d.bankRemaining != null && (!Number.isSafeInteger(d.bankRemaining) || d.bankRemaining < 0)) return 'invalidBankRemaining';
  if (d.prepaymentPenalty != null && !isPenalty(d.prepaymentPenalty)) return 'invalidPenalty';
  return null;
}
