import Ionicons from '@expo/vector-icons/Ionicons';
import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import { useApp } from '../state/AppProvider';
import type { IconName } from './components';
import { FAB_ACTIONS, FAB_BUBBLE, FAB_LABEL_WIDTH, arcPositions, arcRadius, type FabAction } from './fabArc';
import { darkTheme } from './theme';

export const FAB_SIZE = 58;
const NATIVE = Platform.OS !== 'web';
const ICONS: Record<FabAction, IconName> = {
  expense: 'arrow-up',
  income: 'arrow-down',
  transfer: 'swap-horizontal',
  recurring: 'repeat',
};

/**
 * Arc of shortcuts above the "+" of the tab bar: one bubble on the left, two on top, one on the right.
 * `anchor` is the centre of the "+" in window coordinates; the menu draws its own "×" there.
 * It animates out before calling `onClose`, then `onSelect` when an entry was chosen, so the next
 * screen opens once the menu is gone.
 */
export function FabMenu({
  open,
  anchor,
  onClose,
  onSelect,
}: {
  open: boolean;
  anchor: { x: number; y: number };
  onClose: () => void;
  onSelect: (action: FabAction) => void;
}) {
  const { t, theme } = useApp();
  const { width } = useWindowDimensions();
  // useAnimatedValue is missing from react-native-web.
  const [progress] = useState(() => new Animated.Value(0));
  const [reduceMotion, setReduceMotion] = useState(false);
  const leaving = useRef(false);

  useEffect(() => {
    AccessibilityInfo.isReduceMotionEnabled()
      .then(setReduceMotion)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!open) return;
    leaving.current = false;
    progress.setValue(0);
    (reduceMotion
      ? Animated.timing(progress, { toValue: 1, duration: 100, useNativeDriver: NATIVE })
      : Animated.spring(progress, { toValue: 1, friction: 7, tension: 80, useNativeDriver: NATIVE })
    ).start();
  }, [open, progress, reduceMotion]);

  const close = (action?: FabAction) => {
    if (leaving.current) return;
    leaving.current = true;
    Animated.timing(progress, { toValue: 0, duration: reduceMotion ? 80 : 140, useNativeDriver: NATIVE }).start(() => {
      onClose();
      if (action) onSelect(action);
    });
  };

  // Leaving the app (or the PIN lock coming up) closes the menu, so no veil is left behind.
  useEffect(() => {
    if (!open) return;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        progress.setValue(0);
        leaving.current = true;
        onClose();
      }
    });
    return () => sub.remove();
  }, [open, onClose, progress]);

  const labels: Record<FabAction, string> = {
    expense: t.types.expense,
    income: t.types.income,
    transfer: t.types.transfer,
    recurring: t.recurring.title,
  };
  const colors: Record<FabAction, string> = {
    expense: theme.expense,
    income: theme.income,
    transfer: theme.transfer,
    recurring: theme.accentText,
  };
  const points = arcPositions(FAB_ACTIONS.length, arcRadius(width));
  const opacity = progress.interpolate({ inputRange: [0, 0.6, 1], outputRange: [0, 1, 1], extrapolate: 'clamp' });
  const rotate = progress.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '45deg'] });

  return (
    <Modal visible={open} transparent animationType="none" statusBarTranslucent onRequestClose={() => close()}>
      <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
        <Animated.View style={[StyleSheet.absoluteFill, styles.veil, { opacity }]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => close()} accessible={false} importantForAccessibility="no" />
        </Animated.View>

        {FAB_ACTIONS.map((action, i) => {
          const p = points[i];
          const color = colors[action];
          return (
            <Animated.View
              key={action}
              style={[
                styles.item,
                {
                  left: anchor.x + p.x - FAB_LABEL_WIDTH / 2,
                  top: anchor.y + p.y - FAB_BUBBLE / 2,
                  opacity,
                  transform: [
                    { translateX: progress.interpolate({ inputRange: [0, 1], outputRange: [-p.x, 0] }) },
                    { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [-p.y, 0] }) },
                    { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.3, 1] }) },
                  ],
                },
              ]}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={labels[action]}
                onPress={() => close(action)}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.bubble,
                  { backgroundColor: theme.surface, borderColor: color, opacity: pressed ? 0.85 : 1 },
                ]}
              >
                <View style={[StyleSheet.absoluteFill, styles.tint, { backgroundColor: color + '22' }]} />
                <Ionicons name={ICONS[action]} size={24} color={color} />
              </Pressable>
              <Animated.Text numberOfLines={1} style={styles.label} importantForAccessibility="no" accessibilityElementsHidden>
                {labels[action]}
              </Animated.Text>
            </Animated.View>
          );
        })}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.common.close}
          onPress={() => close()}
          style={[styles.fab, { left: anchor.x - FAB_SIZE / 2, top: anchor.y - FAB_SIZE / 2, backgroundColor: theme.accent }]}
        >
          <Animated.View style={{ transform: [{ rotate }] }}>
            <Ionicons name="add" size={32} color={theme.onAccent} />
          </Animated.View>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  veil: { backgroundColor: 'rgba(0,0,0,0.55)' },
  item: { position: 'absolute', width: FAB_LABEL_WIDTH, alignItems: 'center', gap: 6 },
  bubble: {
    width: FAB_BUBBLE,
    height: FAB_BUBBLE,
    borderRadius: FAB_BUBBLE / 2,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  tint: { borderRadius: FAB_BUBBLE / 2 },
  // Drawn on the dark veil in both themes.
  label: { color: darkTheme.text, fontSize: 13, fontWeight: '600', textAlign: 'center' },
  fab: {
    position: 'absolute',
    width: FAB_SIZE,
    height: FAB_SIZE,
    borderRadius: FAB_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 6,
  },
});
