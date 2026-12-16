import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { memoryDb } from '../../db/__tests__/sqlite';
import {
  deleteAccount,
  deleteProject,
  deleteTransaction,
  eraseAllData,
  exportBackup,
  restoreBackup,
  insertAccount,
  insertProject,
  insertRecurring,
  insertTransaction,
  loadSnapshot,
  payOccurrence,
  setSetting,
  updateAccount,
  updateProject,
  type RecurringDraft,
} from '../../db/repository';
import { serialized } from '../../db/serial';
import { disableSync, enableSync, getSyncState, keepConflictPayment, loadConflicts } from '../../db/sync';
import { decryptRecord, deriveKeys, encryptRecord } from '../../domain/sync/crypto';
import type { ProjectDraft } from '../../domain/projects';
import { makeRecord, SYNC_SCHEMA } from '../../domain/sync/records';
import type { TransactionDraft } from '../../domain/validation';
import { EpochChangedError, needsRecovery, recoverFamily, runSync } from '../syncEngine';
import { FakeSyncServer } from './fakeSyncServer';

const SEED = new Uint8Array(16).map((_, i) => i + 1);
const KEYS = deriveKeys(SEED);
const random = (n: number) => new Uint8Array(randomBytes(n));

type Phone = Awaited<ReturnType<typeof memoryDb>> & {
  token: string;
  sync: (opts?: { pullBatch?: number }) => ReturnType<typeof runSync>;
  /** A sync as the app runs it: an emptied server makes the phone re-create the family first. */
  syncRecovering: () => ReturnType<typeof runSync>;
};

let clock = Date.UTC(2026, 11, 15, 8);
const now = () => (clock += 1000);

async function phone(server: FakeSyncServer, how: 'create' | 'join'): Promise<Phone> {
  const p = await memoryDb();
  const access =
    how === 'create' ? await server.api().createFamily(KEYS.familyId, KEYS.authKey) : await server.api().joinWithKey(KEYS.familyId, KEYS.authKey);
  await enableSync(
    p.db,
    { familyId: access.familyId, deviceId: access.deviceId, serverUrl: 'https://sync.test', serverEpoch: access.serverEpoch },
    { shareSettings: how === 'create' },
    now(),
  );
  const self: Phone = {
    ...p,
    token: access.deviceToken,
    sync: (opts = {}) =>
      runSync({
        db: p.db,
        api: server.api(self.token),
        keys: KEYS,
        random,
        lock: (w) => serialized(p.db, w),
        invoices: false,
        now,
        ...opts,
      }),
    syncRecovering: async () => {
      try {
        return await self.sync();
      } catch (e) {
        if (!needsRecovery(e)) throw e;
        await recoverFamily({
          db: p.db,
          api: server.api(),
          keys: KEYS,
          saveToken: async (t) => {
            self.token = t;
          },
          lock: (w) => serialized(p.db, w),
        });
        return self.sync();
      }
    },
  };
  return self;
}

const cash = { name: 'Cash', type: 'cash', color: '#000', currency: 'MGA', initialBalance: 1000 } as const;
const expense = (accountId: number, amount: number, projectId: number | null = null): TransactionDraft => ({
  type: 'expense',
  amount,
  fee: 0,
  toAmount: null,
  accountId,
  toAccountId: null,
  category: 'food',
  note: '',
  date: '2026-12-15',
  recurringId: null,
  originalCurrency: null,
  originalAmount: null,
  rate: null,
  rateDate: null,
  projectId,
});
const HOUSE: ProjectDraft = { name: 'Maison', startDate: '2026-01-01', endDate: null, budget: 50_000_000, currency: 'MGA', note: '', archived: false };
const RENT: Omit<RecurringDraft, 'accountId'> = {
  kind: 'expense',
  name: 'Loyer',
  amount: 300000,
  currency: 'MGA',
  rate: null,
  rateCurrency: null,
  frequency: 'monthly',
  startDate: '2026-12-05',
  endDate: null,
  toAccountId: null,
  category: 'housing',
  active: true,
  remindDaysBefore: 0,
};

/** What the family shares, keyed by uid: two converged phones give the same. */
function shared(p: Phone) {
  const tables = ['accounts', 'projects', 'transactions', 'recurrings', 'occurrence_records', 'loans', 'loan_repayments', 'goals', 'goal_contributions', 'credits'];
  const out: Record<string, unknown> = {};
  for (const t of tables) {
    const rows = p.raw.prepare(`SELECT * FROM ${t} ORDER BY uid`).all() as Record<string, unknown>[];
    // Local ids differ between phones: the foreign keys are compared through the parent's uid.
    out[t] = rows.map(({ id: _id, ...r }) => {
      for (const k of Object.keys(r)) {
        if (!k.endsWith('_id') || r[k] == null) continue;
        const parent = { account_id: 'accounts', to_account_id: 'accounts', recurring_id: 'recurrings', transaction_id: 'transactions', loan_id: 'loans', goal_id: 'goals', invoice_id: 'invoices', project_id: 'projects' }[k]!;
        r[k] = (p.raw.prepare(`SELECT uid FROM ${parent} WHERE id = ?`).get(r[k] as number) as { uid: string }).uid;
      }
      return r;
    });
  }
  out.settings = p.raw.prepare("SELECT key, value FROM settings WHERE key IN ('currency', 'ratesSource', 'excludeSavings', 'reserveGoals', 'lowBudgetThreshold') ORDER BY key").all();
  return out;
}

const dirty = (p: Phone) => (p.raw.prepare('SELECT COUNT(*) AS n FROM sync_rows WHERE dirty = 1').get() as { n: number }).n;
const id = (p: Phone, table: string, uid: string) => (p.raw.prepare(`SELECT id FROM ${table} WHERE uid = ?`).get(uid) as { id: number } | undefined)?.id;
const uidOf = (p: Phone, table: string, localId: number) => (p.raw.prepare(`SELECT uid FROM ${table} WHERE id = ?`).get(localId) as { uid: string }).uid;

describe('sync engine (two phones, one relay)', () => {
  it('brings a joining phone the family data and settings, and converges', async () => {
    const server = new FakeSyncServer();
    const a = await memoryDb();
    // Data entered before the family was created: pushed at the first sync.
    const acc = await insertAccount(a.db, cash);
    await insertTransaction(a.db, expense(acc, 200));
    await setSetting(a.db, 'currency', 'EUR');
    const access = await server.api().createFamily(KEYS.familyId, KEYS.authKey);
    await enableSync(a.db, { familyId: KEYS.familyId, deviceId: access.deviceId, serverUrl: 'x', serverEpoch: access.serverEpoch }, { shareSettings: true });
    const A = { ...a, token: access.deviceToken } as Phone;
    const report = await runSync({ db: a.db, api: server.api(access.deviceToken), keys: KEYS, random, lock: (w) => serialized(a.db, w), invoices: false });
    expect(report.pushed).toBe(3);

    const B = await phone(server, 'join');
    const r = await B.sync();
    expect(r.changed).toBe(3);
    expect(shared(B)).toEqual(shared(A));
    expect((await loadSnapshot(B.db)).settings.currency).toBe('EUR');
    expect(dirty(B)).toBe(0);
    expect(B.raw.prepare('SELECT applying FROM sync_state').get()).toEqual({ applying: 0 });
    // Received rows are not sent back.
    expect((await B.sync()).pushed).toBe(0);
  });

  it('keeps the latest edit of a row on both phones', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'create');
    const acc = await insertAccount(A.db, cash);
    await A.sync();
    const B = await phone(server, 'join');
    await B.sync();
    const accUid = uidOf(A, 'accounts', acc);

    // Offline on both: B edits last, B wins.
    await updateAccount(A.db, acc, { ...cash, name: 'Caisse A' });
    await new Promise((r) => setTimeout(r, 5));
    await updateAccount(B.db, id(B, 'accounts', accUid)!, { ...cash, name: 'Caisse B' });
    await A.sync();
    await B.sync();
    await A.sync();
    expect(shared(A)).toEqual(shared(B));
    expect((await loadSnapshot(A.db)).accounts[0].name).toBe('Caisse B');
    expect(dirty(A) + dirty(B)).toBe(0);
  });

  it('propagates a deletion, and brings back a parent still used on the other phone', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'create');
    const acc = await insertAccount(A.db, cash);
    const tx = await insertTransaction(A.db, expense(acc, 100));
    await A.sync();
    const B = await phone(server, 'join');
    await B.sync();
    const accUid = uidOf(A, 'accounts', acc);

    await deleteTransaction(B.db, id(B, 'transactions', uidOf(A, 'transactions', tx))!);
    await B.sync();
    await A.sync();
    expect((await loadSnapshot(A.db)).transactions).toEqual([]);

    // A deletes the (now empty) account while B, offline, spends from it.
    await deleteAccount(A.db, acc);
    await insertTransaction(B.db, expense(id(B, 'accounts', accUid)!, 50));
    await A.sync();
    await B.sync(); // B gets the deletion, keeps the account (its operation uses it) and re-sends it
    await A.sync(); // the account comes back on A, with B's operation
    expect(shared(A)).toEqual(shared(B));
    const s = await loadSnapshot(A.db);
    expect(s.accounts.map((a) => a.name)).toEqual(['Cash']);
    expect(s.transactions.map((t) => t.amount)).toEqual([50]);
  });

  it('settles a due date paid on both phones: the first payment stays, the other one is offered back', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'create');
    const acc = await insertAccount(A.db, cash);
    const rid = await insertRecurring(A.db, { ...RENT, accountId: acc });
    await A.sync();
    const B = await phone(server, 'join');
    await B.sync();

    const recA = (await loadSnapshot(A.db)).recurrings[0];
    const recB = (await loadSnapshot(B.db)).recurrings[0];
    const pay = { accountId: 0, date: '2026-12-05', amount: 300000, note: 'Loyer' };
    await payOccurrence(A.db, recA, '2026-12-05', { ...pay, accountId: acc });
    // A paid first (its clock is smaller): A's payment stays.
    await new Promise((r) => setTimeout(r, 5));
    await payOccurrence(B.db, recB, '2026-12-05', { ...pay, accountId: id(B, 'accounts', uidOf(A, 'accounts', acc))! });
    await A.sync();
    const report = await B.sync();
    await A.sync();

    expect(report.conflicts).toBe(1);
    expect(shared(A)).toEqual(shared(B));
    const s = await loadSnapshot(B.db);
    expect(s.records.filter((r) => r.recurringId === id(B, 'recurrings', uidOf(A, 'recurrings', rid)))).toHaveLength(1);
    expect(s.transactions).toHaveLength(1);
    const conflicts = await loadConflicts(B.db);
    expect(conflicts.map((c) => [c.recurringName, c.dueDate, c.payment?.amount])).toEqual([['Loyer', '2026-12-05', 300000]]);
    expect(await loadConflicts(A.db)).toEqual([]);

    // Both were real: B keeps its payment as an operation of its own.
    await keepConflictPayment(B.db, conflicts[0].id);
    await B.sync();
    await A.sync();
    expect(shared(A)).toEqual(shared(B));
    const after = await loadSnapshot(A.db);
    expect(after.transactions.map((t) => [t.amount, t.recurringId === null]).sort()).toEqual([
      [300000, false],
      [300000, true],
    ]);
  });

  it('holds a row whose parent comes on a later page', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'create');
    const acc = await insertAccount(A.db, cash);
    await A.sync();
    await insertTransaction(A.db, expense(acc, 100));
    await A.sync();
    // The account is rewritten after its operation: on the server it now comes after it.
    await updateAccount(A.db, acc, { ...cash, name: 'Caisse' });
    await A.sync();

    const B = await phone(server, 'join');
    await B.sync({ pullBatch: 1 });
    expect(shared(B)).toEqual(shared(A));
    expect(B.raw.prepare('SELECT COUNT(*) AS n FROM sync_pending').get()).toEqual({ n: 0 });
  });

  it('stops applying records of a newer app, keeps pushing, and resumes from the same place', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'create');
    await A.sync();
    const newer = { ...makeRecord('accounts', '9b1c4d3e-0000-4000-8000-000000000001', '1900000000000-0000-ffffffff', { name: 'X' }), schema: SYNC_SCHEMA + 1 };
    await server.api(A.token).push([encryptRecord(KEYS, newer, random(24))]);

    await insertAccount(A.db, cash);
    const report = await A.sync();
    expect(report.blocked).toBe(SYNC_SCHEMA + 1);
    expect(report.pushed).toBe(1);
    expect((await getSyncState(A.db)).cursor).toBe(0);
    expect((await getSyncState(A.db)).blockedSchema).toBe(SYNC_SCHEMA + 1);
  });

  it('skips a record it cannot authenticate', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'create');
    const other = deriveKeys(new Uint8Array(16).fill(9));
    const record = makeRecord('accounts', '9b1c4d3e-0000-4000-8000-000000000002', '1800000000000-0000-aaaaaaaa', null);
    await server.api(A.token).push([{ ...encryptRecord(other, record, random(24)), kid: encryptRecord(KEYS, record, random(24)).kid }]);
    const report = await A.sync();
    expect(report.rejected).toBe(1);
    expect((await getSyncState(A.db)).cursor).toBe(1);
  });

  it('notices a server that was emptied', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'create');
    await A.sync();
    const epoch = server.epoch;
    server.epoch = 'another';
    await expect(A.sync()).rejects.toBeInstanceOf(EpochChangedError);
    server.epoch = epoch;
  });

  it('does nothing while sync is off', async () => {
    const server = new FakeSyncServer();
    const { db } = await memoryDb();
    await insertAccount(db, cash);
    const report = await runSync({ db, api: server.api('x'), keys: KEYS, random, lock: (w) => serialized(db, w), invoices: false });
    expect(report.pushed).toBe(0);
    expect(server.calls).toBe(0);
  });

  it('re-creates the family on an emptied server, and both phones converge again', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'create');
    const acc = await insertAccount(A.db, cash);
    const gone = await insertTransaction(A.db, expense(acc, 10));
    await A.sync();
    const B = await phone(server, 'join');
    await B.sync();
    await deleteTransaction(B.db, id(B, 'transactions', uidOf(A, 'transactions', gone))!);
    await B.sync();
    await A.sync();

    server.wipe();
    // Changes made while the server was empty, on both phones.
    await insertTransaction(A.db, expense(acc, 20));
    await insertTransaction(B.db, expense(id(B, 'accounts', uidOf(A, 'accounts', acc))!, 30));
    await A.syncRecovering();
    await B.syncRecovering();
    await A.sync();

    expect(shared(A)).toEqual(shared(B));
    expect((await loadSnapshot(A.db)).transactions.map((t) => t.amount).sort()).toEqual([20, 30]);
    expect(dirty(A) + dirty(B)).toBe(0);
    // The deletion is on the new server too: a third phone does not get the operation back.
    const C = await phone(server, 'join');
    await C.sync();
    expect(shared(C)).toEqual(shared(A));
    expect((await getSyncState(A.db)).serverEpoch).toBe(server.epoch);
  });

  it('brings projects and their expenses to the other phone, and their edits back', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'create');
    const acc = await insertAccount(A.db, cash);
    const house = await insertProject(A.db, HOUSE);
    await insertTransaction(A.db, expense(acc, 200, house));
    await A.sync();
    const B = await phone(server, 'join');
    await B.sync();
    expect(shared(B)).toEqual(shared(A));
    const b = await loadSnapshot(B.db);
    expect(b.projects.map((p) => p.name)).toEqual(['Maison']);
    expect(b.transactions[0].projectId).toBe(b.projects[0].id);

    // B renames the project and adds an expense; A sees both.
    await updateProject(B.db, b.projects[0].id, { ...HOUSE, name: 'Maison Ivato', endDate: '2027-06-30' });
    await insertTransaction(B.db, expense(id(B, 'accounts', uidOf(A, 'accounts', acc))!, 300, b.projects[0].id));
    await B.sync();
    await A.sync();
    expect(shared(A)).toEqual(shared(B));
    const a = await loadSnapshot(A.db);
    expect(a.projects[0]).toMatchObject({ name: 'Maison Ivato', endDate: '2027-06-30' });
    expect(a.transactions.filter((t) => t.projectId === house).map((t) => t.amount).sort()).toEqual([200, 300]);

    // The records of this version carry schema 14: a phone still on 13 holds them back (blocked, "update").
    const stored = [...server.records.values()].flatMap((m) => [...m.values()]).map((env) => decryptRecord(KEYS, env));
    expect(stored.filter((r) => r.t === 'projects').map((r) => r.schema)).toEqual([SYNC_SCHEMA]);
    expect(SYNC_SCHEMA).toBe(14);

    // Deleted with its expenses on A: gone on B too, money back on the account.
    await deleteProject(A.db, house, { withExpenses: true });
    await A.sync();
    await B.sync();
    expect(shared(B)).toEqual(shared(A));
    expect((await loadSnapshot(B.db)).transactions).toEqual([]);
  });

  it('keeps an expense added offline to a project deleted on the other phone, without project', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'create');
    const acc = await insertAccount(A.db, cash);
    const house = await insertProject(A.db, HOUSE);
    await insertTransaction(A.db, expense(acc, 200, house));
    await A.sync();
    const B = await phone(server, 'join');
    await B.sync();
    const houseB = id(B, 'projects', uidOf(A, 'projects', house))!;

    // A deletes the project (keeping its expenses) while B, offline, spends on it.
    await deleteProject(A.db, house, { withExpenses: false });
    await insertTransaction(B.db, expense(id(B, 'accounts', uidOf(A, 'accounts', acc))!, 50, houseB));
    await A.sync();
    await B.sync();
    await A.sync();
    expect(shared(A)).toEqual(shared(B));
    // The project does not come back; no money is lost.
    for (const p of [A, B]) {
      const s = await loadSnapshot(p.db);
      expect(s.projects).toEqual([]);
      expect(s.transactions.map((t) => [t.amount, t.projectId]).sort()).toEqual([
        [200, null],
        [50, null],
      ]);
    }
    // A third phone gets the same.
    const C = await phone(server, 'join');
    await C.sync();
    expect(shared(C)).toEqual(shared(A));
  });

  it('keeps the project of an expense edited by a phone still on schema 13', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'create');
    const acc = await insertAccount(A.db, cash);
    const house = await insertProject(A.db, HOUSE);
    const tx = await insertTransaction(A.db, expense(acc, 200, house));
    await A.sync();
    // An older phone knows no project: its version of the operation has no project_uid.
    const accUid = uidOf(A, 'accounts', acc);
    const old = makeRecord('transactions', uidOf(A, 'transactions', tx), '1900000000000-0000-cccccccc', {
      type: 'expense', amount: 250, fee: 0, to_amount: null, category: 'food', note: 'edited', date: '2026-12-15', created_at: '',
      original_currency: null, original_amount: null, rate: null, rate_date: null,
      account_uid: accUid, to_account_uid: null, recurring_uid: null,
    });
    await server.api(A.token).push([encryptRecord(KEYS, { ...old, schema: 13 }, random(24))]);
    const report = await A.sync();
    expect(report.blocked).toBeNull();
    expect((await loadSnapshot(A.db)).transactions[0]).toMatchObject({ amount: 250, note: 'edited', projectId: house });
  });

  it('re-sends the projects after a server reset', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'create');
    const acc = await insertAccount(A.db, cash);
    await insertTransaction(A.db, expense(acc, 200, await insertProject(A.db, HOUSE)));
    await A.sync();
    server.wipe();
    await A.syncRecovering();
    const C = await phone(server, 'join');
    await C.sync();
    expect(shared(C)).toEqual(shared(A));
    expect((await loadSnapshot(C.db)).projects).toHaveLength(1);
  });

  it('erases on this phone only: the family keeps its data', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'create');
    await insertAccount(A.db, cash);
    await A.sync();
    const B = await phone(server, 'join');
    await B.sync();

    await eraseAllData(B.db);
    expect((await B.sync()).pushed).toBe(0);
    await A.sync();
    expect((await loadSnapshot(A.db)).accounts).toHaveLength(1);
    expect((await loadSnapshot(B.db)).accounts).toHaveLength(0);
  });

  it('restores a backup for the whole family, or here only', async () => {
    const server = new FakeSyncServer();
    const A = await phone(server, 'create');
    const acc = await insertAccount(A.db, cash);
    await A.sync();
    const B = await phone(server, 'join');
    await B.sync();
    const backup = await exportBackup(A.db);

    // Later changes, then the backup comes back for everyone.
    await updateAccount(A.db, acc, { ...cash, name: 'Renamed' });
    await insertAccount(A.db, { ...cash, name: 'Extra' });
    await A.sync();
    await B.sync();
    await restoreBackup(A.db, backup);
    await A.sync();
    await B.sync();
    expect(shared(B)).toEqual(shared(A));
    expect((await loadSnapshot(B.db)).accounts.map((a) => a.name)).toEqual(['Cash']);

    // Here only: B leaves first, nothing goes to the family.
    await disableSync(B.db);
    await restoreBackup(B.db, { ...backup, accounts: [] });
    await A.sync();
    expect((await loadSnapshot(A.db)).accounts.map((a) => a.name)).toEqual(['Cash']);
  });
});

