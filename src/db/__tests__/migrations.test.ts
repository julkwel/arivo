import { DatabaseSync } from 'node:sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';
import { describe, expect, it } from 'vitest';
import { MIGRATIONS, migrate } from '../schema';

/** Minimal expo-sqlite surface used by migrate(), backed by Node's SQLite. */
function adapter(raw: DatabaseSync): SQLiteDatabase {
  const db = {
    execAsync: async (sql: string) => raw.exec(sql),
    getFirstAsync: async (sql: string) => raw.prepare(sql).get() ?? null,
    getAllAsync: async (sql: string) => raw.prepare(sql).all(),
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

/** A database at schema v1 with data of the Ariary-only version. */
function v1Database(): DatabaseSync {
  const raw = new DatabaseSync(':memory:');
  raw.exec('PRAGMA foreign_keys = ON;');
  raw.exec(MIGRATIONS[0]);
  raw.exec('PRAGMA user_version = 1');
  raw.exec(`
    INSERT INTO accounts (id, name, type, color, initial_balance, created_at) VALUES
      (1, 'MVola', 'mobile', '#F7C548', 500000, '2026-12-01T00:00:00Z'),
      (2, 'BNI', 'bank', '#5B6CF0', 0, '2026-12-01T00:00:00Z');
    INSERT INTO recurrings (id, name, amount, currency, rate, frequency, start_date, category, created_at) VALUES
      (1, 'Loyer', 300000, 'MGA', 1, 'monthly', '2026-12-05', 'housing', '2026-12-01T00:00:00Z'),
      (2, 'Netflix', 1399, 'EUR', 5000, 'monthly', '2026-12-10', 'leisure', '2026-12-01T00:00:00Z');
    INSERT INTO transactions (id, type, amount, fee, account_id, to_account_id, date, created_at, recurring_id) VALUES
      (1, 'expense', 300000, 0, 1, NULL, '2026-12-05', '2026-12-05T00:00:00Z', 1),
      (2, 'transfer', 50000, 500, 1, 2, '2026-12-06', '2026-12-06T00:00:00Z', NULL);
    INSERT INTO occurrence_records (recurring_id, due_date, status, transaction_id) VALUES (1, '2026-12-05', 'paid', 1);
    INSERT INTO settings (key, value) VALUES ('theme', 'light');
  `);
  return raw;
}

describe('migrations', () => {
  it('creates the latest schema on an empty database', async () => {
    const raw = new DatabaseSync(':memory:');
    await migrate(adapter(raw));
    expect(raw.prepare('PRAGMA user_version').get()).toEqual({
      user_version: MIGRATIONS.length,
    });
    expect(raw.prepare("SELECT value FROM settings WHERE key = 'onboarded'").get()).toBeUndefined();
    expect(raw.prepare('PRAGMA foreign_keys').get()).toEqual({
      foreign_keys: 1,
    });
  });

  it('upgrades v1 data without losing anything', async () => {
    const raw = v1Database();
    await migrate(adapter(raw));

    expect(raw.prepare('SELECT id, currency, initial_balance FROM accounts ORDER BY id').all()).toEqual([
      { id: 1, currency: 'MGA', initial_balance: 500000 },
      { id: 2, currency: 'MGA', initial_balance: 0 },
    ]);
    expect(raw.prepare('SELECT id, amount, fee, to_amount, recurring_id FROM transactions ORDER BY id').all()).toEqual([
      { id: 1, amount: 300000, fee: 0, to_amount: null, recurring_id: 1 },
      { id: 2, amount: 50000, fee: 500, to_amount: null, recurring_id: null },
    ]);
    // The rebuild of recurrings must not cascade to payments and records.
    expect(raw.prepare('SELECT id, currency, rate, rate_currency FROM recurrings ORDER BY id').all()).toEqual([
      { id: 1, currency: 'MGA', rate: null, rate_currency: null },
      { id: 2, currency: 'EUR', rate: 5000, rate_currency: 'MGA' },
    ]);
    expect(raw.prepare('SELECT recurring_id, transaction_id FROM occurrence_records').all()).toEqual([
      { recurring_id: 1, transaction_id: 1 },
    ]);
    expect(raw.prepare("SELECT value FROM settings WHERE key = 'onboarded'").get()).toEqual({ value: '1' });
    expect(raw.prepare("SELECT value FROM settings WHERE key = 'theme'").get()).toEqual({ value: 'light' });
  });

  it('caches bank rates per bank and currency', async () => {
    const raw = v1Database();
    await migrate(adapter(raw));
    raw.exec(`
      INSERT INTO bank_rates (bank, currency, buy, sell) VALUES ('mcb', 'EUR', 4790.73, 5087.07);
      INSERT INTO bank_rates_meta (bank, rates_date, fetched_at) VALUES ('mcb', '2026-12-11', '2026-12-12T03:25:00Z');
    `);
    expect(raw.prepare('SELECT bank, currency, buy, sell FROM bank_rates').all()).toEqual([
      { bank: 'mcb', currency: 'EUR', buy: 4790.73, sell: 5087.07 },
    ]);
    expect(() => raw.exec("INSERT INTO bank_rates (bank, currency, buy, sell) VALUES ('mcb', 'EUR', 1, 2)")).toThrow(/UNIQUE/);
    expect(() => raw.exec("INSERT INTO bank_rates (bank, currency, buy, sell) VALUES ('mcb', 'USD', 0, 2)")).toThrow(/CHECK/);
  });

  it('keeps foreign keys working after the rebuild', async () => {
    const raw = v1Database();
    await migrate(adapter(raw));
    raw.exec('DELETE FROM recurrings WHERE id = 1');
    expect(raw.prepare('SELECT COUNT(*) AS n FROM occurrence_records').get()).toEqual({ n: 0 });
    expect(raw.prepare('SELECT recurring_id FROM transactions WHERE id = 1').get()).toEqual({ recurring_id: null });
    raw.exec(
      "INSERT INTO recurrings (name, amount, currency, frequency, start_date, category, created_at) VALUES ('Gym', 2500, 'GBP', 'monthly', '2026-12-01', 'leisure', '')",
    );
    expect(() =>
      raw.exec(
        "INSERT INTO recurrings (name, amount, currency, rate, frequency, start_date, category, created_at) VALUES ('X', 1, 'EUR', 5000, 'monthly', '2026-12-01', 'other', '')",
      ),
    ).toThrow(/CHECK/);
  });
});
