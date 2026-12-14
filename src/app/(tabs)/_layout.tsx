import Ionicons from '@expo/vector-icons/Ionicons';
import { Tabs, useRouter } from 'expo-router';
import { useCallback, useRef, useState, type ComponentRef } from 'react';
import { Pressable, StyleSheet, View, useWindowDimensions, type ColorValue } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp } from '../../state/AppProvider';
import type { IconName } from '../../ui/components';
import { FAB_SIZE, FabMenu } from '../../ui/FabMenu';
import { fabHref, type FabAction } from '../../ui/fabArc';

const icon = (name: IconName, active: IconName) =>
  function TabIcon({ color, focused }: { color: ColorValue; focused: boolean }) {
    return <Ionicons name={focused ? active : name} size={23} color={color as string} />;
  };

export default function TabsLayout() {
  const { theme, t } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const fab = useRef<ComponentRef<typeof View>>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  // Centre of the "+", measured when pressed; the estimate only serves if measuring fails.
  const [anchor, setAnchor] = useState({ x: width / 2, y: height - 47 - insets.bottom });
  const openMenu = () => {
    if (menuOpen) return;
    const node = fab.current;
    if (!node) return setMenuOpen(true);
    node.measureInWindow((x, y, w, h) => {
      if (w > 0) setAnchor({ x: x + w / 2, y: y + h / 2 });
      setMenuOpen(true);
    });
  };
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const select = useCallback((action: FabAction) => router.push(fabHref(action)), [router]);

  return (
    <>
      <Tabs
        screenOptions={{
          headerShown: false,
          tabBarActiveTintColor: theme.dark ? theme.accent : theme.accentText,
          tabBarInactiveTintColor: theme.textMuted,
          tabBarStyle: {
            backgroundColor: theme.tabBar,
            borderTopColor: theme.border,
            height: 64 + insets.bottom,
            paddingTop: 6,
          },
          tabBarLabelStyle: { fontSize: 11, fontWeight: '500' },
          sceneStyle: { backgroundColor: theme.bg },
        }}
      >
        <Tabs.Screen
          name="index"
          options={{
            title: t.tabs.dashboard,
            tabBarIcon: icon('home-outline', 'home'),
          }}
        />
        <Tabs.Screen
          name="transactions"
          options={{
            title: t.tabs.transactions,
            tabBarIcon: icon('list-outline', 'list'),
          }}
        />
        <Tabs.Screen
          name="add"
          options={{
            title: '',
            tabBarButton: () => (
              <View style={styles.fabSlot}>
                <Pressable
                  ref={fab}
                  accessibilityRole="button"
                  accessibilityLabel={t.fab.open}
                  accessibilityHint={t.fab.hint}
                  accessibilityState={{ expanded: menuOpen }}
                  onPress={openMenu}
                  onLongPress={() => select('expense')}
                  style={({ pressed }) => [
                    styles.fab,
                    {
                      backgroundColor: theme.accent,
                      opacity: pressed ? 0.85 : 1,
                    },
                  ]}
                >
                  <Ionicons name="add" size={32} color={theme.onAccent} />
                </Pressable>
              </View>
            ),
          }}
        />
        <Tabs.Screen
          name="accounts"
          options={{
            title: t.tabs.accounts,
            tabBarIcon: icon('wallet-outline', 'wallet'),
          }}
        />
        <Tabs.Screen
          name="settings"
          options={{
            title: t.tabs.settings,
            tabBarIcon: icon('settings-outline', 'settings'),
          }}
        />
      </Tabs>
      <FabMenu open={menuOpen} anchor={anchor} onClose={closeMenu} onSelect={select} />
    </>
  );
}

const styles = StyleSheet.create({
  fabSlot: { flex: 1, alignItems: 'center' },
  fab: {
    width: FAB_SIZE,
    height: FAB_SIZE,
    borderRadius: FAB_SIZE / 2,
    marginTop: -18,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 4 },
    elevation: 6,
  },
});
