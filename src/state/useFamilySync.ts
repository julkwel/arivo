import * as Crypto from 'expo-crypto';
import type { SQLiteDatabase } from 'expo-sqlite';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { serialized } from '../db/serial';
import { getSyncState, loadConflicts, setSyncStatus, type SyncConflict, type SyncState } from '../db/sync';
import { deriveKeys } from '../domain/sync/crypto';
import { createSyncApi, SyncApiError } from '../services/syncApi';
import { recoverOnNewServer } from '../services/family';
import { EpochChangedError, needsRecovery, runSync, type SyncReport } from '../services/syncEngine';
import { loadSyncSecrets } from '../services/syncSecrets';

/** off: not in a family. update: a newer app wrote records this one cannot read. */
export type SyncStatus = 'off' | 'idle' | 'syncing' | 'offline' | 'error' | 'update';

export interface FamilySync {
  state: SyncState | null;
  status: SyncStatus;
  /** Code of the last failure: network, revoked, server_reset, no_key… */
  error: string | null;
  conflicts: SyncConflict[];
  /** Syncs now (pull to refresh, "Synchroniser"). */
  syncNow: () => Promise<void>;
  /** A local change was made: sync in a few seconds. */
  schedule: () => void;
  /** Reads the sync state again (after joining or leaving a family). */
  refresh: () => Promise<void>;
}

const AFTER_CHANGE_MS = 5_000;
const EVERY_MS = 15 * 60_000;

/** Error code kept in sync_state.last_error. */
export function syncErrorCode(e: unknown): string {
  if (e instanceof EpochChangedError) return 'server_reset';
  if (e instanceof SyncApiError) {
    if (e.code === 'unknown_device') return 'server_reset';
    if (e.code === 'revoked' || e.code === 'network' || e.code === 'quota_exceeded' || e.code === 'rate_limited') return e.code;
    return 'server';
  }
  return 'unexpected';
}

/**
 * Runs the family sync in the foreground (docs §5.4): at launch, back to the foreground, when
 * the network comes back, a few seconds after a local change, then every 15 minutes. Never
 * when the app is closed (V1).
 */
export function useFamilySync(db: SQLiteDatabase, online: boolean | null, reload: () => Promise<void>, invoices: boolean): FamilySync {
  const [state, setState] = useState<SyncState | null>(null);
  const [status, setStatus] = useState<SyncStatus>('off');
  const [conflicts, setConflicts] = useState<SyncConflict[]>([]);
  const running = useRef<Promise<void> | null>(null);
  const again = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const refresh = useCallback(async () => {
    const s = await getSyncState(db);
    setState(s);
    setConflicts(await loadConflicts(db));
    if (!s.enabled) setStatus('off');
    else if (s.blockedSchema) setStatus('update');
    else if (s.lastError) setStatus('error');
    else setStatus((st) => (st === 'off' ? 'idle' : st));
  }, [db]);

  const once = useCallback(async () => {
    const s = await getSyncState(db);
    if (!s.enabled || !s.serverUrl) return;
    if (online === false) {
      setStatus('offline');
      return;
    }
    const run = async (): Promise<SyncReport | null> => {
      const secrets = await loadSyncSecrets();
      if (!secrets) return null;
      const current = await getSyncState(db);
      return runSync({
        db,
        api: createSyncApi(current.serverUrl!, secrets.deviceToken),
        keys: deriveKeys(secrets.seed),
        random: (n) => Crypto.getRandomBytes(n),
        lock: (write) => serialized(db, write),
        invoices,
      });
    };
    setStatus('syncing');
    try {
      let report: SyncReport | null;
      try {
        report = await run();
      } catch (e) {
        if (!needsRecovery(e)) throw e;
        // Emptied or new server: the family is created again from here, then everything is pushed.
        await recoverOnNewServer(db);
        report = await run();
      }
      if (!report) {
        await serialized(db, () => setSyncStatus(db, { lastError: 'no_key' }));
        await refresh();
        return;
      }
      await serialized(db, () => setSyncStatus(db, { lastSync: new Date().toISOString(), lastError: null }));
      if (report.changed) await reload();
      setStatus(report.blocked ? 'update' : 'idle');
    } catch (e) {
      const code = syncErrorCode(e);
      if (code !== 'network') console.warn('[arivo] sync failed', e);
      await serialized(db, () => setSyncStatus(db, { lastError: code }));
      setStatus(code === 'network' ? 'offline' : 'error');
    }
    const after = await getSyncState(db);
    setState(after);
    setConflicts(await loadConflicts(db));
  }, [db, online, reload, invoices, refresh]);

  // One sync at a time; a request during a sync runs one more right after.
  const syncNow = useCallback(async () => {
    if (running.current) {
      again.current = true;
      return running.current;
    }
    const loop = async () => {
      do {
        again.current = false;
        await once();
      } while (again.current);
    };
    running.current = loop().finally(() => {
      running.current = null;
    });
    return running.current;
  }, [once]);

  const schedule = useCallback(() => {
    if (!state?.enabled) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void syncNow(), AFTER_CHANGE_MS);
  }, [state?.enabled, syncNow]);

  useEffect(() => {
    void Promise.resolve().then(refresh);
  }, [refresh]);

  const enabled = !!state?.enabled;
  // Launch, network back, joining a family.
  useEffect(() => {
    if (enabled && online) void syncNow();
  }, [enabled, online, syncNow]);

  useEffect(() => {
    if (!enabled) return;
    let interval: ReturnType<typeof setInterval> | null = setInterval(() => void syncNow(), EVERY_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        void syncNow();
        if (!interval) interval = setInterval(() => void syncNow(), EVERY_MS);
      } else if (interval) {
        clearInterval(interval);
        interval = null;
      }
    });
    return () => {
      sub.remove();
      if (interval) clearInterval(interval);
      if (timer.current) clearTimeout(timer.current);
    };
  }, [enabled, syncNow]);

  return { state, status, error: state?.lastError ?? null, conflicts, syncNow, schedule, refresh };
}
