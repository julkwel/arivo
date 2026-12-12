import { hashPin, parseAttempts, parsePinRecord, type Attempts, type PinRecord } from '../domain/pin';

// Web (iPhone PWA): no Keychain, so the salted PBKDF2 hash goes to the browser's storage,
// next to the SQLite database. Weaker than the native apps; still never the PIN itself.
const PIN_KEY = 'arivo.pin';
const ATTEMPTS_KEY = 'arivo.pinAttempts';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export async function loadPin(): Promise<PinRecord | null> {
  return parsePinRecord(read(PIN_KEY));
}

export async function savePin(pin: string): Promise<PinRecord> {
  const record = await hashPin(pin, crypto.getRandomValues(new Uint8Array(16)));
  localStorage.setItem(PIN_KEY, JSON.stringify(record));
  return record;
}

export async function deletePin(): Promise<void> {
  localStorage.removeItem(PIN_KEY);
  localStorage.removeItem(ATTEMPTS_KEY);
}

export async function loadAttempts(): Promise<Attempts> {
  try {
    return parseAttempts(read(ATTEMPTS_KEY));
  } catch {
    return parseAttempts(null);
  }
}

export async function saveAttempts(a: Attempts): Promise<void> {
  localStorage.setItem(ATTEMPTS_KEY, JSON.stringify(a));
}

/** No app switcher protection on the web. */
export async function protectAppPreview(_on: boolean): Promise<void> {}

/** No Face ID on the web: the PIN only. */
export async function biometricsAvailable(): Promise<boolean> {
  return false;
}

export async function authenticateBiometric(_promptMessage: string, _cancelLabel: string): Promise<boolean> {
  return false;
}
