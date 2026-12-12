import * as Crypto from 'expo-crypto';
import * as LocalAuthentication from 'expo-local-authentication';

export const PIN_PATTERN = /^\d{4,6}$/;

export function newSalt(): string {
  return Crypto.randomUUID();
}

export function hashPin(pin: string, salt: string): Promise<string> {
  return Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, `${salt}:${pin}`);
}

export async function verifyPin(pin: string, salt: string, hash: string): Promise<boolean> {
  return !!hash && (await hashPin(pin, salt)) === hash;
}

export async function biometricsAvailable(): Promise<boolean> {
  try {
    return (await LocalAuthentication.hasHardwareAsync()) && (await LocalAuthentication.isEnrolledAsync());
  } catch {
    return false;
  }
}

export async function authenticateBiometric(promptMessage: string, cancelLabel: string): Promise<boolean> {
  try {
    const r = await LocalAuthentication.authenticateAsync({
      promptMessage,
      cancelLabel,
      disableDeviceFallback: false,
    });
    return r.success;
  } catch {
    return false;
  }
}
