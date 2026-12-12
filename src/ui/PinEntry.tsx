import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { FREE_ATTEMPTS, PIN_LENGTH, isValidPin, waitMs } from '../domain/pin';
import type { Dictionary } from '../i18n';
import { useApp } from '../state/AppProvider';
import { useLock } from '../state/LockProvider';
import { AppText } from './components';
import { PinPad } from './PinPad';
import { space } from './theme';

function duration(ms: number, t: Dictionary): string {
  const s = Math.ceil(ms / 1000);
  return s < 60 ? t.lock.seconds(s) : t.lock.minutes(Math.ceil(s / 60));
}

/** Seconds-precise countdown of the lockout, null when PINs can be typed. */
function useLockout(): number | null {
  const { attempts } = useLock();
  // Rounded to the second so the screen only re-renders when the text changes.
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const tick = () => setLeft(Math.ceil(waitMs(attempts, Date.now()) / 1000) * 1000);
    const first = setTimeout(tick, 0);
    const id = setInterval(tick, 1000);
    return () => {
      clearTimeout(first);
      clearInterval(id);
    };
  }, [attempts]);
  return left > 0 ? left : null;
}

/** Asks for the current PIN, with the failure count and the delays. */
export function PinCheckPad({ prompt, onSuccess, onBiometrics }: { prompt: string; onSuccess?: () => void; onBiometrics?: () => void }) {
  const { t } = useApp();
  const lock = useLock();
  const [value, setValue] = useState('');
  const [wrong, setWrong] = useState(false);
  const [checking, setChecking] = useState(false);
  const left = useLockout();
  const remaining = FREE_ATTEMPTS - lock.attempts.failures;
  const error = wrong && !left ? (remaining > 0 ? t.lock.attemptsLeft(remaining) : t.lock.wrongPin) : undefined;

  const onChange = async (v: string) => {
    setValue(v);
    setWrong(false);
    if (v.length < lock.minLength) return;
    setChecking(true);
    const r = await lock.check(v).finally(() => setChecking(false));
    if (r === 'partial') return;
    setValue('');
    if (r === 'ok') return onSuccess?.();
    setWrong(r === 'wrong');
  };

  return (
    <View style={{ alignItems: 'center', gap: space.md }}>
      <AppText muted>{left ? t.lock.tooMany(duration(left, t)) : checking ? t.lock.checking : prompt}</AppText>
      <PinPad
        value={value}
        onChange={onChange}
        length={lock.maxLength}
        onBiometrics={onBiometrics}
        error={error}
        disabled={checking || left !== null}
      />
    </View>
  );
}

/** New PIN typed twice; `onDone` stores it (a rejection shows an error). */
export function PinSetup({ onDone }: { onDone: (pin: string) => unknown }) {
  const { t } = useApp();
  const [first, setFirst] = useState<string | null>(null);
  const [value, setValue] = useState('');
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  const onChange = async (v: string) => {
    setValue(v);
    setError(undefined);
    if (!isValidPin(v)) return;
    if (first === null) {
      setFirst(v);
      setValue('');
      return;
    }
    setValue('');
    if (v !== first) {
      setFirst(null);
      return setError(t.lock.mismatch);
    }
    setSaving(true);
    try {
      await onDone(v);
    } catch (e) {
      console.warn('[arivo] PIN not saved', e);
      setFirst(null);
      setError(t.lock.saveError);
    } finally {
      setSaving(false);
    }
  };

  return (
    <View style={{ alignItems: 'center', gap: space.md }}>
      <AppText variant="h2">{first === null ? t.lock.newPin : t.lock.confirmPin}</AppText>
      <PinPad value={value} onChange={onChange} length={PIN_LENGTH} error={error} disabled={saving} />
    </View>
  );
}
