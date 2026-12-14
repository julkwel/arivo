import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { validateBackup } from '../../domain/exchange';
import type { GoalDraft } from '../../domain/goals';
import {
  deleteAccount,
  deleteContribution,
  deleteGoal,
  exportBackup,
  GoalOverdrawnError,
  insertAccount,
  insertContribution,
  insertGoal,
  loadSnapshot,
  restoreBackup,
  setGoalArchived,
  updateGoal,
} from '../repository';
import { MIGRATIONS, migrate } from '../schema';
import { adapter, memoryDb } from './sqlite';

const MOTO: GoalDraft = {
  name: ' Moto ',
  targetAmount: 1950000,
  currency: 'MGA',
  startDate: '2026-12-15',
  targetDate: '2027-06-30',
  accountId: null,
  note: '',
  archived: false,
};

async function setup() {
  const { raw, db } = await memoryDb();
  const savings = await insertAccount(db, { name: 'Épargne', type: 'savings', color: '#000', currency: 'MGA', initialBalance: 0 });
  const goal = await insertGoal(db, { ...MOTO, accountId: savings });
  return { raw, db, savings, goal };
}

describe('savings goals in the database', () => {
  it('stores goals and contributions without touching accounts', async () => {
    const { db, savings, goal } = await setup();
    await insertContribution(db, { goalId: goal, amount: 300000, date: '2027-01-02', note: 'Prime' });
    await insertContribution(db, { goalId: goal, amount: -100000, date: '2027-01-20', note: '' });
    const s = await loadSnapshot(db);
    expect(s.goals).toEqual([expect.objectContaining({ name: 'Moto', targetAmount: 1950000, accountId: savings, archived: false })]);
    expect(s.goalContributions.map((c) => [c.amount, c.date, c.note])).toEqual([
      [-100000, '2027-01-20', ''],
      [300000, '2027-01-02', 'Prime'],
    ]);
    expect(s.transactions).toEqual([]);

    await updateGoal(db, goal, { ...MOTO, targetAmount: 2100000, targetDate: '2027-08-31' });
    await setGoalArchived(db, goal, true);
    expect((await loadSnapshot(db)).goals[0]).toMatchObject({ targetAmount: 2100000, targetDate: '2027-08-31', archived: true });
  });

  it('never takes back more than saved, even when deleting', async () => {
    const { db, goal } = await setup();
    const first = await insertContribution(db, { goalId: goal, amount: 200000, date: '2027-01-02', note: '' });
    await expect(insertContribution(db, { goalId: goal, amount: -200001, date: '2027-01-03', note: '' })).rejects.toBeInstanceOf(
      GoalOverdrawnError,
    );
    await insertContribution(db, { goalId: goal, amount: -150000, date: '2027-01-03', note: '' });
    // Deleting the deposit would leave -150 000.
    await expect(deleteContribution(db, first)).rejects.toBeInstanceOf(GoalOverdrawnError);
    expect((await loadSnapshot(db)).goalContributions).toHaveLength(2);
  });

  it('deletes contributions with their goal; deleting the account only unlinks it', async () => {
    const { raw, db, savings, goal } = await setup();
    await insertContribution(db, { goalId: goal, amount: 200000, date: '2027-01-02', note: '' });
    raw.exec('PRAGMA foreign_keys = ON');
    await deleteAccount(db, savings);
    expect((await loadSnapshot(db)).goals[0].accountId).toBeNull();
    await deleteGoal(db, goal);
    expect(raw.prepare('SELECT COUNT(*) AS n FROM goal_contributions').get()).toEqual({ n: 0 });
  });

  it('round-trips goals through a backup and restores older files without goals', async () => {
    const { db, goal } = await setup();
    await insertContribution(db, { goalId: goal, amount: 500000, date: '2027-02-15', note: '' });
    const backup = validateBackup(JSON.parse(JSON.stringify(await exportBackup(db))));
    const other = await memoryDb();
    await restoreBackup(other.db, backup);
    const a = await loadSnapshot(db);
    const b = await loadSnapshot(other.db);
    expect(b.goals).toEqual(a.goals);
    expect(b.goalContributions).toEqual(a.goalContributions);
    expect(() => validateBackup({ ...backup, goals: [] })).toThrow(/unknown goal/);
    expect(() => validateBackup({ ...backup, goals: [{ ...backup.goals[0], targetDate: '2026-12-01' }] })).toThrow(/invalid goal/);

    // A v7 file has no goals: restoring it leaves none.
    const { goals: _g, goalContributions: _c, ...v7 } = { ...backup, version: 7 };
    await restoreBackup(other.db, validateBackup(JSON.parse(JSON.stringify(v7))));
    expect((await loadSnapshot(other.db)).goals).toEqual([]);
  });
});

describe('migration v9', () => {
  it('adds goals without touching existing data', async () => {
    const raw = new DatabaseSync(':memory:');
    for (let v = 0; v < 8; v++) raw.exec(MIGRATIONS[v]);
    raw.exec(`
      PRAGMA user_version = 8;
      INSERT INTO accounts (id, name, type, color, initial_balance, created_at) VALUES (1, 'MVola', 'mobile', '#000', 0, '2026-12-01T00:00:00Z');
      INSERT INTO recurrings (id, kind, name, amount, currency, frequency, start_date, account_id, category, created_at)
        VALUES (1, 'income', 'Salaire', 400000, 'MGA', 'monthly', '2026-12-30', 1, 'salary', '2026-12-01T00:00:00Z');
    `);
    await migrate(adapter(raw));
    expect(raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: MIGRATIONS.length });
    expect(raw.prepare('SELECT id, kind, name FROM recurrings').all()).toEqual([{ id: 1, kind: 'income', name: 'Salaire' }]);
    raw.exec("INSERT INTO goals (name, target_amount, start_date, target_date, created_at) VALUES ('Moto', 1950000, '2026-12-15', '2027-06-30', '')");
    expect(raw.prepare('SELECT currency, archived, note FROM goals').get()).toEqual({ currency: 'MGA', archived: 0, note: '' });
    expect(() =>
      raw.exec("INSERT INTO goals (name, target_amount, start_date, target_date, created_at) VALUES ('X', 0, '2026-12-15', '2027-06-30', '')"),
    ).toThrow(/CHECK/);
    expect(() =>
      raw.exec("INSERT INTO goals (name, target_amount, start_date, target_date, created_at) VALUES ('X', 5, '2026-12-15', '2026-12-15', '')"),
    ).toThrow(/CHECK/);
    expect(() => raw.exec("INSERT INTO goal_contributions (goal_id, amount, date, created_at) VALUES (1, 0, '2027-01-01', '')")).toThrow(/CHECK/);
  });
});
