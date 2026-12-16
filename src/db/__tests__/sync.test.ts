import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { validateBackup } from '../../domain/exchange';
import { tick } from '../../domain/sync/hlc';
import { SYNC_SCHEMA } from '../../domain/sync/records';
import { SHARED_SETTINGS, SYNC_TABLES } from '../../domain/sync/tables';
import { deleteLoan, deleteRecurring, exportBackup, insertAccount, insertLoan, insertRepayment, restoreBackup, setSetting } from '../repository';
import { MIGRATIONS, migrate } from '../schema';
import { adapter, memoryDb } from './sqlite';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const HLC = /^\d{13}-\d{4}-[0-9a-f]{8}$/;

const SYNCED_V12 = [
  'accounts',
  'transactions',
  'recurrings',
  'occurrence_records',
  'loans',
  'loan_repayments',
  'goals',
  'goal_contributions',
  'credits',
  'invoices',
];
const SYNCED = [...SYNCED_V12, 'projects'];

/** A database at v11 with a row in every table, as on a phone running 1.4.0. */
function v11Database(): DatabaseSync {
  const raw = new DatabaseSync(':memory:');
  for (let v = 0; v < 11; v++) raw.exec(MIGRATIONS[v]);
  raw.exec(`
    PRAGMA user_version = 11;
    INSERT INTO accounts (id, name, type, color, initial_balance, created_at) VALUES
      (1, 'MVola', 'mobile', '#000', 500000, ''), (2, 'BNI', 'bank', '#111', 0, '');
    INSERT INTO invoices (id, image, created_at) VALUES (1, 'data:image/jpeg;base64,AA', '');
    INSERT INTO recurrings (id, kind, name, amount, currency, frequency, start_date, account_id, category, created_at) VALUES
      (1, 'expense', 'Loyer', 300000, 'MGA', 'monthly', '2026-12-05', 1, 'housing', '');
    INSERT INTO transactions (id, type, amount, account_id, date, created_at, recurring_id, invoice_id) VALUES
      (1, 'expense', 300000, 1, '2026-12-05', '', 1, 1);
    INSERT INTO occurrence_records (id, recurring_id, due_date, status, transaction_id) VALUES (1, 1, '2026-12-05', 'paid', 1);
    INSERT INTO loans (id, borrower, principal, start_date, created_at) VALUES (1, 'Rakoto', 1000000, '2026-10-01', '');
    INSERT INTO loan_repayments (id, loan_id, amount, date, created_at) VALUES (1, 1, 300000, '2026-11-01', '');
    INSERT INTO goals (id, name, target_amount, start_date, target_date, account_id, created_at) VALUES
      (1, 'Moto', 1950000, '2026-12-15', '2027-06-30', 2, '');
    INSERT INTO goal_contributions (id, goal_id, amount, date, created_at) VALUES (1, 1, 300000, '2027-01-02', '');
    INSERT INTO credits (id, bank, principal, disbursement_date, first_payment_date, last_payment_date, monthly_payment,
      recurring_id, prepayment_penalty, created_at) VALUES (1, 'MCB', 60000000, '2024-06-02', '2025-06-02', '2029-09-02', 1350000, 1, 5, '');
    INSERT INTO settings (key, value) VALUES ('currency', 'MGA'), ('pinHash', 'x');
  `);
  return raw;
}

const count = (raw: DatabaseSync, sql: string) => (raw.prepare(sql).get() as { n: number }).n;
const changes = (raw: DatabaseSync) =>
  raw.prepare('SELECT tbl, uid, hlc, dirty, deleted FROM sync_rows ORDER BY hlc').all() as {
    tbl: string;
    uid: string;
    hlc: string;
    dirty: number;
    deleted: number;
  }[];
const enable = (raw: DatabaseSync) => raw.exec('UPDATE sync_state SET enabled = 1');

describe('migration v12 (family sync)', () => {
  it('gives every v11 row a distinct uid and changes nothing else', async () => {
    const raw = v11Database();
    const before = Object.fromEntries(SYNCED_V12.map((t) => [t, raw.prepare(`SELECT * FROM ${t} ORDER BY id`).all()]));
    await migrate(adapter(raw));

    expect(raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: MIGRATIONS.length });
    const uids = new Set<string>();
    for (const t of SYNCED_V12) {
      // v14 adds transactions.project_id, NULL on every existing row.
      const rows = raw.prepare(`SELECT * FROM ${t} ORDER BY id`).all() as { uid: string; project_id?: null }[];
      expect(rows.map(({ uid: _uid, project_id: _p, ...r }) => r), t).toEqual(before[t]);
      for (const { uid } of rows) {
        expect(uid, t).toMatch(UUID_V4);
        uids.add(uid);
      }
    }
    expect(uids.size).toBe(SYNCED_V12.length + 1);
    // Sync starts disabled: the migration notes nothing.
    expect(raw.prepare('SELECT enabled, applying, cursor, family_id FROM sync_state').get()).toEqual({
      enabled: 0,
      applying: 0,
      cursor: 0,
      family_id: null,
    });
    expect(changes(raw)).toEqual([]);
    expect(raw.prepare('SELECT node FROM sync_state').get()).toEqual({ node: expect.stringMatching(/^[0-9a-f]{8}$/) });
  });

  it('gives a uid to rows inserted by the app, and keeps a uid given', async () => {
    const { raw, db } = await memoryDb();
    const id = await insertAccount(db, { name: 'Cash', type: 'cash', color: '#000', currency: 'MGA', initialBalance: 0 });
    expect(raw.prepare('SELECT uid FROM accounts WHERE id = ?').get(id)).toEqual({ uid: expect.stringMatching(UUID_V4) });
    raw.exec("INSERT INTO accounts (name, type, color, created_at, uid) VALUES ('B', 'cash', '#000', '', 'given')");
    expect(raw.prepare("SELECT uid FROM accounts WHERE name = 'B'").get()).toEqual({ uid: 'given' });
    expect(() => raw.exec("INSERT INTO accounts (name, type, color, created_at, uid) VALUES ('C', 'cash', '#000', '', 'given')")).toThrow(/UNIQUE/);
    expect(changes(raw)).toEqual([]);
  });

  it('notes inserts, updates and deletes with an increasing clock while sync is enabled', async () => {
    const { raw, db } = await memoryDb();
    enable(raw);
    const id = await insertAccount(db, { name: 'Cash', type: 'cash', color: '#000', currency: 'MGA', initialBalance: 0 });
    const { uid } = raw.prepare('SELECT uid FROM accounts WHERE id = ?').get(id) as { uid: string };
    const [inserted] = changes(raw);
    expect(inserted).toEqual({ tbl: 'accounts', uid, hlc: expect.stringMatching(HLC), dirty: 1, deleted: 0 });

    raw.exec('UPDATE sync_rows SET dirty = 0');
    raw.exec(`UPDATE accounts SET name = 'Caisse' WHERE id = ${id}`);
    const [updated] = changes(raw);
    expect(updated.dirty).toBe(1);
    expect(updated.hlc > inserted.hlc).toBe(true);

    raw.exec(`DELETE FROM accounts WHERE id = ${id}`);
    const [deleted] = changes(raw);
    expect(deleted).toMatchObject({ uid, dirty: 1, deleted: 1 });
    expect(deleted.hlc > updated.hlc).toBe(true);
    expect(raw.prepare('SELECT hlc FROM sync_state').get()).toEqual({ hlc: deleted.hlc });
  });

  it('notes only the settings shared by the family', async () => {
    const { raw, db } = await memoryDb();
    enable(raw);
    await setSetting(db, 'currency', 'EUR');
    await setSetting(db, 'currency', 'USD');
    await setSetting(db, 'pinHash', 'secret');
    await setSetting(db, 'theme', 'dark');
    expect(changes(raw).map((c) => [c.tbl, c.uid, c.deleted])).toEqual([['settings', 'currency', 0]]);
  });

  it('notes the rows deleted or emptied by a cascade', async () => {
    const { raw, db } = await memoryDb();
    const loan = await insertLoan(db, { borrower: 'Rakoto', principal: 1000000, interestRate: 0, currency: 'MGA', startDate: '2026-10-01', dueDate: null, note: '' });
    await insertRepayment(db, { loanId: loan, amount: 1000, date: '2026-11-01', note: '' });
    await insertRepayment(db, { loanId: loan, amount: 2000, date: '2026-12-01', note: '' });
    raw.exec(`
      INSERT INTO accounts (id, name, type, color, created_at) VALUES (1, 'A', 'cash', '#000', '');
      INSERT INTO recurrings (id, name, amount, currency, frequency, start_date, category, created_at) VALUES (1, 'Loyer', 1, 'MGA', 'monthly', '2026-12-05', 'housing', '');
      INSERT INTO transactions (id, type, amount, account_id, date, created_at, recurring_id) VALUES (1, 'expense', 1, 1, '2026-12-05', '', 1);
      INSERT INTO occurrence_records (recurring_id, due_date, status, transaction_id) VALUES (1, '2026-12-05', 'paid', 1);
    `);
    enable(raw);

    await deleteLoan(db, loan);
    expect(changes(raw).map((c) => [c.tbl, c.deleted])).toEqual([
      ['loan_repayments', 1],
      ['loan_repayments', 1],
      ['loans', 1],
    ]);

    raw.exec('DELETE FROM sync_rows');
    await deleteRecurring(db, 1);
    // The record goes with its recurring; the payment stays, unlinked (an update).
    expect(changes(raw).map((c) => [c.tbl, c.deleted]).sort()).toEqual([
      ['occurrence_records', 1],
      ['recurrings', 1],
      ['transactions', 0],
    ]);
  });

  it('notes nothing while a remote change is applied', async () => {
    const { raw } = await memoryDb();
    raw.exec('UPDATE sync_state SET enabled = 1, applying = 1');
    raw.exec("INSERT INTO accounts (name, type, color, created_at, uid) VALUES ('A', 'cash', '#000', '', 'u1')");
    raw.exec("UPDATE accounts SET name = 'B' WHERE uid = 'u1'");
    raw.exec("DELETE FROM accounts WHERE uid = 'u1'");
    expect(changes(raw)).toEqual([]);
  });

  it('keeps the clock ahead of a clock seen from the future, and carries the counter over', async () => {
    const { raw } = await memoryDb();
    enable(raw);
    raw.exec("UPDATE sync_state SET hlc = '9999999999998-0041-aaaaaaaa'");
    raw.exec("INSERT INTO accounts (name, type, color, created_at) VALUES ('A', 'cash', '#000', '')");
    const node = (raw.prepare('SELECT node FROM sync_state').get() as { node: string }).node;
    expect(changes(raw)[0].hlc).toBe(`9999999999998-0042-${node}`);
    raw.exec("UPDATE sync_state SET hlc = '9999999999998-9999-aaaaaaaa'");
    raw.exec("UPDATE accounts SET name = 'B'");
    expect(changes(raw)[0].hlc).toBe(`9999999999999-0000-${node}`);
  });

  it('keeps the uids through a backup, and gives new ones to an older file', async () => {
    const { raw, db } = await memoryDb();
    await insertAccount(db, { name: 'Cash', type: 'cash', color: '#000', currency: 'MGA', initialBalance: 0 });
    const backup = validateBackup(JSON.parse(JSON.stringify(await exportBackup(db))));
    const uid = (raw.prepare('SELECT uid FROM accounts').get() as { uid: string }).uid;
    expect(backup.version).toBe(12);
    expect(backup.accounts[0].uid).toBe(uid);

    const other = await memoryDb();
    await restoreBackup(other.db, backup);
    expect(other.raw.prepare('SELECT uid FROM accounts').get()).toEqual({ uid });

    const { uid: _u, ...v10account } = backup.accounts[0];
    const third = await memoryDb();
    await restoreBackup(third.db, validateBackup({ ...backup, version: 10, accounts: [v10account] }));
    expect(third.raw.prepare('SELECT uid FROM accounts').get()).toEqual({ uid: expect.stringMatching(UUID_V4) });
    expect(third.raw.prepare('SELECT uid FROM accounts').get()).not.toEqual({ uid });

    expect(() => validateBackup({ ...backup, accounts: [{ ...backup.accounts[0], uid: 'x' }] })).toThrow(/invalid uid/);
  });

  it('costs little on a big import with sync enabled', async () => {
    const timeInserts = async (enabled: boolean) => {
      const { raw } = await memoryDb();
      raw.exec("INSERT INTO accounts (id, name, type, color, created_at) VALUES (1, 'A', 'cash', '#000', '')");
      if (enabled) enable(raw);
      const insert = raw.prepare("INSERT INTO transactions (type, amount, account_id, date, created_at) VALUES ('expense', ?, 1, '2026-12-05', '')");
      const start = performance.now();
      raw.exec('BEGIN');
      for (let i = 1; i <= 10000; i++) insert.run(i);
      raw.exec('COMMIT');
      return { raw, ms: performance.now() - start };
    };
    const off = await timeInserts(false);
    const { raw, ms } = await timeInserts(true);
    expect(count(raw, 'SELECT COUNT(*) AS n FROM sync_rows WHERE dirty = 1')).toBe(10000);
    expect(count(raw, 'SELECT COUNT(DISTINCT hlc) AS n FROM sync_rows')).toBe(10000);
    console.log(`v12 triggers: 10 000 inserts in ${Math.round(off.ms)} ms (sync off), ${Math.round(ms)} ms (sync on)`);
    expect(ms).toBeLessThan(5000);
  });

  it('the sync table specs follow the SQLite schema', async () => {
    const { raw } = await memoryDb();
    expect(SYNC_SCHEMA).toBe(MIGRATIONS.length);
    expect(SYNC_TABLES.map((s) => s.name).filter((n) => n !== 'settings').sort()).toEqual([...SYNCED].sort());
    for (const spec of SYNC_TABLES.filter((s) => s.name !== 'settings')) {
      const columns = (raw.prepare(`PRAGMA table_info(${spec.name})`).all() as { name: string }[]).map((c) => c.name);
      const expected = [...spec.columns, ...spec.fks.map((f) => f.column)];
      expect(columns.filter((c) => c !== 'id' && c !== 'uid').sort(), spec.name).toEqual(expected.sort());
      const fks = (raw.prepare(`PRAGMA foreign_key_list(${spec.name})`).all() as { from: string; table: string; on_delete: string }[]).map((f) => [
        f.from,
        f.table,
        f.on_delete,
      ]);
      const onDelete = { restrict: 'RESTRICT', cascade: 'CASCADE', setNull: 'SET NULL' };
      expect(fks.sort(), spec.name).toEqual(spec.fks.map((f) => [f.column, f.table, onDelete[f.onDelete]]).sort());
    }
  });

  it('notes exactly the settings the domain shares', async () => {
    const { raw, db } = await memoryDb();
    enable(raw);
    for (const key of [...SHARED_SETTINGS, 'pinHash', 'pinSalt', 'biometrics', 'theme', 'language', 'notifications', 'onboarded']) {
      await setSetting(db, key, '1');
    }
    expect(changes(raw).map((c) => c.uid).sort()).toEqual([...SHARED_SETTINGS].sort());
  });

  it('ticks the clock in SQL as the domain does', async () => {
    const { raw } = await memoryDb();
    enable(raw);
    const node = (raw.prepare('SELECT node FROM sync_state').get() as { node: string }).node;
    for (const last of ['9999999999990-0000-bbbbbbbb', '9999999999990-0123-bbbbbbbb', '9999999999990-9999-bbbbbbbb', '0000000000000-0000-']) {
      raw.exec(`UPDATE sync_state SET hlc = '${last}'`);
      raw.exec("INSERT INTO accounts (name, type, color, created_at) VALUES ('A', 'cash', '#000', '')");
      const before = Date.now();
      const sql = (raw.prepare('SELECT hlc FROM sync_state').get() as { hlc: string }).hlc;
      if (last.startsWith('9')) expect(sql).toBe(tick(last, before, node));
      else expect(Math.abs(Number(sql.slice(0, 13)) - before)).toBeLessThan(1000);
    }
  });
});
