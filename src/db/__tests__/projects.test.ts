import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { accountBalances } from '../../domain/balances';
import { transactionsToCSV, validateBackup } from '../../domain/exchange';
import type { ProjectDraft } from '../../domain/projects';
import type { TransactionDraft } from '../../domain/validation';
import {
  deleteAccount,
  AccountInUseError,
  deleteProject,
  eraseAllData,
  exportBackup,
  insertAccount,
  insertProject,
  insertProjectExpenses,
  insertScannedExpenses,
  insertTransaction,
  loadSnapshot,
  restoreBackup,
  setProjectArchived,
  updateProject,
  updateTransaction,
} from '../repository';
import { MIGRATIONS, migrate } from '../schema';
import { adapter, memoryDb } from './sqlite';

const HOUSE: ProjectDraft = {
  name: ' Maison ',
  startDate: '2026-01-01',
  endDate: null,
  budget: 50_000_000,
  currency: 'MGA',
  note: '',
  archived: false,
};

const expense = (accountId: number, amount: number, projectId: number | null, p: Partial<TransactionDraft> = {}): TransactionDraft => ({
  type: 'expense',
  amount,
  fee: 0,
  toAmount: null,
  accountId,
  toAccountId: null,
  category: 'housing',
  note: '',
  date: '2026-03-01',
  recurringId: null,
  originalCurrency: null,
  originalAmount: null,
  rate: null,
  rateDate: null,
  projectId,
  ...p,
});

async function setup() {
  const { raw, db } = await memoryDb();
  const cash = await insertAccount(db, { name: 'Cash', type: 'cash', color: '#000', currency: 'MGA', initialBalance: 1_000_000 });
  const project = await insertProject(db, HOUSE);
  return { raw, db, cash, project };
}

const balance = async (db: Awaited<ReturnType<typeof memoryDb>>['db'], id: number) => {
  const s = await loadSnapshot(db);
  return accountBalances(s.accounts, s.transactions).get(id);
};

const changes = (raw: DatabaseSync) => raw.prepare('SELECT tbl, deleted FROM sync_rows ORDER BY hlc').all() as { tbl: string; deleted: number }[];

describe('projects in the database', () => {
  it('stores projects; their expenses debit the account like any operation', async () => {
    const { db, cash, project } = await setup();
    const id = await insertTransaction(db, expense(cash, 200_000, project));
    let s = await loadSnapshot(db);
    expect(s.projects).toEqual([expect.objectContaining({ id: project, name: 'Maison', endDate: null, budget: 50_000_000, archived: false })]);
    expect(s.transactions[0].projectId).toBe(project);
    expect(await balance(db, cash)).toBe(800_000);

    // Moved to another account and amount, then out of the project.
    await updateTransaction(db, id, expense(cash, 300_000, null));
    s = await loadSnapshot(db);
    expect(s.transactions[0].projectId).toBeNull();
    expect(await balance(db, cash)).toBe(700_000);

    await updateProject(db, project, { ...HOUSE, name: 'Maison Ivato', endDate: '2027-06-30', budget: null, currency: 'EUR' });
    await setProjectArchived(db, project, true);
    // The currency stays the one of the creation.
    expect((await loadSnapshot(db)).projects[0]).toMatchObject({ name: 'Maison Ivato', endDate: '2027-06-30', budget: null, currency: 'MGA', archived: true });
  });

  it('keeps a project on expenses only', async () => {
    const { db, cash, project } = await setup();
    const id = await insertTransaction(db, expense(cash, 1000, project, { type: 'income' }));
    expect((await loadSnapshot(db)).transactions[0].projectId).toBeNull();
    await updateTransaction(db, id, expense(cash, 1000, project));
    expect((await loadSnapshot(db)).transactions[0].projectId).toBe(project);
  });

  it('refuses an end before the start and a budget that is not positive', async () => {
    const { raw } = await setup();
    expect(() => raw.exec("INSERT INTO projects (name, start_date, end_date, created_at) VALUES ('X', '2026-02-01', '2026-01-31', '')")).toThrow(/CHECK/);
    expect(() => raw.exec("INSERT INTO projects (name, start_date, budget, created_at) VALUES ('X', '2026-02-01', 0, '')")).toThrow(/CHECK/);
  });

  it('deletes a project keeping its expenses, unlinked, balances unchanged', async () => {
    const { db, cash, project } = await setup();
    await insertTransaction(db, expense(cash, 200_000, project));
    await deleteProject(db, project, { withExpenses: false });
    const s = await loadSnapshot(db);
    expect(s.projects).toEqual([]);
    expect(s.transactions.map((t) => [t.amount, t.projectId])).toEqual([[200_000, null]]);
    expect(await balance(db, cash)).toBe(800_000);
  });

  it('deletes a project with its expenses: the money comes back, their invoice photo goes', async () => {
    const { raw, db, cash, project } = await setup();
    await insertScannedExpenses(db, [expense(cash, 100_000, project), expense(cash, 50_000, project)], 'data:image/jpeg;base64,AA');
    await insertTransaction(db, expense(cash, 7_000, null));
    await deleteProject(db, project, { withExpenses: true });
    const s = await loadSnapshot(db);
    expect(s.transactions.map((t) => t.amount)).toEqual([7_000]);
    expect(await balance(db, cash)).toBe(993_000);
    expect(raw.prepare('SELECT COUNT(*) AS n FROM invoices').get()).toEqual({ n: 0 });
  });

  it('cannot delete an account with project expenses, only archive it', async () => {
    const { db, cash, project } = await setup();
    await insertTransaction(db, expense(cash, 1, project));
    await expect(deleteAccount(db, cash)).rejects.toBeInstanceOf(AccountInUseError);
  });

  it('saves a group of expenses all or none', async () => {
    const { db, cash, project } = await setup();
    await insertProjectExpenses(db, [expense(cash, 48_000, project, { note: 'Huile' }), expense(cash, 15_000, project, { note: 'Filtre' })]);
    expect((await loadSnapshot(db)).transactions).toHaveLength(2);
    await expect(insertProjectExpenses(db, [expense(cash, 1, project), expense(cash, 0, project)])).rejects.toThrow(/CHECK/);
    expect((await loadSnapshot(db)).transactions).toHaveLength(2);
  });

  it('notes projects and the project of an expense only while sync is enabled', async () => {
    const { raw, db, cash, project } = await setup();
    const id = await insertTransaction(db, expense(cash, 1, null));
    expect(changes(raw)).toEqual([]);
    raw.exec('UPDATE sync_state SET enabled = 1');
    const other = await insertProject(db, { ...HOUSE, name: 'Voiture' });
    await updateTransaction(db, id, expense(cash, 1, other));
    await setProjectArchived(db, project, true);
    expect(changes(raw).map((c) => c.tbl)).toEqual(['projects', 'transactions', 'projects']);

    raw.exec('DELETE FROM sync_rows');
    // Deleting a project unlinks its expenses: each is noted as changed.
    await deleteProject(db, other, { withExpenses: false });
    expect(changes(raw).sort((a, b) => a.tbl.localeCompare(b.tbl))).toEqual([
      { tbl: 'projects', deleted: 1 },
      { tbl: 'transactions', deleted: 0 },
    ]);
  });
});

describe('projects in backups', () => {
  it('round-trips projects and the project of each expense, with their uid', async () => {
    const { raw, db, cash, project } = await setup();
    await updateProject(db, project, { ...HOUSE, endDate: '2027-06-30' });
    await insertTransaction(db, expense(cash, 200_000, project));
    await insertTransaction(db, expense(cash, 5_000, null));
    const backup = validateBackup(JSON.parse(JSON.stringify(await exportBackup(db))));
    expect(backup.version).toBe(12);
    const uid = (raw.prepare('SELECT uid FROM projects').get() as { uid: string }).uid;
    expect(backup.projects[0].uid).toBe(uid);

    const other = await memoryDb();
    await restoreBackup(other.db, backup);
    const [a, b] = [await loadSnapshot(db), await loadSnapshot(other.db)];
    expect(b.projects).toEqual(a.projects);
    expect(b.transactions).toEqual(a.transactions);
    expect(other.raw.prepare('SELECT uid FROM projects').get()).toEqual({ uid });
    expect(other.raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);
  });

  it('restores a v11 file without projects, and checks the links', async () => {
    const { db, cash, project } = await setup();
    await insertTransaction(db, expense(cash, 200_000, project));
    const backup = JSON.parse(JSON.stringify(await exportBackup(db)));
    expect(() => validateBackup({ ...backup, projects: [] })).toThrow(/unknown project/);
    expect(() => validateBackup({ ...backup, projects: [{ ...backup.projects[0], endDate: '2025-01-01' }] })).toThrow(/invalid project/);
    expect(() => validateBackup({ ...backup, projects: [{ ...backup.projects[0], budget: -1 }] })).toThrow(/invalid project/);
    // A project on an income is dropped, not refused.
    const income = validateBackup({ ...backup, transactions: [{ ...backup.transactions[0], type: 'income' }] });
    expect(income.transactions[0].projectId).toBeNull();

    const { projects: _p, ...v11 } = { ...backup, version: 11 };
    for (const t of v11.transactions) delete t.projectId;
    await restoreBackup(db, validateBackup(v11));
    const s = await loadSnapshot(db);
    expect(s.projects).toEqual([]);
    expect(s.transactions.map((t) => [t.amount, t.projectId])).toEqual([[200_000, null]]);
  });

  it('erases projects with everything else', async () => {
    const { db, cash, project } = await setup();
    await insertTransaction(db, expense(cash, 1, project));
    await eraseAllData(db);
    expect((await loadSnapshot(db)).projects).toEqual([]);
  });

  it('names the project in the CSV export', async () => {
    const { db, cash, project } = await setup();
    await insertTransaction(db, expense(cash, 200_000, project, { note: 'Ciment' }));
    await insertTransaction(db, expense(cash, 5_000, null, { date: '2026-03-02' }));
    const s = await loadSnapshot(db);
    const labels = { header: Array(12).fill('h'), type: { income: 'In', expense: 'Out', transfer: 'Tr' }, category: (k: string) => k };
    const lines = transactionsToCSV(s.transactions, s.accounts, labels, 'en', s.projects).trim().split('\n');
    expect(lines[1].endsWith(',Ciment,Maison')).toBe(true);
    expect(lines[2].endsWith(',')).toBe(true);
  });
});

describe('migration v14', () => {
  it('leaves the v12 sync SQL as shipped', () => {
    // The v12 triggers are now built by syncTriggers(): same SQL to the byte.
    expect(createHash('sha256').update(MIGRATIONS[11]).digest('hex')).toBe('0642cf55bf90611fd17a6d3960a2807669c770218f3d448586b80bb1dca600f7');
  });

  it('adds projects to a v13 database without touching its operations', async () => {
    const raw = new DatabaseSync(':memory:');
    for (let v = 0; v < 13; v++) raw.exec(MIGRATIONS[v]);
    raw.exec(`
      PRAGMA user_version = 13;
      INSERT INTO accounts (id, name, type, color, initial_balance, created_at) VALUES (1, 'MVola', 'mobile', '#000', 500000, '');
      INSERT INTO transactions (id, type, amount, account_id, date, created_at) VALUES
        (1, 'expense', 30000, 1, '2026-12-05', ''), (2, 'income', 400000, 1, '2026-12-01', '');
    `);
    const before = raw.prepare('SELECT * FROM transactions ORDER BY id').all();
    await migrate(adapter(raw));
    expect(raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: MIGRATIONS.length });
    const after = raw.prepare('SELECT * FROM transactions ORDER BY id').all() as { project_id: number | null }[];
    expect(after.map(({ project_id: _p, ...r }) => r)).toEqual(before);
    expect(after.map((r) => r.project_id)).toEqual([null, null]);
    expect(raw.prepare('PRAGMA foreign_key_check').all()).toEqual([]);

    raw.exec("INSERT INTO projects (name, start_date, created_at) VALUES ('Maison', '2026-01-01', '')");
    expect(raw.prepare('SELECT end_date, budget, currency, note, archived, uid FROM projects').get()).toEqual({
      end_date: null,
      budget: null,
      currency: 'MGA',
      note: '',
      archived: 0,
      uid: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    // Nothing noted while out of a family.
    expect(raw.prepare('SELECT COUNT(*) AS n FROM sync_rows').get()).toEqual({ n: 0 });
  });
});
