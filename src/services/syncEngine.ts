import type { SQLiteDatabase } from 'expo-sqlite';
import { applyPlan, getSyncState, listDirty, loadPending, loadView, markPushed, readRecords, resetForNewServer, setSyncStatus } from '../db/sync';
import { decryptRecord, encryptRecord, NONCE_BYTES, type Envelope, type FamilyKeys } from '../domain/sync/crypto';
import { planBatch } from '../domain/sync/plan';
import type { SyncRecord } from '../domain/sync/records';
import { SyncApiError, type SyncApi } from './syncApi';

/**
 * One sync of this phone with its family (docs/sync-famille.md §5.4): push what changed here,
 * pull what changed elsewhere, push again what the pull decided here (resurrections, double
 * payments). Every step is idempotent: an interrupted sync is replayed by the next one.
 */

export const PUSH_BATCH = 200;
export const PULL_BATCH = 500;
/** Per record (docs §4.3); invoice photos get 1 MB. */
export const MAX_BLOB = 64 * 1024;
export const MAX_INVOICE_BLOB = 1024 * 1024;

export interface EngineDeps {
  db: SQLiteDatabase;
  api: SyncApi;
  keys: FamilyKeys;
  random: (bytes: number) => Uint8Array;
  /** Serializes the writes with the app's own (no remote change interleaved with a user write). */
  lock: <T>(write: () => Promise<T>) => Promise<T>;
  /** Invoice photos are synced (option, off by default). */
  invoices: boolean;
  now?: () => number;
  /** Records per pull page (tests). */
  pullBatch?: number;
}

export interface SyncReport {
  pushed: number;
  pulled: number;
  /** Rows changed here: the screens reload when > 0. */
  changed: number;
  /** Payments of this phone dropped for a double payment. */
  conflicts: number;
  /** Schema of a record this app is too old to read; nothing more is applied until it is updated. */
  blocked: number | null;
  /** Records that failed authentication (corrupted, or not of this family): skipped. */
  rejected: number;
}

/** The server answered with another epoch: it was emptied or replaced (§7.2). */
export class EpochChangedError extends Error {
  constructor(readonly serverEpoch: string) {
    super('server epoch changed');
  }
}

/** The server lost this phone (emptied, replaced): the family is created again from here. Not for a revoked phone. */
export const needsRecovery = (e: unknown) => e instanceof EpochChangedError || (e instanceof SyncApiError && e.code === 'unknown_device');

export interface RecoveryDeps {
  db: SQLiteDatabase;
  /** API without a device token. */
  api: SyncApi;
  keys: FamilyKeys;
  /** Encrypted name of this phone. */
  label?: string;
  /** Keeps the new device token (secure storage). */
  saveToken: (deviceToken: string) => Promise<void>;
  lock: <T>(write: () => Promise<T>) => Promise<T>;
}

/**
 * Re-creates the family on an emptied server with the auth key (docs §7.2): same family id,
 * a new access for this phone, then everything is pushed again at the next sync.
 */
export async function recoverFamily({ db, api, keys, label, saveToken, lock }: RecoveryDeps) {
  const access = await api.createFamily(keys.familyId, keys.authKey, label);
  await saveToken(access.deviceToken);
  await lock(() => resetForNewServer(db, access.deviceId, access.serverEpoch));
}

export async function runSync(deps: EngineDeps): Promise<SyncReport> {
  const report: SyncReport = { pushed: 0, pulled: 0, changed: 0, conflicts: 0, blocked: null, rejected: 0 };
  const state = await getSyncState(deps.db);
  if (!state.enabled) return report;
  const epoch = state.serverEpoch;
  const checkEpoch = (serverEpoch: string) => {
    if (epoch && serverEpoch !== epoch) throw new EpochChangedError(serverEpoch);
  };

  report.pushed += await push(deps, checkEpoch);
  await pull(deps, state.cursor, checkEpoch, report);
  report.pushed += await push(deps, checkEpoch);
  if (!report.blocked) await deps.lock(() => setSyncStatus(deps.db, { blockedSchema: null }));
  return report;
}

/** Pushes every row dirty now, each once: a stale one waits for the pull. */
async function push({ db, api, keys, random, lock, invoices }: EngineDeps, checkEpoch: (e: string) => void): Promise<number> {
  const dirty = await listDirty(db, { invoices });
  let pushed = 0;
  for (let i = 0; i < dirty.length; i += PUSH_BATCH) {
    const records = await readRecords(db, dirty.slice(i, i + PUSH_BATCH), { invoices });
    const sent: { record: SyncRecord; envelope: Envelope }[] = [];
    for (const record of records) {
      const envelope = encryptRecord(keys, record, random(NONCE_BYTES));
      // base64url: 4 characters per 3 bytes.
      const bytes = (envelope.blob.length * 3) / 4;
      if (bytes > (record.t === 'invoices' ? MAX_INVOICE_BLOB : MAX_BLOB)) {
        console.warn(`[arivo] sync: ${record.t} record too large, not sent`);
        continue;
      }
      sent.push({ record, envelope });
    }
    if (!sent.length) continue;
    const result = await api.push(sent.map((s) => s.envelope));
    checkEpoch(result.serverEpoch);
    const accepted = new Set(result.accepted);
    const done = sent.filter((s) => accepted.has(s.envelope.kid)).map((s) => s.record);
    await lock(() => markPushed(db, done));
    pushed += done.length;
  }
  return pushed;
}

async function pull(deps: EngineDeps, from: number, checkEpoch: (e: string) => void, report: SyncReport) {
  const { db, api, keys, lock } = deps;
  const now = deps.now ?? Date.now;
  let cursor = from;
  for (;;) {
    const page = await api.pull(cursor, deps.pullBatch ?? PULL_BATCH);
    checkEpoch(page.serverEpoch);
    const records: SyncRecord[] = [];
    for (const env of page.records) {
      try {
        records.push(decryptRecord(keys, env));
      } catch (e) {
        report.rejected++;
        console.warn('[arivo] sync: record rejected', e);
      }
    }
    report.pulled += records.length;
    const final = !page.more;
    const blocked = await lock(async () => {
      const batch = [...(await loadPending(db)), ...records];
      const plan = planBatch(batch, await loadView(db, batch), { final });
      if (plan.blocked != null) {
        await setSyncStatus(db, { blockedSchema: plan.blocked });
        return plan.blocked;
      }
      const applied = await applyPlan(db, plan, page.next, now());
      report.changed += applied.changed;
      report.conflicts += applied.conflicts;
      return null;
    });
    if (blocked != null) {
      report.blocked = blocked;
      return;
    }
    cursor = page.next;
    if (final) return;
  }
}
