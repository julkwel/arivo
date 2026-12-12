import { Stack } from 'expo-router';
import { SQLiteProvider } from 'expo-sqlite';
import { StatusBar } from 'expo-status-bar';
import * as SystemUI from 'expo-system-ui';
import { useEffect } from 'react';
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
          <Stack.Screen name="pin" options={modal} />
          <Stack.Screen name="loan-form" options={modal} />
          <Stack.Screen name="repayment" options={modal} />
          <Stack.Screen name="loans" />
          <Stack.Screen name="loan" />
          <Stack.Screen name="forecast" />
          <Stack.Screen name="analytics" />
          <Stack.Screen name="settings" />
          <Stack.Screen name="rates" />
        </Stack>
      </OnboardingGate>
    </LockGate>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SQLiteProvider databaseName={DATABASE_NAME} onInit={migrate}>
        <AppProvider>
          <LockProvider>
            <Navigator />
          </LockProvider>
        </AppProvider>
      </SQLiteProvider>
    </SafeAreaProvider>
  );
}
