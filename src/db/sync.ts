import type { SQLiteDatabase } from 'expo-sqlite';
import { HLC_ZERO, receive, tick, type Hlc } from '../domain/sync/hlc';
import type { DoublePayment, LocalMeta, LocalView, Plan } from '../domain/sync/plan';
import { fromWireRow, makeRecord, parseRecord, recordKey, toWireRow, type SqlValue, type SyncRecord, type WireRow } from '../domain/sync/records';
import { referencing, SYNC_TABLES, tableRank, tableSpec, type SyncTable } from '../domain/sync/tables';
import { LEAVE_FAMILY_SQL } from './repository';

/**
 * The database side of the family sync (docs/sync-famille.md §5.4): what to push, the local
 * view the plan decides on, and the application of a plan. No network, no crypto here.
 */

export interface SyncState {
  enabled: boolean;
  familyId: string | null;
  deviceId: string | null;
  serverUrl: string | null;
  serverEpoch: string | null;
  cursor: number;
  node: string;
  hlc: Hlc;
  lastSync: string | null;
  lastError: string | null;
  blockedSchema: number | null;
}

interface SyncStateRow {
  enabled: number;
  family_id: string | null;
  device_id: string | null;
  server_url: string | null;
  server_epoch: string | null;
  cursor: number;
  node: string;
  hlc: string;
  last_sync: string | null;
  last_error: string | null;
  blocked_schema: number | null;
}

export async function getSyncState(db: SQLiteDatabase): Promise<SyncState> {
  const r = (await db.getFirstAsync<SyncStateRow>('SELECT * FROM sync_state WHERE id = 1'))!;
  return {
    enabled: r.enabled === 1,
    familyId: r.family_id,
    deviceId: r.device_id,
    serverUrl: r.server_url,
    serverEpoch: r.server_epoch,
    cursor: r.cursor,
    node: r.node,
    hlc: r.hlc,
    lastSync: r.last_sync,
    lastError: r.last_error,
    blockedSchema: r.blocked_schema,
  };
}

export interface FamilyLink {
  familyId: string;
  deviceId: string;
  serverUrl: string;
  serverEpoch: string;
}

/**
 * This phone enters a family: from now on its changes are noted, and every row it has is marked
 * to push. A phone joining an existing family keeps its settings to itself: the family's ones
 * arrive with the pull instead of being overwritten by the newcomer's defaults.
 */
export async function enableSync(db: SQLiteDatabase, link: FamilyLink, { shareSettings }: { shareSettings: boolean }, nowMs = Date.now()) {
  await db.withTransactionAsync(async () => {
    await db.execAsync('DELETE FROM sync_rows; DELETE FROM sync_pending; DELETE FROM sync_conflicts;');
    const hlc = await nextHlc(db, nowMs);
    for (const spec of SYNC_TABLES) {
      if (spec.name === 'settings') {
        if (!shareSettings) continue;
        await db.runAsync(
          `INSERT INTO sync_rows (tbl, uid, hlc, dirty, deleted) SELECT 'settings', key, ?, 1, 0 FROM settings WHERE key IN (${SHARED_PLACEHOLDERS})`,
          hlc,
          ...SHARED_KEYS,
        );
      } else {
        await db.runAsync(`INSERT INTO sync_rows (tbl, uid, hlc, dirty, deleted) SELECT '${spec.name}', uid, ?, 1, 0 FROM ${spec.name}`, hlc);
      }
    }
    await db.runAsync(
      `UPDATE sync_state SET enabled = 1, applying = 0, family_id = ?, device_id = ?, server_url = ?, server_epoch = ?, cursor = 0,
       last_sync = NULL, last_error = NULL, blocked_schema = NULL WHERE id = 1`,
      link.familyId,
      link.deviceId,
      link.serverUrl,
      link.serverEpoch,
    );
  });
}

/**
 * The server was emptied or replaced (docs §7.2): this phone has a new access, starts again from
 * cursor 0 and pushes everything it knows, each row with its own clock (deletions included), so
 * phones recovering at the same time converge instead of overwriting each other.
 */
export async function resetForNewServer(db: SQLiteDatabase, deviceId: string, serverEpoch: string, nowMs = Date.now()) {
  await db.withTransactionAsync(async () => {
    await db.runAsync('UPDATE sync_rows SET dirty = 1');
    let hlc: Hlc | null = null;
    for (const spec of SYNC_TABLES) {
      // Rows never noted (there should be none): they get a clock now.
      const sql =
        spec.name === 'settings'
          ? `SELECT key AS uid FROM settings WHERE key IN (${SHARED_PLACEHOLDERS}) AND key NOT IN (SELECT uid FROM sync_rows WHERE tbl = 'settings')`
          : `SELECT uid FROM ${spec.name} WHERE uid NOT IN (SELECT uid FROM sync_rows WHERE tbl = '${spec.name}')`;
      const missing = await db.getAllAsync<{ uid: string }>(sql, ...(spec.name === 'settings' ? SHARED_KEYS : []));
      for (const m of missing) {
        hlc ??= await nextHlc(db, nowMs);
        await db.runAsync('INSERT INTO sync_rows (tbl, uid, hlc, dirty, deleted) VALUES (?, ?, ?, 1, 0)', spec.name, m.uid, hlc);
      }
    }
    await db.runAsync(
      'UPDATE sync_state SET device_id = ?, server_epoch = ?, cursor = 0, last_error = NULL WHERE id = 1',
      deviceId,
      serverEpoch,
    );
  });
}

/** Whether this phone holds data of its own (joining then asks: merge or replace). */
export async function hasFamilyData(db: SQLiteDatabase): Promise<boolean> {
  for (const spec of SYNC_TABLES) {
    if (spec.name === 'settings') continue;
    if (await db.getFirstAsync(`SELECT 1 AS x FROM ${spec.name} LIMIT 1`)) return true;
  }
  return false;
}

/**
 * Empties the shared tables before joining in "replace" mode; the phone's own settings stay.
 * Only while out of a family: nothing is noted.
 */
export async function clearFamilyData(db: SQLiteDatabase) {
  const state = await getSyncState(db);
  if (state.enabled) throw new Error('still in a family');
  await db.withTransactionAsync(async () => {
    for (const spec of [...SYNC_TABLES].reverse()) if (spec.name !== 'settings') await db.execAsync(`DELETE FROM ${spec.name}`);
  });
}

/** Leaves the family: the data stays on the phone, nothing is noted or sent any more. */
export async function disableSync(db: SQLiteDatabase) {
  await db.withTransactionAsync(() => db.execAsync(LEAVE_FAMILY_SQL));
}

export async function setSyncStatus(db: SQLiteDatabase, status: { lastSync?: string; lastError?: string | null; blockedSchema?: number | null }) {
  if (status.lastSync !== undefined) await db.runAsync('UPDATE sync_state SET last_sync = ? WHERE id = 1', status.lastSync);
  if (status.lastError !== undefined) await db.runAsync('UPDATE sync_state SET last_error = ? WHERE id = 1', status.lastError);
  if (status.blockedSchema !== undefined) await db.runAsync('UPDATE sync_state SET blocked_schema = ? WHERE id = 1', status.blockedSchema);
}

const SHARED_KEYS = ['currency', 'ratesSource', 'excludeSavings', 'reserveGoals', 'lowBudgetThreshold'];
const SHARED_PLACEHOLDERS = SHARED_KEYS.map(() => '?').join(', ');

/** Ticks this phone's clock from TS (same rule as the triggers) and saves it. */
async function nextHlc(db: SQLiteDatabase, nowMs: number): Promise<Hlc> {
  const s = (await db.getFirstAsync<{ hlc: string; node: string }>('SELECT hlc, node FROM sync_state WHERE id = 1'))!;
  const hlc = tick(s.hlc, nowMs, s.node);
  await db.runAsync('UPDATE sync_state SET hlc = ? WHERE id = 1', hlc);
  return hlc;
}

// Push

export interface PushOptions {
  /** Invoice photos travel only when the user turned the option on (docs §4.4). */
  invoices: boolean;
}

export interface DirtyRow {
  tbl: SyncTable;
  uid: string;
  hlc: string;
  deleted: number;
}

/**
 * The rows to push, in an order that never makes a parent come back by mistake on the other
 * phones: writes parents first, then deletions children first.
 */
export async function listDirty(db: SQLiteDatabase, { invoices }: PushOptions): Promise<DirtyRow[]> {
  const rows = await db.getAllAsync<DirtyRow>('SELECT tbl, uid, hlc, deleted FROM sync_rows WHERE dirty = 1');
  const order = (r: DirtyRow) => (r.deleted ? 100 - tableRank(r.tbl) : tableRank(r.tbl));
  return rows.filter((r) => invoices || r.tbl !== 'invoices').sort((a, b) => order(a) - order(b) || (a.hlc < b.hlc ? -1 : 1));
}

/** The records of these rows, as they are now (a row deleted since is sent as a deletion). */
export async function readRecords(db: SQLiteDatabase, rows: DirtyRow[], options: PushOptions): Promise<SyncRecord[]> {
  const records: SyncRecord[] = [];
  for (const r of rows) {
    const current = await db.getFirstAsync<{ hlc: string; deleted: number }>('SELECT hlc, deleted FROM sync_rows WHERE tbl = ? AND uid = ?', r.tbl, r.uid);
    if (!current) continue;
    const row = current.deleted ? null : await readWireRow(db, r.tbl, r.uid, options);
    records.push(makeRecord(r.tbl, r.uid, current.hlc, row));
  }
  return records;
}

/** A local row as sent; null if it is gone (sent as a deletion). */
async function readWireRow(db: SQLiteDatabase, t: SyncTable, uid: string, { invoices }: PushOptions): Promise<WireRow | null> {
  if (t === 'settings') {
    const s = await db.getFirstAsync<{ value: string }>('SELECT value FROM settings WHERE key = ?', uid);
    return s ? { value: s.value } : null;
  }
  const spec = tableSpec(t);
  const local = await db.getFirstAsync<Record<string, SqlValue>>(`SELECT * FROM ${t} WHERE uid = ?`, uid);
  if (!local) return null;
  const uids = new Map<string, string | null>();
  for (const f of spec.fks) {
    const id = local[f.column];
    if (id == null) continue;
    const parent = await db.getFirstAsync<{ uid: string }>(`SELECT uid FROM ${f.table} WHERE id = ?`, id);
    uids.set(`${f.table}:${id}`, parent?.uid ?? null);
  }
  const row = toWireRow(spec, local, (table, id) => uids.get(`${table}:${id}`) ?? null);
  if (t === 'transactions' && !invoices) delete row.invoice_uid;
  return row;
}

/** The server kept these versions: clean, unless the row changed again meanwhile. */
export async function markPushed(db: SQLiteDatabase, records: SyncRecord[]) {
  await db.withTransactionAsync(async () => {
    for (const r of records) await db.runAsync('UPDATE sync_rows SET dirty = 0 WHERE tbl = ? AND uid = ? AND hlc = ?', r.t, r.uid, r.hlc);
  });
}

// Pull

export async function loadPending(db: SQLiteDatabase): Promise<SyncRecord[]> {
  const rows = await db.getAllAsync<{ record: string }>('SELECT record FROM sync_pending');
  return rows.map((r) => parseRecord(JSON.parse(r.record)));
}

/** The local facts planBatch needs about a batch, read beforehand (the plan is synchronous). */
export async function loadView(db: SQLiteDatabase, batch: SyncRecord[]): Promise<LocalView> {
  const metas = new Map<string, LocalMeta | null>();
  const existing = new Map<string, boolean>();
  const children = new Map<string, { t: SyncTable; uid: string; field: string }[]>();
  const holders = new Map<string, { uid: string; hlc: Hlc; transactionUid: string | null } | null>();

  const exists = async (t: SyncTable, uid: string) => {
    const k = recordKey(t, uid);
    if (existing.has(k)) return;
    const sql = t === 'settings' ? 'SELECT 1 AS x FROM settings WHERE key = ?' : `SELECT 1 AS x FROM ${t} WHERE uid = ?`;
    existing.set(k, !!(await db.getFirstAsync(sql, uid)));
  };
  const meta = async (t: SyncTable, uid: string) => {
    const k = recordKey(t, uid);
    if (metas.has(k)) return;
    const m = await db.getFirstAsync<{ hlc: string; deleted: number }>('SELECT hlc, deleted FROM sync_rows WHERE tbl = ? AND uid = ?', t, uid);
    metas.set(k, m ? { hlc: m.hlc, deleted: m.deleted === 1 } : null);
  };

  for (const r of batch) {
    await meta(r.t, r.uid);
    await exists(r.t, r.uid);
    for (const f of tableSpec(r.t).fks) {
      const parent = r.row?.[f.field];
      if (parent == null) continue;
      await meta(f.table, String(parent));
      await exists(f.table, String(parent));
    }
    if (r.deleted) {
      const list: { t: SyncTable; uid: string; field: string }[] = [];
      for (const { table, fk } of referencing(r.t)) {
        if (fk.onDelete === 'setNull') continue;
        const rows = await db.getAllAsync<{ uid: string }>(
          `SELECT c.uid FROM ${table} c JOIN ${r.t} p ON c.${fk.column} = p.id WHERE p.uid = ?`,
          r.uid,
        );
        list.push(...rows.map((c) => ({ t: table, uid: c.uid, field: fk.field })));
      }
      children.set(recordKey(r.t, r.uid), list);
    }
    if (r.t === 'occurrence_records' && r.row) {
      const k = `${r.row.recurring_uid}|${r.row.due_date}`;
      if (!holders.has(k)) {
        const h = await db.getFirstAsync<{ uid: string; hlc: string | null; tuid: string | null }>(
          `SELECT o.uid, s.hlc, t.uid AS tuid FROM occurrence_records o
           JOIN recurrings r ON o.recurring_id = r.id
           LEFT JOIN transactions t ON o.transaction_id = t.id
           LEFT JOIN sync_rows s ON s.tbl = 'occurrence_records' AND s.uid = o.uid
           WHERE r.uid = ? AND o.due_date = ?`,
          r.row.recurring_uid,
          r.row.due_date,
        );
        holders.set(k, h ? { uid: h.uid, hlc: h.hlc ?? HLC_ZERO, transactionUid: h.tuid } : null);
      }
    }
  }

  return {
    meta: (t, uid) => metas.get(recordKey(t, uid)) ?? null,
    exists: (t, uid) => existing.get(recordKey(t, uid)) ?? false,
    children: (t, uid) => children.get(recordKey(t, uid)) ?? [],
    recordAt: (recurringUid, dueDate) => holders.get(`${recurringUid}|${dueDate}`) ?? null,
  };
}

export interface ApplyResult {
  /** Rows written or deleted here: the screens reload. */
  changed: number;
  /** Payments of this phone dropped for a double payment (banner). */
  conflicts: number;
}

/**
 * Applies a plan in one transaction, with the new cursor and what stays waiting: a crash
 * replays the page. Received rows are written with `applying = 1` (not noted); drops and
 * touches are this phone's own changes, with a clock after everything seen.
 */
export async function applyPlan(db: SQLiteDatabase, plan: Plan, cursor: number, nowMs = Date.now()): Promise<ApplyResult> {
  const result: ApplyResult = { changed: 0, conflicts: 0 };
  await db.withTransactionAsync(async () => {
    await db.execAsync('PRAGMA defer_foreign_keys = ON');
    if (plan.seen) {
      const s = (await db.getFirstAsync<{ hlc: string }>('SELECT hlc FROM sync_state WHERE id = 1'))!;
      await db.runAsync('UPDATE sync_state SET hlc = ? WHERE id = 1', receive(s.hlc, plan.seen));
    }
    // Before the drops: the payment is still here to be kept aside.
    for (const c of plan.conflicts.filter((c) => c.droppedHere)) {
      await keepConflict(db, c, nowMs);
      result.conflicts++;
    }
    for (const op of plan.ops) {
      if (op.kind === 'upsert') {
        await applying(db, true);
        await upsert(db, op.record, op.nullify);
        await noteApplied(db, op.record);
      } else if (op.kind === 'delete') {
        await applying(db, true);
        await removeRow(db, op.record.t, op.record.uid);
        await noteApplied(db, op.record);
      } else if (op.kind === 'drop') {
        await applying(db, false);
        // The trigger notes the deletion; a row never written here gets its tombstone by hand.
        if (!(await removeRow(db, op.t, op.uid))) await noteLocal(db, op.t, op.uid, true, nowMs);
      } else {
        await applying(db, false);
        await noteLocal(db, op.t, op.uid, false, nowMs);
      }
      result.changed++;
    }
    await applying(db, false);
    await db.execAsync('DELETE FROM sync_pending');
    for (const r of [...plan.pending, ...plan.deferred]) {
      await db.runAsync('INSERT OR REPLACE INTO sync_pending (tbl, uid, record) VALUES (?, ?, ?)', r.t, r.uid, JSON.stringify(r));
    }
    await db.runAsync('UPDATE sync_state SET cursor = ? WHERE id = 1', cursor);
  });
  return result;
}

const applying = (db: SQLiteDatabase, on: boolean) => db.runAsync('UPDATE sync_state SET applying = ? WHERE id = 1', on ? 1 : 0);

async function upsert(db: SQLiteDatabase, r: SyncRecord, nullify: string[]) {
  const row = r.row!;
  if (r.t === 'settings') {
    await db.runAsync('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', r.uid, String(row.value));
    return;
  }
  const spec = tableSpec(r.t);
  const cut = new Set(nullify);
  const ids = new Map<string, number | null>();
  for (const f of spec.fks) {
    const parent = row[f.field];
    if (parent == null || cut.has(f.field)) continue;
    const p = await db.getFirstAsync<{ id: number }>(`SELECT id FROM ${f.table} WHERE uid = ?`, String(parent));
    ids.set(`${f.table}:${parent}`, p?.id ?? null);
  }
  const { values, missing } = fromWireRow(spec, row, (table, uid) => ids.get(`${table}:${uid}`) ?? null);
  for (const f of spec.fks) if (cut.has(f.field)) values[f.column] = null;
  const unresolved = missing.filter((m) => !spec.fks.some((f) => f.column === m.column && cut.has(f.field)));
  if (unresolved.length) throw new Error(`${r.t} ${r.uid}: parent ${unresolved[0].table} ${unresolved[0].uid} missing`);
  const columns = Object.keys(values);
  const local = await db.getFirstAsync<{ id: number }>(`SELECT id FROM ${r.t} WHERE uid = ?`, r.uid);
  if (local) {
    if (!columns.length) return;
    await db.runAsync(`UPDATE ${r.t} SET ${columns.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, ...columns.map((c) => values[c]), local.id);
  } else {
    await db.runAsync(
      `INSERT INTO ${r.t} (uid, ${columns.join(', ')}) VALUES (?, ${columns.map(() => '?').join(', ')})`,
      r.uid,
      ...columns.map((c) => values[c]),
    );
  }
}

/** true if a row was deleted. */
async function removeRow(db: SQLiteDatabase, t: SyncTable, uid: string): Promise<boolean> {
  const sql = t === 'settings' ? 'DELETE FROM settings WHERE key = ?' : `DELETE FROM ${t} WHERE uid = ?`;
  return (await db.runAsync(sql, uid)).changes > 0;
}

/** The received version is now the one known here, already on the server. */
async function noteApplied(db: SQLiteDatabase, r: SyncRecord) {
  await db.runAsync(
    `INSERT INTO sync_rows (tbl, uid, hlc, dirty, deleted) VALUES (?, ?, ?, 0, ?)
     ON CONFLICT (tbl, uid) DO UPDATE SET hlc = excluded.hlc, dirty = 0, deleted = excluded.deleted`,
    r.t,
    r.uid,
    r.hlc,
    r.deleted ? 1 : 0,
  );
}

/** A change of this phone, to push: a new clock. */
async function noteLocal(db: SQLiteDatabase, t: SyncTable, uid: string, deleted: boolean, nowMs: number) {
  const hlc = await nextHlc(db, nowMs);
  await db.runAsync(
    `INSERT INTO sync_rows (tbl, uid, hlc, dirty, deleted) VALUES (?, ?, ?, 1, ?)
     ON CONFLICT (tbl, uid) DO UPDATE SET hlc = excluded.hlc, dirty = 1, deleted = excluded.deleted`,
    t,
    uid,
    hlc,
    deleted ? 1 : 0,
  );
}

/** The dropped payment of this phone, kept for the banner and its "keep anyway". */
async function keepConflict(db: SQLiteDatabase, c: DoublePayment, nowMs: number) {
  const recurring = await db.getFirstAsync<{ name: string }>('SELECT name FROM recurrings WHERE uid = ?', c.recurringUid);
  const payment = c.droppedTransaction
    ? await db.getFirstAsync<Record<string, SqlValue>>(
        `SELECT type, amount, fee, to_amount, account_id, to_account_id, category, note, date, created_at,
         original_currency, original_amount, rate, rate_date FROM transactions WHERE uid = ?`,
        c.droppedTransaction,
      )
    : null;
  await db.runAsync(
    'INSERT INTO sync_conflicts (recurring_name, due_date, payment, created_at) VALUES (?, ?, ?, ?)',
    recurring?.name ?? '',
    c.dueDate,
    payment ? JSON.stringify(payment) : null,
    new Date(nowMs).toISOString(),
  );
}

// Conflicts (banner)

export interface SyncConflict {
  id: number;
  recurringName: string;
  dueDate: string;
  /** The dropped operation, as it was (local ids); null for a skipped due date. */
  payment: Record<string, SqlValue> | null;
}

export async function loadConflicts(db: SQLiteDatabase): Promise<SyncConflict[]> {
  const rows = await db.getAllAsync<{ id: number; recurring_name: string; due_date: string; payment: string | null }>(
    'SELECT id, recurring_name, due_date, payment FROM sync_conflicts ORDER BY id',
  );
  return rows.map((r) => ({ id: r.id, recurringName: r.recurring_name, dueDate: r.due_date, payment: r.payment ? JSON.parse(r.payment) : null }));
}

export async function dismissConflict(db: SQLiteDatabase, id: number) {
  await db.runAsync('DELETE FROM sync_conflicts WHERE id = ?', id);
}

/**
 * "Keep anyway": both payments were real. The dropped one comes back as an operation of its
 * own, not linked to the recurring (its due date is held by the other phone's payment).
 */
export async function keepConflictPayment(db: SQLiteDatabase, id: number) {
  await db.withTransactionAsync(async () => {
    const row = await db.getFirstAsync<{ payment: string | null }>('SELECT payment FROM sync_conflicts WHERE id = ?', id);
    const p = row?.payment ? (JSON.parse(row.payment) as Record<string, SqlValue>) : null;
    if (p) {
      const account = await db.getFirstAsync('SELECT 1 AS x FROM accounts WHERE id = ?', p.account_id);
      const to = p.to_account_id == null || (await db.getFirstAsync('SELECT 1 AS x FROM accounts WHERE id = ?', p.to_account_id));
      if (account && to) {
        const columns = Object.keys(p);
        await db.runAsync(
          `INSERT INTO transactions (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
          ...columns.map((c) => p[c]),
        );
      }
    }
    await db.runAsync('DELETE FROM sync_conflicts WHERE id = ?', id);
  });
}
