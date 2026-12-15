import { maxHlc, type Hlc } from './hlc';
import { recordKey, SYNC_FORMAT, SYNC_SCHEMA, type SyncRecord } from './records';
import { referencing, tableRank, tableSpec, type SyncTable } from './tables';

/**
 * How a batch of received records is applied (docs/sync-famille.md §3): the latest clock wins,
 * row by row, with the special cases of §3.3. Pure: the local database is seen through LocalView.
 */

/** Last version of a row known on this phone (sync_rows). */
export interface LocalMeta {
  hlc: Hlc;
  deleted: boolean;
}

export interface LocalView {
  /** null when the row was never seen. */
  meta(t: SyncTable, uid: string): LocalMeta | null;
  /** The row is in its table now. */
  exists(t: SyncTable, uid: string): boolean;
  /** Rows on this phone referencing (t, uid) through a restrict or cascade foreign key. */
  children(t: SyncTable, uid: string): { t: SyncTable; uid: string; field: string }[];
  /** The occurrence record holding this due date of this recurring, if any. */
  recordAt(recurringUid: string, dueDate: string): { uid: string; hlc: Hlc; transactionUid: string | null } | null;
}

export type Op =
  /** Write the received version; `nullify` lists the foreign keys whose parent is gone (set null, as SQLite would). */
  | { kind: 'upsert'; record: SyncRecord; nullify: string[] }
  /** Apply the received deletion. */
  | { kind: 'delete'; record: SyncRecord }
  /** Delete here and tell the family: a new clock, dirty (the losing payment of §3.3.2). */
  | { kind: 'drop'; t: SyncTable; uid: string }
  /** Keep the local row and send it again with a new clock (resurrection, §3.3.1). */
  | { kind: 'touch'; t: SyncTable; uid: string };

/** The same due date paid (or skipped) on two phones (§3.3.2). */
export interface DoublePayment {
  recurringUid: string;
  dueDate: string;
  kept: string;
  dropped: string;
  droppedTransaction: string | null;
  /** The dropped one had been made on this phone: tell the user. */
  droppedHere: boolean;
}

export interface Plan {
  /** In the order to apply them, in one transaction. */
  ops: Op[];
  /** Waiting for a parent that has not arrived: keep them and try again at the next pull. */
  pending: SyncRecord[];
  /** Parent deletions waiting for the rest of the pull (more pages) before deciding. */
  deferred: SyncRecord[];
  conflicts: DoublePayment[];
  /** Highest clock received: the phone's clock moves past it before any new local change. */
  seen: Hlc | null;
  /** Schema of a record this app cannot read yet: nothing is applied, the cursor stays (§3.3.4). */
  blocked: number | null;
}

export interface PlanOptions {
  /** Last page of the pull: no more records are coming. */
  final: boolean;
}

interface Candidate {
  uid: string;
  hlc: Hlc;
  transactionUid: string | null;
  incoming: boolean;
}

const RECORDS: SyncTable = 'occurrence_records';
const byRank = (a: { t: SyncTable }, b: { t: SyncTable }) => tableRank(a.t) - tableRank(b.t);
const str = (v: unknown) => (v == null ? null : String(v));

export function planBatch(batch: SyncRecord[], view: LocalView, { final }: PlanOptions): Plan {
  const plan: Plan = { ops: [], pending: [], deferred: [], conflicts: [], seen: null, blocked: null };
  for (const r of batch) {
    plan.seen = plan.seen == null ? r.hlc : maxHlc(plan.seen, r.hlc);
    if (r.v > SYNC_FORMAT || r.schema > SYNC_SCHEMA) plan.blocked = Math.max(plan.blocked ?? 0, r.schema);
  }
  if (plan.blocked != null) return plan;

  // One version per row (a deferred record may come again with a newer page), the latest.
  const latest = new Map<string, SyncRecord>();
  for (const r of batch) {
    const k = recordKey(r.t, r.uid);
    const other = latest.get(k);
    if (!other || r.hlc > other.hlc) latest.set(k, r);
  }
  // Last write wins: an older or equal version than the one known here is ignored.
  const upserts = new Map<string, SyncRecord>();
  const deletes = new Map<string, SyncRecord>();
  for (const [k, r] of latest) {
    if (r.hlc <= (view.meta(r.t, r.uid)?.hlc ?? '')) continue;
    (r.deleted ? deletes : upserts).set(k, r);
  }
  const dropped = new Map<string, { t: SyncTable; uid: string }>();
  const drop = (t: SyncTable, uid: string) => {
    const k = recordKey(t, uid);
    dropped.set(k, { t, uid });
    upserts.delete(k);
    deletes.delete(k);
  };

  // §3.3.2 Double payment: the smallest (clock, uid) keeps the due date; the other record and its payment go.
  const groups = new Map<string, { recurringUid: string; dueDate: string; candidates: Candidate[] }>();
  for (const r of upserts.values()) {
    if (r.t !== RECORDS || !r.row) continue;
    const recurringUid = str(r.row.recurring_uid)!;
    const dueDate = String(r.row.due_date);
    const g = groups.get(`${recurringUid}|${dueDate}`) ?? { recurringUid, dueDate, candidates: [] };
    g.candidates.push({ uid: r.uid, hlc: r.hlc, transactionUid: str(r.row.transaction_uid), incoming: true });
    groups.set(`${recurringUid}|${dueDate}`, g);
  }
  for (const g of groups.values()) {
    const holder = view.recordAt(g.recurringUid, g.dueDate);
    const k = holder && recordKey(RECORDS, holder.uid);
    // A holder updated or deleted by this batch no longer holds this date.
    if (holder && !upserts.has(k!) && !deletes.has(k!)) g.candidates.push({ ...holder, incoming: false });
    if (g.candidates.length < 2) continue;
    g.candidates.sort((a, b) => (a.hlc < b.hlc ? -1 : a.hlc > b.hlc ? 1 : a.uid < b.uid ? -1 : 1));
    const [kept, ...losers] = g.candidates;
    for (const l of losers) {
      drop(RECORDS, l.uid);
      if (l.transactionUid) drop('transactions', l.transactionUid);
      plan.conflicts.push({
        recurringUid: g.recurringUid,
        dueDate: g.dueDate,
        kept: kept.uid,
        dropped: l.uid,
        droppedTransaction: l.transactionUid,
        droppedHere: !l.incoming,
      });
    }
  }

  // §3.3.1 A deletion loses against a child still alive here: the parent comes back.
  // Children tables first, so a child kept alive itself keeps its parent alive.
  const kept = new Set<string>();
  for (const d of [...deletes.values()].sort((a, b) => byRank(b, a))) {
    const k = recordKey(d.t, d.uid);
    const leaving = (t: SyncTable, uid: string) => {
      const ck = recordKey(t, uid);
      return dropped.has(ck) || (deletes.has(ck) && !kept.has(ck));
    };
    // A child moved to another parent by this batch no longer counts.
    const localAlive = view.children(d.t, d.uid).some((c) => {
      const moved = upserts.get(recordKey(c.t, c.uid));
      return !leaving(c.t, c.uid) && (!moved || moved.row?.[c.field] === d.uid);
    });
    const incomingAlive = referencing(d.t).some(({ table, fk }) =>
      [...upserts.values()].some((u) => u.t === table && fk.onDelete !== 'setNull' && u.row?.[fk.field] === d.uid),
    );
    if (!localAlive && !incomingAlive) continue;
    kept.add(k);
    deletes.delete(k);
    if (final) plan.ops.push({ kind: 'touch', t: d.t, uid: d.uid });
    else plan.deferred.push(d);
  }

  // §3.3.3 Foreign keys: a parent missing here waits (pending); a parent gone is set null when SQLite would.
  const alive = (t: SyncTable, uid: string) => {
    const k = recordKey(t, uid);
    if (dropped.has(k) || deletes.has(k)) return false;
    return upserts.has(k) || view.exists(t, uid);
  };
  const gone = (t: SyncTable, uid: string) => {
    const k = recordKey(t, uid);
    return dropped.has(k) || deletes.has(k) || view.meta(t, uid)?.deleted === true;
  };
  const nullify = new Map<string, string[]>();
  for (let changed = true; changed; ) {
    changed = false;
    for (const [k, u] of upserts) {
      const fields: string[] = [];
      let wait = false;
      for (const f of tableSpec(u.t).fks) {
        const parent = str(u.row?.[f.field]);
        if (parent == null || alive(f.table, parent)) continue;
        // A photo not synced (option off) or a recurring deleted: SQLite would have set null.
        if (f.onDelete === 'setNull' && (gone(f.table, parent) || final)) fields.push(f.field);
        else wait = true;
      }
      if (wait) {
        upserts.delete(k);
        plan.pending.push(u);
        changed = true;
      } else nullify.set(k, fields);
    }
  }

  // Order: deletions that free a unique due date, then writes parents first, then the other deletions children first.
  const dropsAndDeletes: ({ t: SyncTable; op: Op })[] = [
    ...[...dropped.values()].map((d) => ({ t: d.t, op: { kind: 'drop', t: d.t, uid: d.uid } as Op })),
    ...[...deletes.values()].map((d) => ({ t: d.t, op: { kind: 'delete', record: d } as Op })),
  ];
  const touches = plan.ops;
  plan.ops = [
    ...dropsAndDeletes.filter((d) => d.t === RECORDS).map((d) => d.op),
    ...[...upserts.values()].sort(byRank).map((u): Op => ({ kind: 'upsert', record: u, nullify: nullify.get(recordKey(u.t, u.uid)) ?? [] })),
    ...dropsAndDeletes
      .filter((d) => d.t !== RECORDS)
      .sort((a, b) => byRank(b, a))
      .map((d) => d.op),
    ...touches,
  ];
  return plan;
}
