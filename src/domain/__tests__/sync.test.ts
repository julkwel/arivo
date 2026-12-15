import { describe, expect, it } from 'vitest';
import { HLC_ZERO, parseHlc, receive, tick } from '../sync/hlc';
import { planBatch, type LocalMeta, type LocalView, type Op } from '../sync/plan';
import { fromWireRow, makeRecord, parseRecord, recordKey, SYNC_SCHEMA, toWireRow, type SyncRecord, type WireRow } from '../sync/records';
import { referencing, SYNC_TABLES, tableRank, tableSpec, type SyncTable } from '../sync/tables';

/** A clock at second s, counter c, of phone n. */
const h = (s: number, c = 0, n = 'aaaaaaaa') => `${String(s * 1000).padStart(13, '0')}-${String(c).padStart(4, '0')}-${n}`;

/** A phone's database as the plan sees it: rows by uid (foreign keys as uids) and their last clock. */
class Phone implements LocalView {
  rows = new Map<string, { t: SyncTable; uid: string; row: WireRow }>();
  metas = new Map<string, LocalMeta>();

  put(t: SyncTable, uid: string, hlc: string, row: WireRow = {}) {
    this.rows.set(recordKey(t, uid), { t, uid, row });
    this.metas.set(recordKey(t, uid), { hlc, deleted: false });
    return this;
  }
  tombstone(t: SyncTable, uid: string, hlc: string) {
    this.rows.delete(recordKey(t, uid));
    this.metas.set(recordKey(t, uid), { hlc, deleted: true });
    return this;
  }
  meta(t: SyncTable, uid: string) {
    return this.metas.get(recordKey(t, uid)) ?? null;
  }
  exists(t: SyncTable, uid: string) {
    return this.rows.has(recordKey(t, uid));
  }
  children(t: SyncTable, uid: string) {
    return referencing(t)
      .filter(({ fk }) => fk.onDelete !== 'setNull')
      .flatMap(({ table, fk }) =>
        [...this.rows.values()].filter((r) => r.t === table && r.row[fk.field] === uid).map((r) => ({ t: table, uid: r.uid, field: fk.field })),
      );
  }
  recordAt(recurringUid: string, dueDate: string) {
    const r = [...this.rows.values()].find((x) => x.t === 'occurrence_records' && x.row.recurring_uid === recurringUid && x.row.due_date === dueDate);
    return r ? { uid: r.uid, hlc: this.meta(r.t, r.uid)!.hlc, transactionUid: (r.row.transaction_uid as string | null) ?? null } : null;
  }
}

const up = (t: SyncTable, uid: string, hlc: string, row: WireRow = {}): SyncRecord => makeRecord(t, uid, hlc, row);
const del = (t: SyncTable, uid: string, hlc: string): SyncRecord => makeRecord(t, uid, hlc, null);
const tx = (account: string, extra: WireRow = {}): WireRow => ({ account_uid: account, to_account_uid: null, recurring_uid: null, invoice_uid: null, ...extra });
const rec = (recurring: string, due: string, transaction: string | null): WireRow => ({
  recurring_uid: recurring,
  due_date: due,
  status: transaction ? 'paid' : 'skipped',
  transaction_uid: transaction,
});

/** Ops in a short readable form: "upsert accounts a1". */
const show = (ops: Op[]) => ops.map((o) => ('record' in o ? `${o.kind} ${o.record.t} ${o.record.uid}` : `${o.kind} ${o.t} ${o.uid}`));
const final = { final: true };

describe('hybrid logical clock', () => {
  it('follows the wall clock, and counts when it is behind', () => {
    expect(tick(HLC_ZERO, 1765800000123, 'ab12cd34')).toBe('1765800000123-0000-ab12cd34');
    expect(tick('1765800000123-0000-ab12cd34', 1765800000123, 'ab12cd34')).toBe('1765800000123-0001-ab12cd34');
    // A phone one hour late does not go back in time.
    expect(tick('1765800000123-0007-ffffffff', 1765796400000, 'ab12cd34')).toBe('1765800000123-0008-ab12cd34');
    expect(tick('1765800000123-9999-ab12cd34', 0, 'ab12cd34')).toBe('1765800000124-0000-ab12cd34');
  });

  it('moves past a clock received, and compares as strings', () => {
    const remote = h(2000, 3, 'bbbbbbbb');
    const local = receive(h(1000), remote);
    expect(local).toBe(remote);
    expect(receive(remote, h(1000))).toBe(remote);
    const next = tick(local, 1000 * 1000, 'aaaaaaaa');
    expect(next > remote).toBe(true);
    expect(parseHlc(next)).toEqual({ ms: 2000 * 1000, counter: 4, node: 'aaaaaaaa' });
    expect(h(9) < h(10)).toBe(true);
  });
});

describe('sync tables', () => {
  it('lists parents before their children', () => {
    for (const s of SYNC_TABLES) for (const f of s.fks) expect(tableRank(f.table), `${s.name}.${f.column}`).toBeLessThan(tableRank(s.name));
  });
});

describe('sync records', () => {
  const spec = tableSpec('transactions');
  const local = {
    id: 7,
    uid: 'tx1',
    type: 'expense',
    amount: 15000,
    fee: 0,
    to_amount: null,
    account_id: 1,
    to_account_id: null,
    category: 'food',
    note: 'Riz',
    date: '2026-12-15',
    created_at: '2026-12-15T08:00:00Z',
    recurring_id: 3,
    original_currency: null,
    original_amount: null,
    rate: null,
    rate_date: null,
    invoice_id: null,
  };
  const uids: Record<string, string> = { 'accounts 1': 'acc1', 'recurrings 3': 'rec3' };
  const ids: Record<string, number> = { 'accounts acc1': 11, 'recurrings rec3': 33 };

  it('sends foreign keys as uids and brings them back as local ids', () => {
    const row = toWireRow(spec, local, (t, id) => uids[`${t} ${id}`] ?? null);
    expect(row).toMatchObject({ account_uid: 'acc1', recurring_uid: 'rec3', invoice_uid: null, amount: 15000, note: 'Riz' });
    expect(row).not.toHaveProperty('id');
    expect(row).not.toHaveProperty('account_id');
    const back = fromWireRow(spec, row, (t, uid) => ids[`${t} ${uid}`] ?? null);
    expect(back.missing).toEqual([]);
    expect(back.values).toMatchObject({ account_id: 11, recurring_id: 33, invoice_id: null, amount: 15000 });
    expect(() => toWireRow(spec, { ...local, account_id: 99 }, () => null)).toThrow(/no uid/);
  });

  it('reports the parents not on this phone', () => {
    const row = toWireRow(spec, local, (t, id) => uids[`${t} ${id}`] ?? null);
    expect(fromWireRow(spec, row, () => null).missing).toEqual([
      { column: 'account_id', table: 'accounts', uid: 'acc1' },
      { column: 'recurring_id', table: 'recurrings', uid: 'rec3' },
    ]);
  });

  it('checks a decrypted record', () => {
    const row = toWireRow(spec, local, (t, id) => uids[`${t} ${id}`] ?? null);
    const good = makeRecord('transactions', 'tx1', h(1), row);
    expect(parseRecord(JSON.parse(JSON.stringify(good)))).toEqual(good);
    expect(parseRecord(del('accounts', 'a1', h(1)))).toMatchObject({ deleted: true, row: null });
    expect(() => parseRecord({ ...good, t: 'sync_state' })).toThrow(/table/);
    expect(() => parseRecord({ ...good, hlc: '12' })).toThrow(/clock/);
    expect(() => parseRecord({ ...good, row: { ...row, amount: { $gt: 1 } } })).toThrow(/value of amount/);
    expect(() => parseRecord({ ...good, row: { ...row, id: 1 } })).toThrow(/field id/);
    const { note: _n, ...withoutNote } = row;
    expect(() => parseRecord({ ...good, row: withoutNote })).toThrow(/missing note/);
    // Only the shared settings travel: a record cannot set the PIN of the other phones.
    expect(parseRecord(up('settings', 'currency', h(1), { value: 'EUR' })).uid).toBe('currency');
    expect(() => parseRecord(up('settings', 'pinHash', h(1), { value: 'x' }))).toThrow(/setting/);
    // Newer schema: passes, the plan holds it back.
    expect(parseRecord({ ...good, schema: SYNC_SCHEMA + 1, row: { ...row, tip: 5 } }).schema).toBe(SYNC_SCHEMA + 1);
  });
});

describe('planBatch: last write wins, per record', () => {
  it('applies newer versions and ignores older or equal ones', () => {
    const phone = new Phone().put('accounts', 'a1', h(5)).put('accounts', 'a2', h(5)).put('accounts', 'a3', h(5));
    const plan = planBatch([up('accounts', 'a1', h(6)), up('accounts', 'a2', h(4)), up('accounts', 'a3', h(5)), up('accounts', 'new', h(1))], phone, final);
    expect(show(plan.ops)).toEqual(['upsert accounts a1', 'upsert accounts new']);
    expect(plan.seen).toBe(h(6));
  });

  it('keeps the latest of two versions of a row in one batch', () => {
    const plan = planBatch([up('accounts', 'a1', h(7), { name: 'B' }), up('accounts', 'a1', h(6), { name: 'A' })], new Phone(), final);
    expect(plan.ops).toHaveLength(1);
    expect((plan.ops[0] as { record: SyncRecord }).record.row).toEqual({ name: 'B' });
  });

  it('a phone with a late clock still wins with a later change', () => {
    // Phone B is an hour late but has seen A's change (h 3600): its next change comes after it.
    const bClock = tick(receive(HLC_ZERO, h(3600, 0, 'aaaaaaaa')), 5 * 1000, 'bbbbbbbb');
    const phoneA = new Phone().put('accounts', 'a1', h(3600));
    expect(show(planBatch([up('accounts', 'a1', bClock)], phoneA, final).ops)).toEqual(['upsert accounts a1']);
  });
});

describe('planBatch: §3.3.1 deletion against a concurrent change', () => {
  it('the latest clock wins, deletion or not', () => {
    const phone = new Phone().put('loans', 'l1', h(5)).put('loans', 'l2', h(9));
    expect(show(planBatch([del('loans', 'l1', h(6)), del('loans', 'l2', h(8))], phone, final).ops)).toEqual(['delete loans l1']);
    // A deleted row comes back if it was changed later elsewhere.
    const gone = new Phone().tombstone('loans', 'l1', h(5));
    expect(show(planBatch([up('loans', 'l1', h(6))], gone, final).ops)).toEqual(['upsert loans l1']);
  });

  it('brings back an account deleted elsewhere while an operation here still uses it', () => {
    const phone = new Phone().put('accounts', 'a1', h(1)).put('transactions', 't1', h(5), tx('a1'));
    const plan = planBatch([del('accounts', 'a1', h(6))], phone, final);
    expect(show(plan.ops)).toEqual(['touch accounts a1']);
  });

  it('waits for the rest of the pull before bringing it back', () => {
    const phone = new Phone().put('accounts', 'a1', h(1)).put('transactions', 't1', h(5), tx('a1'));
    const plan = planBatch([del('accounts', 'a1', h(6))], phone, { final: false });
    expect(plan.ops).toEqual([]);
    expect(plan.deferred.map((r) => r.uid)).toEqual(['a1']);
    // Next page: the operation was deleted too, the account can go.
    const next = planBatch([...plan.deferred, del('transactions', 't1', h(6, 1))], phone, final);
    expect(show(next.ops)).toEqual(['delete transactions t1', 'delete accounts a1']);
  });

  it('deletes a loan with its repayments when they are deleted too', () => {
    const phone = new Phone().put('loans', 'l1', h(1)).put('loan_repayments', 'r1', h(1), { loan_uid: 'l1' }).put('loan_repayments', 'r2', h(1), { loan_uid: 'l1' });
    const deletions = [del('loan_repayments', 'r1', h(6)), del('loan_repayments', 'r2', h(6, 1)), del('loans', 'l1', h(6, 2))];
    expect(show(planBatch(deletions, phone, final).ops)).toEqual(['delete loan_repayments r1', 'delete loan_repayments r2', 'delete loans l1']);
    // A repayment typed here meanwhile keeps the loan.
    phone.put('loan_repayments', 'r3', h(4), { loan_uid: 'l1' });
    expect(show(planBatch(deletions, phone, final).ops)).toEqual(['delete loan_repayments r1', 'delete loan_repayments r2', 'touch loans l1']);
  });

  it('lets an account go when its operation moves to another account in the same batch', () => {
    const phone = new Phone().put('accounts', 'a1', h(1)).put('accounts', 'a2', h(1)).put('transactions', 't1', h(1), tx('a1'));
    const plan = planBatch([up('transactions', 't1', h(6), tx('a2')), del('accounts', 'a1', h(7))], phone, final);
    expect(show(plan.ops)).toEqual(['upsert transactions t1', 'delete accounts a1']);
  });

  it('keeps the parent of an operation arriving in the same batch', () => {
    const phone = new Phone().put('accounts', 'a1', h(1));
    const plan = planBatch([del('accounts', 'a1', h(6)), up('transactions', 't9', h(5), tx('a1'))], phone, final);
    expect(show(plan.ops)).toEqual(['upsert transactions t9', 'touch accounts a1']);
  });

  it('does not keep a parent for a set-null link: SQLite unlinks the child', () => {
    const phone = new Phone().put('recurrings', 'rc', h(1)).put('credits', 'c1', h(1), { recurring_uid: 'rc' });
    expect(show(planBatch([del('recurrings', 'rc', h(6))], phone, final).ops)).toEqual(['delete recurrings rc']);
  });
});

describe('planBatch: §3.3.2 double payment of a recurring', () => {
  const base = () => new Phone().put('accounts', 'a1', h(1)).put('recurrings', 'loyer', h(1), { account_uid: 'a1', to_account_uid: null });

  it('drops the payment made here when the other phone paid first', () => {
    const phone = base().put('transactions', 'txB', h(20), tx('a1', { recurring_uid: 'loyer' })).put('occurrence_records', 'recB', h(20, 1), rec('loyer', '2026-12-05', 'txB'));
    const plan = planBatch(
      [up('transactions', 'txA', h(10), tx('a1', { recurring_uid: 'loyer' })), up('occurrence_records', 'recA', h(10, 1), rec('loyer', '2026-12-05', 'txA'))],
      phone,
      final,
    );
    expect(show(plan.ops)).toEqual(['drop occurrence_records recB', 'upsert transactions txA', 'upsert occurrence_records recA', 'drop transactions txB']);
    expect(plan.conflicts).toEqual([
      { recurringUid: 'loyer', dueDate: '2026-12-05', kept: 'recA', dropped: 'recB', droppedTransaction: 'txB', droppedHere: true },
    ]);
  });

  it('ignores the payment received when the one made here came first, and tells the family', () => {
    const phone = base().put('transactions', 'txA', h(10), tx('a1', { recurring_uid: 'loyer' })).put('occurrence_records', 'recA', h(10, 1), rec('loyer', '2026-12-05', 'txA'));
    const plan = planBatch(
      [up('transactions', 'txB', h(20), tx('a1', { recurring_uid: 'loyer' })), up('occurrence_records', 'recB', h(20, 1), rec('loyer', '2026-12-05', 'txB'))],
      phone,
      final,
    );
    expect(show(plan.ops)).toEqual(['drop occurrence_records recB', 'drop transactions txB']);
    expect(plan.conflicts[0]).toMatchObject({ kept: 'recA', dropped: 'recB', droppedHere: false });
  });

  it('decides the same way on every phone, ties broken by uid', () => {
    const records = [up('occurrence_records', 'zzz', h(10), rec('loyer', '2026-12-05', null)), up('occurrence_records', 'aaa', h(10), rec('loyer', '2026-12-05', null))];
    const third = planBatch(records, base(), final);
    expect(show(third.ops)).toEqual(['drop occurrence_records zzz', 'upsert occurrence_records aaa']);
    expect(third.conflicts[0]).toMatchObject({ kept: 'aaa', dropped: 'zzz', droppedTransaction: null });
  });

  it('is no conflict when the record of this phone was reset (deleted) in the meantime', () => {
    const phone = base().put('occurrence_records', 'old', h(5), rec('loyer', '2026-12-05', null));
    const plan = planBatch([del('occurrence_records', 'old', h(8)), up('occurrence_records', 'new', h(9), rec('loyer', '2026-12-05', null))], phone, final);
    expect(show(plan.ops)).toEqual(['delete occurrence_records old', 'upsert occurrence_records new']);
    expect(plan.conflicts).toEqual([]);
  });
});

describe('planBatch: §3.3.3 parent not arrived yet', () => {
  it('writes parents before children within a batch', () => {
    const plan = planBatch(
      [
        up('occurrence_records', 'r1', h(4), rec('rc', '2026-12-05', 't1')),
        up('transactions', 't1', h(3), tx('a1', { recurring_uid: 'rc' })),
        up('recurrings', 'rc', h(2), { account_uid: 'a1', to_account_uid: null }),
        up('accounts', 'a1', h(1)),
      ],
      new Phone(),
      final,
    );
    expect(show(plan.ops)).toEqual(['upsert accounts a1', 'upsert recurrings rc', 'upsert transactions t1', 'upsert occurrence_records r1']);
  });

  it('holds a child whose parent is missing, and its own children with it', () => {
    const plan = planBatch(
      [up('transactions', 't1', h(3), tx('a1')), up('occurrence_records', 'r1', h(4), rec('rc', '2026-12-05', 't1')), up('recurrings', 'rc', h(2), { account_uid: null, to_account_uid: null })],
      new Phone(),
      final,
    );
    expect(show(plan.ops)).toEqual(['upsert recurrings rc']);
    expect(plan.pending.map((r) => r.uid).sort()).toEqual(['r1', 't1']);
  });

  it('holds an operation on an account deleted here: the other phone will bring the account back', () => {
    const phone = new Phone().tombstone('accounts', 'a1', h(5));
    const plan = planBatch([up('transactions', 't1', h(4), tx('a1'))], phone, final);
    expect(plan.ops).toEqual([]);
    expect(plan.pending.map((r) => r.uid)).toEqual(['t1']);
  });

  it('unlinks a set-null parent that is gone, waits for one that may still come', () => {
    const phone = new Phone().put('accounts', 'a1', h(1)).tombstone('recurrings', 'rc', h(5));
    const gone = planBatch([up('transactions', 't1', h(4), tx('a1', { recurring_uid: 'rc' }))], phone, { final: false });
    expect(gone.ops).toEqual([{ kind: 'upsert', record: expect.objectContaining({ uid: 't1' }), nullify: ['recurring_uid'] }]);

    // An invoice photo not synced (option off on the other phone): waits during the pull, unlinked at the end.
    const photo = up('transactions', 't2', h(4), tx('a1', { invoice_uid: 'inv' }));
    expect(planBatch([photo], phone, { final: false }).pending.map((r) => r.uid)).toEqual(['t2']);
    expect(planBatch([photo], phone, final).ops).toEqual([{ kind: 'upsert', record: photo, nullify: ['invoice_uid'] }]);
  });
});

describe('planBatch: §3.3.4 newer schema elsewhere', () => {
  it('applies nothing from a batch holding a record of a newer schema', () => {
    const newer = { ...up('accounts', 'a2', h(2)), schema: SYNC_SCHEMA + 1 };
    const plan = planBatch([up('accounts', 'a1', h(1)), newer], new Phone(), final);
    expect(plan.blocked).toBe(SYNC_SCHEMA + 1);
    expect(plan.ops).toEqual([]);
    expect(plan.pending).toEqual([]);
  });
});
