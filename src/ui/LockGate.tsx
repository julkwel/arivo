import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { authenticateBiometric, verifyPin } from '../services/security';
import { useApp } from '../state/AppProvider';
import { AppText } from './components';
import { PinPad } from './PinPad';

/** Re-lock only after this long in the background (pickers and share sheets background the app). */
const RELOCK_AFTER_MS = 30_000;

/** Covers the app with a PIN screen when a PIN is set: at launch and after a long background. */
export function LockGate({ children }: { children: ReactNode }) {
  const { prefs, theme, t } = useApp();
  const enabled = !!prefs.pinHash;
  const [locked, setLocked] = useState(enabled);
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string>();
  const backgroundAt = useRef<number | null>(null);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background') backgroundAt.current = Date.now();
      if (s === 'active' && backgroundAt.current && enabled) {
        if (Date.now() - backgroundAt.current > RELOCK_AFTER_MS) setLocked(true);
        backgroundAt.current = null;
      }
    });
    return () => sub.remove();
  }, [enabled]);

  const tryBiometrics = useCallback(async () => {
    if (await authenticateBiometric(t.lock.unlockPrompt, t.common.cancel)) {
      setLocked(false);
      setPin('');
    }
  }, [t]);

  // Offer biometrics as soon as the lock screen appears.
  useEffect(() => {
    if (!locked || !enabled || !prefs.biometrics) return;
    authenticateBiometric(t.lock.unlockPrompt, t.common.cancel).then((ok) => ok && setLocked(false));
  }, [locked, enabled, prefs.biometrics, t]);

  const onChange = async (v: string) => {
    setPin(v);
    setError(undefined);
    if (v.length < 4) return;
    if (await verifyPin(v, prefs.pinSalt, prefs.pinHash)) {
      setLocked(false);
      setPin('');
    } else if (v.length === 6) {
      setError(t.lock.wrongPin);
      setPin('');
    }
  };

  return (
    <View style={{ flex: 1 }}>
      {children}
      {locked && enabled ? (
        <View style={[StyleSheet.absoluteFill, styles.lock, { backgroundColor: theme.bg }]}>
          <Ionicons name="lock-closed" size={36} color={theme.accent} />
          <AppText variant="title">{t.lock.title}</AppText>
          <AppText muted>{t.lock.enterPin}</AppText>
          <PinPad value={pin} onChange={onChange} onBiometrics={prefs.biometrics ? tryBiometrics : undefined} error={error} />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  lock: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 16,
    zIndex: 100,
  },
});
