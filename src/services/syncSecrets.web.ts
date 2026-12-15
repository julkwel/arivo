import { parseSecrets, serializeSecrets, type SyncSecrets } from '../domain/sync/secrets';

export type { SyncSecrets };

/**
 * Web (iPhone PWA): no Keychain. The secrets go to IndexedDB, encrypted with an AES-GCM key
 * that WebCrypto never lets out (non-extractable, stored as a key object). Weaker than the
 * native apps: a script running in the page could still use the key (docs §6.2).
 */
const DB_NAME = 'arivo-sync';
const STORE = 'secrets';

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = action(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

async function wrappingKey(): Promise<CryptoKey> {
  const existing = await run<CryptoKey | undefined>('readonly', (s) => s.get('key'));
  if (existing) return existing;
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  await run('readwrite', (s) => s.put(key, 'key'));
  return key;
}

export async function loadSyncSecrets(): Promise<SyncSecrets | null> {
  try {
    const sealed = await run<{ iv: Uint8Array; data: ArrayBuffer } | undefined>('readonly', (s) => s.get('secrets'));
    if (!sealed) return null;
    const key = await run<CryptoKey | undefined>('readonly', (s) => s.get('key'));
    if (!key) return null;
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.iv as BufferSource }, key, sealed.data);
    return parseSecrets(new TextDecoder().decode(plain));
  } catch (e) {
    console.warn('[arivo] sync key unreadable', e);
    return null;
  }
}

export async function saveSyncSecrets(s: SyncSecrets): Promise<void> {
  const key = await wrappingKey();
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(serializeSecrets(s)));
  await run('readwrite', (st) => st.put({ iv, data }, 'secrets'));
}

export async function deleteSyncSecrets(): Promise<void> {
  await run('readwrite', (s) => s.delete('secrets'));
}
