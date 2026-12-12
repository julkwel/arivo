import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { setSetting as saveSetting } from '../db/repository';
import { NO_ATTEMPTS, recordFailure, verifyLegacyPin, verifyPin, waitMs, type Attempts, type PinRecord } from '../domain/pin';
import { deletePin, loadAttempts, loadPin, protectAppPreview, saveAttempts, savePin } from '../services/security';
import { useApp } from './AppProvider';

/** Re-lock only after this long in the background (pickers and share sheets background the app). */
const RELOCK_AFTER_MS = 30_000;

/**
 * ok: right PIN. wrong: counted as a failure. partial: a v1 PIN may still be longer, keep typing.
 * wait: too many failures, nothing was checked.
 */
export type PinCheck = 'ok' | 'wrong' | 'partial' | 'wait';

interface LockValue {
  /** null while SecureStore is read: nothing may be shown yet. */
  enabled: boolean | null;
  locked: boolean;
  /** Digits to type: from `minLength` (v1 PINs had 4 to 6) to `maxLength`. */
  minLength: number;
  maxLength: number;
  attempts: Attempts;
  /** Checks a PIN, counting failures and enforcing the delays. */
  check: (pin: string) => Promise<PinCheck>;
  /** After a successful biometric check. */
  unlock: () => void;
  setPin: (pin: string) => Promise<void>;
  removePin: () => Promise<void>;
}

const LockContext = createContext<LockValue | null>(null);

export function LockProvider({ children }: { children: ReactNode }) {
  const { prefs, mutate } = useApp();
  const [record, setRecord] = useState<PinRecord | null | undefined>(undefined);
  const [attempts, setAttempts] = useState<Attempts>(NO_ATTEMPTS);
  // The latest count, read by checks that started before a re-render; one check at a time.
  const attemptsRef = useRef(attempts);
  const busy = useRef(false);
  const [locked, setLocked] = useState(true);
  // SecureStore failed at launch: treated as a PIN until it can be read.
  const [unreadable, setUnreadable] = useState(false);
  const legacy = !record && !!prefs.pinHash;
  const enabled = record === undefined ? null : !!record || legacy || unreadable;

  useEffect(() => {
    let live = true;
    Promise.all([loadPin(), loadAttempts()])
      .catch((e) => {
        // Fail closed: stay locked; check() reads SecureStore again.
        console.warn('[arivo] PIN not readable', e);
        if (live) setUnreadable(true);
        return [null, NO_ATTEMPTS] as const;
      })
      .then(([r, a]) => {
        if (!live) return;
        setRecord(r);
        attemptsRef.current = a;
        setAttempts(a);
      });
    return () => {
      live = false;
    };
  }, []);

  // Locked at launch only when a PIN exists.
  const initial = useRef(true);
  useEffect(() => {
    if (enabled === null || !initial.current) return;
    initial.current = false;
    setLocked(enabled);
  }, [enabled]);

  useEffect(() => {
    if (enabled !== null) void protectAppPreview(enabled);
  }, [enabled]);

  const backgroundAt = useRef<number | null>(null);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') backgroundAt.current = Date.now();
      if (s === 'active' && backgroundAt.current) {
        if (enabled && Date.now() - backgroundAt.current > RELOCK_AFTER_MS) setLocked(true);
        backgroundAt.current = null;
      }
    });
    return () => sub.remove();
  }, [enabled]);

  const clearLegacy = useCallback(
    () =>
      mutate(async (d) => {
        await saveSetting(d, 'pinHash', '');
        await saveSetting(d, 'pinSalt', '');
      }),
    [mutate],
  );

  const storeAttempts = useCallback((a: Attempts) => {
    attemptsRef.current = a;
    setAttempts(a);
    return saveAttempts(a).catch((e) => console.warn('[arivo] PIN attempts not saved', e));
  }, []);

  const succeed = useCallback(async () => {
    setLocked(false);
    if (attemptsRef.current.failures > 0) await storeAttempts(NO_ATTEMPTS);
  }, [storeAttempts]);

  const verify = useCallback(
    async (pin: string): Promise<PinCheck> => {
      if (record) return (await verifyPin(pin, record)) ? 'ok' : 'wrong';
      if (legacy) {
        if (verifyLegacyPin(pin, prefs.pinSalt, prefs.pinHash)) {
          // Upgrade to PBKDF2 in SecureStore now that the PIN is known.
          setRecord(await savePin(pin));
          await clearLegacy();
          return 'ok';
        }
        return pin.length < 6 ? 'partial' : 'wrong';
      }
      // SecureStore could not be read at launch: try again; still failing counts as wrong.
      try {
        const r = await loadPin();
        setRecord(r);
        setUnreadable(false);
        return !r || (await verifyPin(pin, r)) ? 'ok' : 'wrong';
      } catch {
        return 'wrong';
      }
    },
    [record, legacy, prefs.pinSalt, prefs.pinHash, clearLegacy],
  );

  const check = useCallback(
    async (pin: string): Promise<PinCheck> => {
      if (busy.current) return 'partial';
      if (waitMs(attemptsRef.current, Date.now()) > 0) return 'wait';
      busy.current = true;
      try {
        const r = await verify(pin);
        if (r === 'ok') await succeed();
        if (r === 'wrong') await storeAttempts(recordFailure(attemptsRef.current, Date.now()));
        return r;
      } finally {
        busy.current = false;
      }
    },
    [verify, succeed, storeAttempts],
  );

  const setPin = useCallback(
    async (pin: string) => {
      setRecord(await savePin(pin));
      await storeAttempts(NO_ATTEMPTS);
      if (prefs.pinHash) await clearLegacy();
    },
    [prefs.pinHash, clearLegacy, storeAttempts],
  );

  const removePin = useCallback(async () => {
    await deletePin();
    setRecord(null);
    attemptsRef.current = NO_ATTEMPTS;
    setAttempts(NO_ATTEMPTS);
    await mutate(async (d) => {
      await saveSetting(d, 'pinHash', '');
      await saveSetting(d, 'pinSalt', '');
      await saveSetting(d, 'biometrics', '0');
    });
  }, [mutate]);

  const value = useMemo<LockValue>(
    () => ({
      enabled,
      locked: enabled !== false && locked,
      minLength: record?.length ?? 4,
      maxLength: record?.length ?? 6,
      attempts,
      check,
      unlock: () => void succeed(),
      setPin,
      removePin,
    }),
    [enabled, locked, record, attempts, check, succeed, setPin, removePin],
  );

  return <LockContext.Provider value={value}>{children}</LockContext.Provider>;
}

export function useLock(): LockValue {
  const ctx = useContext(LockContext);
  if (!ctx) throw new Error('useLock must be used inside LockProvider');
  return ctx;
}
