import { isHlc, type Hlc } from './hlc';
import { isSyncTable, SHARED_SETTINGS, tableSpec, type SyncTable, type TableSpec } from './tables';

/** Version of the record format (docs §4.1); a per-field merge would be format 2. */
export const SYNC_FORMAT = 1;

/** Schema version of the rows this app writes: the number of migrations (src/db/schema.ts). */
export const SYNC_SCHEMA = 13;

export type SqlValue = string | number | null;

/** A row as sent: plain columns, and foreign keys as the parent's uid (account_uid…). */
export type WireRow = Record<string, SqlValue>;

/** One version of one row, as encrypted for the family (docs §4.1). */
export interface SyncRecord {
  v: number;
  schema: number;
  t: SyncTable;
  uid: string;
  hlc: Hlc;
  deleted: boolean;
  /** null for a deletion. */
  row: WireRow | null;
}

export type UidOf = (table: SyncTable, id: number) => string | null;
export type IdOf = (table: SyncTable, uid: string) => number | null;

export const recordKey = (t: SyncTable, uid: string) => `${t}\u0000${uid}`;

/**
 * Fields a phone may leave out; the receiver then keeps its own value. The invoice of an
 * operation travels only from phones syncing the photos (docs §4.4): the others never send
 * it, so they do not unlink the photo kept on the phone that took it.
 */
export const OPTIONAL_FIELDS: Partial<Record<SyncTable, string[]>> = { transactions: ['invoice_uid'] };

/** A local row (SQLite columns) as sent: its foreign keys become uids. */
export function toWireRow(spec: TableSpec, local: Record<string, SqlValue>, uidOf: UidOf): WireRow {
  const row: WireRow = {};
  for (const c of spec.columns) row[c] = local[c] ?? null;
  for (const f of spec.fks) {
    const id = local[f.column];
    if (id == null) {
      row[f.field] = null;
      continue;
    }
    const uid = uidOf(f.table, Number(id));
    if (uid == null) throw new Error(`${spec.name}.${f.column}: no uid for ${f.table} ${id}`);
    row[f.field] = uid;
  }
  return row;
}

export interface LocalValues {
  /** SQLite columns to write; fields absent from the record (older schema) are left out. */
  values: Record<string, SqlValue>;
  /** Foreign keys whose parent is not on this phone. */
  missing: { column: string; table: SyncTable; uid: string }[];
}

/** A received row as SQLite columns: parent uids become local ids. */
export function fromWireRow(spec: TableSpec, row: WireRow, idOf: IdOf): LocalValues {
  const values: Record<string, SqlValue> = {};
  const missing: LocalValues['missing'] = [];
  for (const c of spec.columns) if (c in row) values[c] = row[c];
  for (const f of spec.fks) {
    if (!(f.field in row)) continue;
    const uid = row[f.field];
    if (uid == null) {
      values[f.column] = null;
      continue;
    }
    const id = idOf(f.table, String(uid));
    if (id == null) missing.push({ column: f.column, table: f.table, uid: String(uid) });
    else values[f.column] = id;
  }
  return { values, missing };
}

/** The record of a local row, or of its deletion. */
export function makeRecord(t: SyncTable, uid: string, hlc: Hlc, row: WireRow | null): SyncRecord {
  return { v: SYNC_FORMAT, schema: SYNC_SCHEMA, t, uid, hlc, deleted: row == null, row };
}

const isSqlValue = (v: unknown) => v === null || typeof v === 'string' || (typeof v === 'number' && Number.isFinite(v));

/**
 * Checks a decrypted record. Throws an Error naming the first problem. A record from a newer
 * format or schema passes as is: the plan holds it back (docs §3.3.4) instead of rejecting it.
 */
export function parseRecord(data: unknown): SyncRecord {
  const fail = (msg: string): never => {
    throw new Error(`invalid record: ${msg}`);
  };
  if (!data || typeof data !== 'object' || Array.isArray(data)) return fail('not an object');
  const r = data as Record<string, unknown>;
  if (!Number.isSafeInteger(r.v) || (r.v as number) < 1) fail('version');
  if (!Number.isSafeInteger(r.schema) || (r.schema as number) < 1) fail('schema');
  if (!isSyncTable(r.t)) return fail(`table ${String(r.t)}`);
  if (typeof r.uid !== 'string' || !r.uid || r.uid.length > 64) fail('uid');
  if (!isHlc(r.hlc)) fail('clock');
  if (typeof r.deleted !== 'boolean') fail('deleted');
  const newer = (r.v as number) > SYNC_FORMAT || (r.schema as number) > SYNC_SCHEMA;
  if (r.t === 'settings' && !newer && !SHARED_SETTINGS.includes(r.uid as string)) fail(`setting ${String(r.uid)}`);
  if (r.deleted) {
    if (r.row != null) fail('row of a deletion');
    return { ...(r as unknown as SyncRecord), row: null };
  }
  if (!r.row || typeof r.row !== 'object' || Array.isArray(r.row)) return fail('row');
  const row = r.row as Record<string, unknown>;
  const spec = tableSpec(r.t);
  const known = new Set([...spec.columns, ...spec.fks.map((f) => f.field)]);
  for (const [k, v] of Object.entries(row)) {
    if (!known.has(k) && !newer) fail(`field ${k}`);
    if (!isSqlValue(v)) fail(`value of ${k}`);
  }
  // A phone on an older schema lacks the newer columns: they keep their default or their value.
  const optional = OPTIONAL_FIELDS[r.t] ?? [];
  if ((r.schema as number) === SYNC_SCHEMA) for (const k of known) if (!(k in row) && !optional.includes(k)) fail(`missing ${k}`);
  return r as unknown as SyncRecord;
}
