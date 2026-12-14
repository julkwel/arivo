import { describe, expect, it } from 'vitest';
import { goalState, goalStates, reservedTotal, validateContribution, validateGoal, type Goal, type GoalContribution } from '../goals';

let nextId = 1;

const moto: Goal = {
  id: 1,
  name: 'Moto',
  targetAmount: 1950000,
  currency: 'MGA',
  startDate: '2026-12-15',
  targetDate: '2027-06-30',
  accountId: null,
  note: '',
  archived: false,
  createdAt: '2026-12-15T08:00:00Z',
};

const put = (amount: number, date: string, goalId = moto.id): GoalContribution => ({
  id: nextId++,
  goalId,
  amount,
  date,
  note: '',
  createdAt: '',
});

describe('goal formulas', () => {
  it('plans the motorbike: 198 days, 9 849 Ar/day, about 300 000 Ar/month', () => {
    const s = goalState(moto, [], '2026-12-15');
    expect(s.totalDays).toBe(198);
    expect(s.plannedDaily).toBe(9849);
    expect(s.plannedMonthly).toBe(299764);
    expect(s.elapsed).toBe(1);
    // Day one: today's share can still be set aside today.
    expect(s.status).toBe('onTrack');
    expect(goalState(moto, [], '2026-12-16').status).toBe('behind');
    // Nothing saved yet: no pace, no estimated date.
    expect(s.pace).toBe(0);
    expect(s.estimatedDate).toBeNull();
  });

  it('on 15/02/2027 with 500 000 Ar saved: 120 455 Ar behind, 10 741 Ar/day needed, reached around 17/08/2027', () => {
    const s = goalState(moto, [put(300000, '2027-01-02'), put(200000, '2027-02-15')], '2027-02-15');
    expect(s.saved).toBe(500000);
    expect(s.remaining).toBe(1450000);
    expect(s.elapsed).toBe(63);
    expect(s.expectedByToday).toBe(620455);
    expect(s.gap).toBe(-120455);
    expect(s.daysLeft).toBe(135);
    expect(s.requiredDaily).toBe(10741);
    expect(s.requiredMonthly).toBe(326922);
    expect(Math.round(s.pace!)).toBe(7937);
    expect(s.estimatedDate).toBe('2027-08-17');
    expect(s.progress).toBeCloseTo(500000 / 1950000);
    expect(s.status).toBe('behind');
    expect(s.contributions.map((c) => c.amount)).toEqual([200000, 300000]);
  });

  it('is on track when ahead of the planned pace', () => {
    const s = goalState(moto, [put(700000, '2027-02-01')], '2027-02-15');
    expect(s.gap).toBe(700000 - 620455);
    expect(s.status).toBe('onTrack');
  });

  it('counts withdrawals, never below zero', () => {
    const s = goalState(moto, [put(300000, '2027-01-02'), put(-100000, '2027-01-20')], '2027-02-15');
    expect(s.saved).toBe(200000);
    expect(goalState(moto, [put(-5000, '2027-01-20')], '2027-02-15').saved).toBe(0);
  });

  it('reached: surplus, nothing more required', () => {
    const s = goalState(moto, [put(2000000, '2027-03-01')], '2027-03-02');
    expect(s.status).toBe('reached');
    expect(s.remaining).toBe(0);
    expect(s.surplus).toBe(50000);
    expect(s.progress).toBe(1);
    expect(s.requiredDaily).toBe(0);
    expect(s.estimatedDate).toBeNull();
    // A price lowered under the amount saved also reaches the goal.
    expect(goalState({ ...moto, targetAmount: 400000 }, [put(500000, '2027-01-02')], '2027-02-15').status).toBe('reached');
  });

  it('target date today: everything left is due today', () => {
    const s = goalState(moto, [put(1000000, '2027-01-02')], '2027-06-30');
    expect(s.daysLeft).toBe(1);
    expect(s.requiredDaily).toBe(950000);
    expect(s.status).toBe('behind');
  });

  it('target date passed: overdue, all the rest required now, estimate kept', () => {
    const s = goalState(moto, [put(1000000, '2027-01-02')], '2027-07-10');
    expect(s.status).toBe('overdue');
    expect(s.daysLeft).toBe(0);
    expect(s.elapsed).toBe(198);
    expect(s.requiredDaily).toBe(950000);
    expect(s.requiredMonthly).toBe(950000);
    expect(s.estimatedDate).not.toBeNull();
  });

  it('before the start: nothing expected yet, no pace', () => {
    const s = goalState(moto, [], '2026-12-01');
    expect(s.elapsed).toBe(0);
    expect(s.expectedByToday).toBe(0);
    expect(s.pace).toBeNull();
    expect(s.status).toBe('onTrack');
  });

  it('sorts goals and sums the money set aside of active goals only', () => {
    const bike = { ...moto, id: 2, name: 'Vélo', targetAmount: 300000 };
    const old = { ...moto, id: 3, name: 'Téléphone', archived: true };
    const contributions = [put(500000, '2027-01-02', 1), put(300000, '2027-01-02', 2), put(900000, '2027-01-02', 3)];
    const states = goalStates([old, bike, moto], contributions, '2027-02-15');
    expect(states.map((s) => [s.goal.name, s.status])).toEqual([
      ['Moto', 'behind'],
      ['Vélo', 'reached'],
      ['Téléphone', 'onTrack'],
    ]);
    expect(reservedTotal(states)).toBe(800000);
  });
});

describe('goal validation', () => {
  const draft = { ...moto };

  it('checks name, amount and dates', () => {
    expect(validateGoal(draft)).toBeNull();
    expect(validateGoal({ ...draft, name: ' ' })).toBe('nameRequired');
    expect(validateGoal({ ...draft, targetAmount: 0 })).toBe('targetRequired');
    expect(validateGoal({ ...draft, targetAmount: 1.5 })).toBe('targetRequired');
    expect(validateGoal({ ...draft, targetDate: '2027-02-30' })).toBe('invalidDate');
    expect(validateGoal({ ...draft, targetDate: draft.startDate })).toBe('targetBeforeStart');
    expect(validateGoal({ ...draft, targetDate: '2026-12-01' })).toBe('targetBeforeStart');
  });

  it('checks contributions and withdrawals', () => {
    const c = { goalId: 1, amount: 100000, date: '2027-01-02', note: '' };
    expect(validateContribution(c, moto, 0)).toBeNull();
    expect(validateContribution({ ...c, amount: 0 }, moto, 0)).toBe('amountRequired');
    expect(validateContribution({ ...c, amount: -50000 }, moto, 50000)).toBeNull();
    expect(validateContribution({ ...c, amount: -50001 }, moto, 50000)).toBe('exceedsSaved');
    expect(validateContribution({ ...c, date: '2026-12-14' }, moto, 0)).toBe('beforeStart');
    expect(validateContribution({ ...c, date: 'x' }, moto, 0)).toBe('invalidDate');
  });
});
