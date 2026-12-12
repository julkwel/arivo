import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';
import { describe, expect, it } from 'vitest';
import { accountBalances } from '../../domain/balances';
import { makeFx } from '../../domain/fx';
import { dueTransfers } from '../../domain/recurring';
import {
  deleteTransaction,
  insertAccount,
  insertRecurring,
  loadSnapshot,
  makeDueTransfers,
  resetOccurrence,
  type RecurringDraft,
} from '../repository';
import { MIGRATIONS, migrate } from '../schema';

const fx = makeFx('MGA');

/** The expo-sqlite surface used by the repository, backed by Node's SQLite. */
function adapter(raw: DatabaseSync): SQLiteDatabase {
  const db = {
    execAsync: async (sql: string) => raw.exec(sql),
    getFirstAsync: async (sql: string, ...args: SQLInputValue[]) => raw.prepare(sql).get(...args) ?? null,
    getAllAsync: async (sql: string, ...args: SQLInputValue[]) => raw.prepare(sql).all(...args),
    runAsync: async (sql: string, ...args: SQLInputValue[]) => {
      const r = raw.prepare(sql).run(...args);
      return { lastInsertRowId: Number(r.lastInsertRowid), changes: Number(r.changes) };
    },
    withTransactionAsync: async (fn: () => Promise<void>) => {
      raw.exec('BEGIN');
      try {
        await fn();
        raw.exec('COMMIT');
      } catch (e) {
        raw.exec('ROLLBACK');
        throw e;
      }
    },
  };
  return db as unknown as SQLiteDatabase;
}

async function setup() {
  const raw = new DatabaseSync(':memory:');
  const db = adapter(raw);
  await migrate(db);
  const main = await insertAccount(db, { name: 'Principal', type: 'bank', color: '#000', currency: 'MGA', initialBalance: 100000 });
  const savings = await insertAccount(db, { name: 'Épargne', type: 'savings', color: '#111', currency: 'MGA', initialBalance: 0 });
  const draft: RecurringDraft = {
    kind: 'transfer',
    name: 'Épargne mensuelle',
    amount: 80000,
    currency: 'MGA',
    rate: null,
    rateCurrency: null,
    frequency: 'monthly',
    startDate: '2000-01-01',
    endDate: null,
    accountId: main,
    toAccountId: savings,
    category: 'other',
    active: true,
    remindDaysBefore: 0,
  };
  await insertRecurring(db, draft);
  // Created long ago, so that the test controls which due dates have passed.
  raw.exec("UPDATE recurrings SET created_at = '2026-10-01T00:00:00Z', start_date = '2026-10-01'");
  return { raw, db, main, savings };
}

async function makeDue(db: SQLiteDatabase, today: string) {
  const s = await loadSnapshot(db);
  return makeDueTransfers(db, dueTransfers(s.recurrings, s.records, s.accounts, today, fx));
}

describe('recurring transfers in the database', () => {
  it('makes each due transfer once, debiting and crediting both accounts, even below zero', async () => {
    const { db, main, savings } = await setup();
    expect(await makeDue(db, '2026-11-15')).toBe(2);
    // Running again (another launch, a double effect) makes nothing more.
    expect(await makeDue(db, '2026-11-15')).toBe(0);

    const s = await loadSnapshot(db);
    expect(s.transactions.map((t) => [t.type, t.amount, t.accountId, t.toAccountId, t.date, t.category])).toEqual([
      ['transfer', 80000, main, savings, '2026-11-01', null],
      ['transfer', 80000, main, savings, '2026-10-01', null],
    ]);
    expect(s.records.map((r) => r.status)).toEqual(['paid', 'paid']);
    const balances = accountBalances(s.accounts, s.transactions);
    expect(balances.get(main)).toBe(-60000);
    expect(balances.get(savings)).toBe(160000);
  });

  it('does not make a deleted or undone transfer again', async () => {
    const { db } = await setup();
    await makeDue(db, '2026-11-15');
    let s = await loadSnapshot(db);
    await deleteTransaction(db, s.transactions[0].id);
    const paidRecord = (await loadSnapshot(db)).records.find((r) => r.status === 'paid')!;
    await resetOccurrence(db, paidRecord);

    s = await loadSnapshot(db);
    expect(s.transactions).toEqual([]);
    expect(s.records.map((r) => [r.status, r.transactionId])).toEqual([
      ['skipped', null],
      ['skipped', null],
    ]);
    expect(await makeDue(db, '2026-11-15')).toBe(0);

    // Undoing a skip makes the transfer at the next check.
    await resetOccurrence(db, s.records[0]);
    expect(await makeDue(db, '2026-11-15')).toBe(1);
  });
});

describe('migration v6', () => {
  it('keeps existing recurrings as expenses', async () => {
    const raw = new DatabaseSync(':memory:');
    for (let v = 0; v < 5; v++) raw.exec(MIGRATIONS[v]);
    raw.exec(`
      PRAGMA user_version = 5;
      INSERT INTO accounts (id, name, type, color, initial_balance, created_at) VALUES (1, 'MVola', 'mobile', '#000', 0, '2026-12-01T00:00:00Z');
      INSERT INTO recurrings (id, name, amount, currency, frequency, start_date, account_id, category, created_at)
        VALUES (1, 'Loyer', 300000, 'MGA', 'monthly', '2026-12-05', 1, 'housing', '2026-12-01T00:00:00Z');
    `);
    await migrate(adapter(raw));
    expect(raw.prepare('SELECT id, kind, account_id, to_account_id FROM recurrings').all()).toEqual([
      { id: 1, kind: 'expense', account_id: 1, to_account_id: null },
    ]);
    expect(() => raw.exec("UPDATE recurrings SET kind = 'gift'")).toThrow(/CHECK/);
  });
});
