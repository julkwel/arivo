import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';
import { useApp } from '../state/AppProvider';
import { AppText } from './components';

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'bio', '0', 'del'];

/** PIN dots + numeric keypad. `onBiometrics` shows a fingerprint key. */
export function PinPad({
  value,
  onChange,
  length = 6,
  onBiometrics,
  error,
  disabled,
}: {
  value: string;
  onChange: (v: string) => void;
  length?: number;
  onBiometrics?: () => void;
  error?: string;
  /** Digits and delete do nothing (checking, or too many tries); biometrics stays available. */
  disabled?: boolean;
}) {
  const { theme } = useApp();
  const press = (k: string) => {
    if (disabled && k !== 'bio') return;
    if (k === 'del') onChange(value.slice(0, -1));
    else if (k === 'bio') onBiometrics?.();
    else if (value.length < length) onChange(value + k);
  };
  return (
    <View style={{ alignItems: 'center', gap: 24 }}>
      <View style={{ flexDirection: 'row', gap: 14, height: 16 }}>
        {Array.from({ length: Math.max(length, value.length) }, (_, i) => (
          <View
            key={i}
            style={[
              styles.dot,
              { borderColor: theme.textMuted },
              i < value.length && {
                backgroundColor: theme.accent,
                borderColor: theme.accent,
              },
            ]}
          />
        ))}
      </View>
      <AppText variant="caption" color={theme.expense} style={{ minHeight: 18 }}>
        {error ?? ''}
      </AppText>
      <View style={styles.pad}>
        {KEYS.map((k) => {
          if (k === 'bio' && !onBiometrics) return <View key={k} style={styles.key} />;
          return (
            <Pressable
              key={k}
              accessibilityRole="button"
              accessibilityLabel={k}
              accessibilityState={{ disabled: disabled && k !== 'bio' }}
              onPress={() => press(k)}
              style={({ pressed }) => [
                styles.key,
                { backgroundColor: pressed ? theme.surfaceAlt : theme.surface, opacity: disabled && k !== 'bio' ? 0.4 : 1 },
              ]}
            >
              {k === 'del' ? (
                <Ionicons name="backspace-outline" size={24} color={theme.text} />
              ) : k === 'bio' ? (
                <Ionicons name="finger-print" size={26} color={theme.accentText} />
              ) : (
                <AppText variant="title" style={{ fontWeight: '400' }}>
                  {k}
                </AppText>
              )}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  dot: { width: 14, height: 14, borderRadius: 7, borderWidth: 1.5 },
  pad: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    width: 3 * 76 + 2 * 20,
    gap: 20,
    justifyContent: 'center',
  },
  key: {
    width: 76,
    height: 76,
    borderRadius: 38,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
