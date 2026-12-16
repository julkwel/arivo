import { Stack } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { DATABASE_NAME, migrate } from '../db/schema';
import { configureNotifications } from '../services/notifications';
import { AppProvider, useApp } from '../state/AppProvider';
import { LockProvider } from '../state/LockProvider';
import { LockGate } from '../ui/LockGate';
import { OnboardingGate } from '../ui/Onboarding';

configureNotifications();

function Navigator() {
  const { theme } = useApp();
  useEffect(() => {
    SystemUI.setBackgroundColorAsync(theme.bg);
  }, [theme.bg]);
  const modal = {
    presentation: 'modal' as const,
    headerShown: false,
    contentStyle: { backgroundColor: theme.bg },
  };
  return (
    <LockGate>
      <StatusBar style={theme.dark ? 'light' : 'dark'} />
      <OnboardingGate>
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: theme.bg },
          }}
        >
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="transaction" options={modal} />
          <Stack.Screen name="account" options={modal} />
          <Stack.Screen name="recurring-form" options={modal} />
          <Stack.Screen name="pay" options={modal} />
          <Stack.Screen name="scan" options={modal} />
          <Stack.Screen name="pin" options={modal} />
          <Stack.Screen name="loan-form" options={modal} />
          <Stack.Screen name="repayment" options={modal} />
          <Stack.Screen name="goal-form" options={modal} />
          <Stack.Screen name="contribution" options={modal} />
          <Stack.Screen name="credit-form" options={modal} />
          <Stack.Screen name="project-form" options={modal} />
          <Stack.Screen name="project-redo" options={modal} />
          <Stack.Screen name="loans" />
          <Stack.Screen name="loan" />
          <Stack.Screen name="goals" />
          <Stack.Screen name="goal" />
          <Stack.Screen name="projects" />
          <Stack.Screen name="project" />
          <Stack.Screen name="credits" />
          <Stack.Screen name="credit" />
          <Stack.Screen name="credit-simulator" />
          <Stack.Screen name="forecast" />
          <Stack.Screen name="analytics" />
          <Stack.Screen name="recurring" />
          <Stack.Screen name="rates" />
          <Stack.Screen name="family" />
          <Stack.Screen name="family-create" options={modal} />
          <Stack.Screen name="family-join" options={modal} />
          <Stack.Screen name="family-invite" options={modal} />
          <Stack.Screen name="family-words" options={modal} />
        </Stack>
      </OnboardingGate>
    </LockGate>
  );
}

/**
 * Web only: right after a reload, the previous page's SQLite worker can still hold the database
 * file for a moment (OPFS access handle), so opening it fails; the provider is remounted to retry.
 */
function useWebDatabaseRetry() {
  const [attempt, setAttempt] = useState(0);
  const pending = useRef(false);
  const onError = useCallback(
    (e: Error) => {
      if (attempt >= 20) throw e;
      if (pending.current) return;
      pending.current = true;
      setTimeout(() => {
        pending.current = false;
        setAttempt((a) => a + 1);
      }, 250);
    },
    [attempt],
  );
  return Platform.OS === 'web' ? { key: attempt, onError } : { key: 0, onError: undefined };
}

export default function RootLayout() {
  const retry = useWebDatabaseRetry();
  return (
    <SafeAreaProvider>
      <SQLiteProvider key={retry.key} databaseName={DATABASE_NAME} onInit={migrate} onError={retry.onError}>
        <AppProvider>
          <LockProvider>
            <Navigator />
          </LockProvider>
        </AppProvider>
      </SQLiteProvider>
    </SafeAreaProvider>
  );
}
