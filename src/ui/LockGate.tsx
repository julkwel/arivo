import Ionicons from '@expo/vector-icons/Ionicons';
import { useCallback, useEffect, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { authenticateBiometric } from '../services/security';
import { useApp } from '../state/AppProvider';
import { useLock } from '../state/LockProvider';
import { AppText } from './components';
import { PinCheckPad } from './PinEntry';

/** Covers the app with a PIN screen when a PIN is set: at launch and after a long background. */
export function LockGate({ children }: { children: ReactNode }) {
  const { prefs, theme, t } = useApp();
  const lock = useLock();
  const { locked, enabled, unlock } = lock;
  const biometrics = prefs.biometrics && !!enabled;

  const tryBiometrics = useCallback(async () => {
    if (await authenticateBiometric(t.lock.unlockPrompt, t.lock.usePin)) unlock();
  }, [t, unlock]);

  // Offer biometrics as soon as the lock screen appears.
  useEffect(() => {
    if (locked && biometrics) void tryBiometrics();
  }, [locked, biometrics, tryBiometrics]);

  return (
    <View style={{ flex: 1 }}>
      {/* Kept mounted so forms survive a re-lock, but hidden from screen readers. */}
      <View style={{ flex: 1 }} importantForAccessibility={locked ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={locked}>
        {children}
      </View>
      {locked ? (
        <View style={[StyleSheet.absoluteFill, styles.lock, { backgroundColor: theme.bg }]}>
          <Ionicons name="lock-closed" size={36} color={theme.accent} />
          {/* While SecureStore is read, nothing but the background shows. */}
          {enabled ? (
            <>
              <AppText variant="title">{t.lock.title}</AppText>
              <PinCheckPad prompt={t.lock.enterPin} onBiometrics={biometrics ? tryBiometrics : undefined} />
            </>
          ) : null}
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
