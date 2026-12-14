import { describe, expect, it } from 'vitest';
import { eraseAllData, insertAccount, insertContribution, insertGoal, setSetting } from '../repository';
import { memoryDb } from './sqlite';

describe('eraseAllData', () => {
  it("deletes every table holding the user's data, keeps the downloaded rates", async () => {
    const { raw, db } = await memoryDb();
    await insertAccount(db, { name: 'Principal', type: 'bank', color: '#000', currency: 'MGA', initialBalance: 1000 });
    await setSetting(db, 'onboarded', '1');
    const goal = await insertGoal(db, {
      name: 'Moto',
      targetAmount: 1950000,
      currency: 'MGA',
      startDate: '2026-12-15',
      targetDate: '2027-06-30',
      accountId: null,
      note: '',
      archived: false,
    });
    await insertContribution(db, { goalId: goal, amount: 300000, date: '2027-01-02', note: '' });
    expect(raw.prepare('SELECT COUNT(*) AS n FROM goal_contributions').get()).toEqual({ n: 1 });
    raw.exec("INSERT INTO exchange_rates (currency, rate) VALUES ('EUR', 0.9)");

    await eraseAllData(db);

    const tables = (raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all() as { name: string }[])
      .map((r) => r.name)
      .filter((n) => !/rate|exchange/.test(n));
    expect(tables).toEqual(expect.arrayContaining(['goals', 'goal_contributions']));
    for (const name of tables) expect(raw.prepare(`SELECT COUNT(*) AS n FROM ${name}`).get(), name).toEqual({ n: 0 });
    expect(raw.prepare('SELECT COUNT(*) AS n FROM exchange_rates').get()).toEqual({ n: 1 });
  });
});
