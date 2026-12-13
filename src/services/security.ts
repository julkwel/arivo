import * as Crypto from 'expo-crypto';
import * as LocalAuthentication from 'expo-local-authentication';
import * as ScreenCapture from 'expo-screen-capture';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { hashPin, parseAttempts, parsePinRecord, type Attempts, type PinRecord } from '../domain/pin';

// SecureStore: Keystore-encrypted on Android, Keychain on iOS, never in backups.
const PIN_KEY = 'arivo.pin';
const ATTEMPTS_KEY = 'arivo.pinAttempts';

export async function loadPin(): Promise<PinRecord | null> {
  return parsePinRecord(await SecureStore.getItemAsync(PIN_KEY));
}

export async function savePin(pin: string): Promise<PinRecord> {
  const record = await hashPin(pin, Crypto.getRandomBytes(16));
  await SecureStore.setItemAsync(PIN_KEY, JSON.stringify(record));
  return record;
}

export async function deletePin(): Promise<void> {
  await SecureStore.deleteItemAsync(PIN_KEY);
  await SecureStore.deleteItemAsync(ATTEMPTS_KEY);
}

export async function loadAttempts(): Promise<Attempts> {
  try {
    return parseAttempts(await SecureStore.getItemAsync(ATTEMPTS_KEY));
  } catch {
    return parseAttempts(null);
  }
}

export async function saveAttempts(a: Attempts): Promise<void> {
  await SecureStore.setItemAsync(ATTEMPTS_KEY, JSON.stringify(a));
}

/**
 * Blurs the app in the iOS app switcher, screenshots stay allowed. Nothing on Android: hiding
 * the preview there takes FLAG_SECURE, which also blocks screenshots (users share them).
 */
export async function protectAppPreview(on: boolean): Promise<void> {
  try {
    if (Platform.OS === 'ios') {
      await (on ? ScreenCapture.enableAppSwitcherProtectionAsync(0.9) : ScreenCapture.disableAppSwitcherProtectionAsync());
    } else {
      // Clears the flag set by versions up to 1.1.0.
      await ScreenCapture.allowScreenCaptureAsync('pin');
    }
  } catch (e) {
    console.warn('[arivo] app preview protection unavailable', e);
  }
}

export async function biometricsAvailable(): Promise<boolean> {
  try {
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
  } catch {
    return false;
  }
}

/** Fingerprint or face only: cancelling falls back to the PIN, not to the phone's own code. */
export async function authenticateBiometric(promptMessage: string, cancelLabel: string): Promise<boolean> {
  try {
    const r = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel,
      disableDeviceFallback: true,
    });
    return r.success;
  } catch {
    return false;
  }
}
