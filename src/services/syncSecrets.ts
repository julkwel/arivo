import * as SecureStore from 'expo-secure-store';
import { parseSecrets, serializeSecrets, type SyncSecrets } from '../domain/sync/secrets';

export type { SyncSecrets };

// SecureStore: Keystore-encrypted on Android, Keychain on iOS. Never in SQLite nor in the backup.
const KEY = 'arivo.sync';

export async function loadSyncSecrets(): Promise<SyncSecrets | null> {
  try {
    return parseSecrets(await SecureStore.getItemAsync(KEY));
  } catch (e) {
    console.warn('[arivo] sync key unreadable', e);
    return null;
  }
}

export async function saveSyncSecrets(s: SyncSecrets): Promise<void> {
  await SecureStore.setItemAsync(KEY, serializeSecrets(s));
}

export async function deleteSyncSecrets(): Promise<void> {
  await SecureStore.deleteItemAsync(KEY);
}
