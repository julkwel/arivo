import { addDays, daysBetween, isValidISODate } from './dates';
import type { Currency } from './money';
import type { ISODate } from './types';

/**
 * Something to save for (a motorbike, school fees) by a date. Like loans, goals are a
 * separate ledger: a contribution only says "this much is set aside", it moves no balance.
 */
export interface Goal {
  id: number;
  name: string;
  /** Price to reach, integer in minor units of `currency` (Ariary only for now). */
  targetAmount: number;
  currency: Currency;
  /** Start of the plan (creation day by default). */
  startDate: ISODate;
  /** Date by which the amount should be saved, after `startDate`. */
  targetDate: ISODate;
  /** Account where the money is kept, if any. */
  accountId: number | null;
  note: string;
  /** Bought (or given up): hidden from the active goals and from the money set aside. */
  archived: boolean;
  createdAt: string;
}

export interface GoalContribution {
  id: number;
  goalId: number;
  /** > 0 money set aside, < 0 money taken back. Minor units of the goal's currency. */
  amount: number;
  date: ISODate;
  note: string;
  createdAt: string;
}

export type GoalDraft = Omit<Goal, 'id' | 'createdAt'>;
export type ContributionDraft = Omit<GoalContribution, 'id' | 'createdAt'>;

export type GoalStatus = 'reached' | 'overdue' | 'behind' | 'onTrack';

/** Average month length in days (365.25 / 12). */
export const DAYS_PER_MONTH = 30.4375;

export interface GoalState {
  goal: Goal;
  /** Contributions minus withdrawals, never below 0. */
  saved: number;
  /** What is still to save, never below 0. */
  remaining: number;
  /** Above the target once reached, else 0. */
  surplus: number;
  /** Share of the target saved, 0..1. */
  progress: number;
  /** Days of the plan, start and target date included. */
  totalDays: number;
  /** Days of the plan already gone, today included (0 before the start). */
  elapsed: number;
  /** Days left until the target date (at least 1 up to it), 0 once it has passed. */
  daysLeft: number;
  /** Planned pace at the start: target spread over the whole plan. */
  plannedDaily: number;
  plannedMonthly: number;
  /** What should be saved by today to keep the planned pace. */
  expectedByToday: number;
  /** saved − expectedByToday: > 0 ahead, < 0 behind. */
  gap: number;
  /** To save from now on to reach the target on time; everything left once the date has passed. */
  requiredDaily: number;
  requiredMonthly: number;
  /** Actual pace since the start, per day; null before any day has gone. */
  pace: number | null;
  /** When the target is reached at the actual pace; null without a positive pace (or once reached). */
  estimatedDate: ISODate | null;
  status: GoalStatus;
  /** Contributions of this goal, newest first. */
  contributions: GoalContribution[];
}

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

/** Amounts are integers in minor units, rounded up so that the plan never asks for too little. */
export function goalState(goal: Goal, contributions: GoalContribution[], today: ISODate): GoalState {
  const own = contributions.filter((c) => c.goalId === goal.id).sort((a, b) => b.date.localeCompare(a.date) || b.id - a.id);
  const target = goal.targetAmount;
  const saved = Math.max(0, own.reduce((s, c) => s + c.amount, 0));
  const remaining = Math.max(0, target - saved);
  const totalDays = daysBetween(goal.startDate, goal.targetDate) + 1;
  const elapsed = clamp(daysBetween(goal.startDate, today) + 1, 0, totalDays);
  const passed = today > goal.targetDate;
  const daysLeft = passed ? 0 : Math.max(1, daysBetween(today, goal.targetDate));
  const expectedByToday = Math.round((target * elapsed) / totalDays);
  const pace = elapsed > 0 ? saved / elapsed : null;
  const plannedDaily = Math.ceil(target / totalDays);
  // Today's share can still be set aside today: behind only beyond it.
  const behind = saved < expectedByToday - plannedDaily;
  const status: GoalStatus = saved >= target ? 'reached' : passed ? 'overdue' : behind ? 'behind' : 'onTrack';
  return {
    goal,
    saved,
    remaining,
    surplus: Math.max(0, saved - target),
    progress: target > 0 ? Math.min(1, saved / target) : 0,
    totalDays,
    elapsed,
    daysLeft,
    plannedDaily,
    plannedMonthly: Math.ceil((target * DAYS_PER_MONTH) / totalDays),
    expectedByToday,
    gap: saved - expectedByToday,
    requiredDaily: passed ? remaining : Math.ceil(remaining / daysLeft),
    requiredMonthly: passed ? remaining : Math.ceil((remaining * DAYS_PER_MONTH) / daysLeft),
    pace,
    estimatedDate: remaining > 0 && pace && pace > 0 ? addDays(today, Math.ceil(remaining / pace)) : null,
    status,
    contributions: own,
  };
}

const STATUS_ORDER: Record<GoalStatus, number> = { overdue: 0, behind: 1, onTrack: 2, reached: 3 };

/** Active goals first (overdue, behind, on track, reached; then by target date), archived ones last. */
export function goalStates(goals: Goal[], contributions: GoalContribution[], today: ISODate): GoalState[] {
  return goals
    .map((g) => goalState(g, contributions, today))
    .sort(
      (a, b) =>
        Number(a.goal.archived) - Number(b.goal.archived) ||
        STATUS_ORDER[a.status] - STATUS_ORDER[b.status] ||
        a.goal.targetDate.localeCompare(b.goal.targetDate) ||
        a.goal.id - b.goal.id,
    );
}

/** Money set aside for the goals not archived yet. */
export function reservedTotal(states: GoalState[]): number {
  return states.filter((s) => !s.goal.archived).reduce((t, s) => t + s.saved, 0);
}

export type GoalError = 'nameRequired' | 'targetRequired' | 'invalidDate' | 'targetBeforeStart';

/** First problem of a goal draft, or null. A price below what is already saved is allowed (the goal is reached). */
export function validateGoal(d: GoalDraft): GoalError | null {
  if (!d.name.trim()) return 'nameRequired';
  if (!Number.isSafeInteger(d.targetAmount) || d.targetAmount <= 0) return 'targetRequired';
  if (!isValidISODate(d.startDate) || !isValidISODate(d.targetDate)) return 'invalidDate';
  if (d.targetDate <= d.startDate) return 'targetBeforeStart';
  return null;
}

export type ContributionError = 'amountRequired' | 'exceedsSaved' | 'invalidDate' | 'beforeStart';

/** First problem of a contribution, or null. `saved` is what the goal holds before it. */
export function validateContribution(d: ContributionDraft, goal: Goal, saved: number): ContributionError | null {
  if (!Number.isSafeInteger(d.amount) || d.amount === 0) return 'amountRequired';
  if (saved + d.amount < 0) return 'exceedsSaved';
  if (!isValidISODate(d.date)) return 'invalidDate';
  if (d.date < goal.startDate) return 'beforeStart';
  return null;
}
