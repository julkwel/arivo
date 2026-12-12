import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import type { SQLiteDatabase } from 'expo-sqlite';
import { migrate } from '../schema';

/** The expo-sqlite surface used by the repository, backed by Node's SQLite. */
export function adapter(raw: DatabaseSync): SQLiteDatabase {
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

/** A migrated in-memory database. */
export async function memoryDb() {
  const raw = new DatabaseSync(':memory:');
  const db = adapter(raw);
  await migrate(db);
  return { raw, db };
}
