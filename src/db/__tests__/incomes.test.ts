import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { accountBalances } from '../../domain/balances';
import { BACKUP_VERSION, validateBackup } from '../../domain/exchange';
import {
  deleteTransaction,
  exportBackup,
  insertAccount,
  insertRecurring,
  KindLockedError,
  loadSnapshot,
  payOccurrence,
  restoreBackup,
  updateRecurring,
  type RecurringDraft,
} from '../repository';
import { MIGRATIONS, migrate } from '../schema';
import { adapter, memoryDb } from './sqlite';

const SALARY: Omit<RecurringDraft, 'accountId'> = {
  kind: 'income',
  name: 'Salaire',
  amount: 400000,
  currency: 'MGA',
  rate: null,
  rateCurrency: null,
  frequency: 'monthly',
  startDate: '2026-12-30',
  endDate: null,
  toAccountId: null,
  category: 'salary',
  active: true,
  remindDaysBefore: 0,
};

async function setup() {
  const { raw, db } = await memoryDb();
  const bank = await insertAccount(db, { name: 'BNI', type: 'bank', color: '#000', currency: 'MGA', initialBalance: 100000 });
  const id = await insertRecurring(db, { ...SALARY, accountId: bank });
  const recurring = (await loadSnapshot(db)).recurrings.find((r) => r.id === id)!;
  return { raw, db, bank, recurring };
}

describe('recurring incomes in the database', () => {
  it('receiving creates an income once; deleting it makes the occurrence expected again', async () => {
    const { db, bank, recurring } = await setup();
    await payOccurrence(db, recurring, '2026-12-30', { accountId: bank, date: '2026-12-29', amount: 410000, note: '' });
    await expect(
      payOccurrence(db, recurring, '2026-12-30', { accountId: bank, date: '2026-12-29', amount: 410000, note: '' }),
    ).rejects.toThrow();

    let s = await loadSnapshot(db);
    expect(s.transactions.map((t) => [t.type, t.amount, t.category, t.recurringId])).toEqual([['income', 410000, 'salary', recurring.id]]);
    expect(accountBalances(s.accounts, s.transactions).get(bank)).toBe(510000);
    expect(s.records.map((r) => r.status)).toEqual(['paid']);

    await deleteTransaction(db, s.transactions[0].id);
    s = await loadSnapshot(db);
    expect(s.records).toEqual([]);
  });

  it('cannot change the kind of a recurring once it has records', async () => {
    const { db, bank, recurring } = await setup();
    await updateRecurring(db, recurring.id, { ...SALARY, accountId: bank, kind: 'expense' });
    await updateRecurring(db, recurring.id, { ...SALARY, accountId: bank });
    await payOccurrence(db, recurring, '2026-12-30', { accountId: bank, date: '2026-12-30', amount: 400000, note: '' });
    await expect(updateRecurring(db, recurring.id, { ...SALARY, accountId: bank, kind: 'expense' })).rejects.toBeInstanceOf(KindLockedError);
    await updateRecurring(db, recurring.id, { ...SALARY, accountId: bank, amount: 450000 });
    expect((await loadSnapshot(db)).recurrings[0]).toMatchObject({ kind: 'income', amount: 450000 });
  });

  it('round-trips incomes through a backup', async () => {
    const { db, bank, recurring } = await setup();
    await payOccurrence(db, recurring, '2026-12-30', { accountId: bank, date: '2026-12-30', amount: 400000, note: '' });
    const backup = validateBackup(JSON.parse(JSON.stringify(await exportBackup(db))));
    expect(backup.version).toBe(BACKUP_VERSION);
    const other = await memoryDb();
    await restoreBackup(other.db, backup);
    const a = await loadSnapshot(db);
    const b = await loadSnapshot(other.db);
    expect(b.recurrings).toEqual(a.recurrings);
    expect(b.records).toEqual(a.records);
    expect(b.transactions).toEqual(a.transactions);
    expect(() => validateBackup({ ...backup, recurrings: [{ ...backup.recurrings[0], kind: 'gift' }] })).toThrow(/kind/);
  });

  it('restores a v6 file (expenses and transfers only)', async () => {
    const { db } = await setup();
    const v6 = JSON.parse(JSON.stringify(await exportBackup(db)));
    v6.version = 6;
    v6.recurrings = v6.recurrings.map((r: { kind: string }) => ({ ...r, kind: 'expense' }));
    const other = await memoryDb();
    await restoreBackup(other.db, validateBackup(v6));
    expect((await loadSnapshot(other.db)).recurrings.map((r) => [r.name, r.kind])).toEqual([['Salaire', 'expense']]);
  });
});

describe('migration v8', () => {
  it('rebuilds recurrings without losing recurrings, records or payments', async () => {
    const raw = new DatabaseSync(':memory:');
    for (let v = 0; v < 7; v++) raw.exec(MIGRATIONS[v]);
    raw.exec(`
      PRAGMA user_version = 7;
      INSERT INTO accounts (id, name, type, color, initial_balance, created_at) VALUES
        (1, 'MVola', 'mobile', '#000', 0, '2026-12-01T00:00:00Z'),
        (2, 'Épargne', 'savings', '#111', 0, '2026-12-01T00:00:00Z');
      INSERT INTO recurrings (id, kind, name, amount, currency, rate, rate_currency, frequency, start_date, end_date, account_id,
        to_account_id, category, active, remind_days_before, created_at) VALUES
        (3, 'expense', 'Netflix', 1399, 'EUR', 5000, 'MGA', 'monthly', '2026-12-10', '2027-12-10', 1, NULL, 'leisure', 0, 1, '2026-12-01T00:00:00Z'),
        (7, 'transfer', 'Épargne', 80000, 'MGA', NULL, NULL, 'weekly', '2026-12-01', NULL, 1, 2, 'other', 1, 0, '2026-12-01T00:00:00Z');
      INSERT INTO transactions (id, type, amount, account_id, to_account_id, date, created_at, recurring_id) VALUES
        (1, 'expense', 69950, 1, NULL, '2026-12-10', '', 3),
        (2, 'transfer', 80000, 1, 2, '2026-12-01', '', 7);
      INSERT INTO occurrence_records (id, recurring_id, due_date, status, transaction_id) VALUES
        (1, 3, '2026-12-10', 'paid', 1), (2, 7, '2026-12-01', 'paid', 2), (3, 7, '2026-12-08', 'skipped', NULL);
    `);
    const before = raw.prepare('SELECT * FROM recurrings ORDER BY id').all();
    await migrate(adapter(raw));

    expect(raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: MIGRATIONS.length });
    const after = (raw.prepare('SELECT * FROM recurrings ORDER BY id').all() as { uid?: string }[]).map(({ uid: _uid, ...r }) => r);
    expect(after).toEqual(before);
    expect(raw.prepare('SELECT id, recurring_id, status, transaction_id FROM occurrence_records ORDER BY id').all()).toEqual([
      { id: 1, recurring_id: 3, status: 'paid', transaction_id: 1 },
      { id: 2, recurring_id: 7, status: 'paid', transaction_id: 2 },
      { id: 3, recurring_id: 7, status: 'skipped', transaction_id: null },
    ]);
    expect(raw.prepare('SELECT id, recurring_id FROM transactions ORDER BY id').all()).toEqual([
      { id: 1, recurring_id: 3 },
      { id: 2, recurring_id: 7 },
    ]);
    expect(raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    raw.exec(
      "INSERT INTO recurrings (kind, name, amount, currency, frequency, start_date, category, created_at) VALUES ('income', 'Salaire', 400000, 'MGA', 'monthly', '2026-12-30', 'salary', '')",
    );
    expect(() => raw.exec("UPDATE recurrings SET kind = 'gift' WHERE id = 3")).toThrow(/CHECK/);
    expect(() => raw.exec("UPDATE recurrings SET rate = NULL WHERE id = 3")).toThrow(/CHECK/);
    // Foreign keys still cascade after the rebuild.
    raw.exec('PRAGMA foreign_keys = ON; DELETE FROM recurrings WHERE id = 7;');
    expect(raw.prepare('SELECT COUNT(*) AS n FROM occurrence_records').get()).toEqual({ n: 1 });
    expect(raw.prepare('SELECT recurring_id FROM transactions WHERE id = 2').get()).toEqual({ recurring_id: null });
  });
});
