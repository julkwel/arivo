import * as Crypto from 'expo-crypto';
import type { SQLiteDatabase } from 'expo-sqlite';
import { Platform } from 'react-native';
import { serialized } from '../db/serial';
import { clearFamilyData, disableSync, enableSync, getSyncState } from '../db/sync';
import { deriveKeys, NONCE_BYTES, openLabel, pairingPayload, SEED_BYTES, sealLabel, seedToWords, type Pairing, type WordsLanguage } from '../domain/sync/crypto';
import { createSyncApi, DEFAULT_SYNC_SERVER, SyncApiError, type DeviceAccess, type DeviceInfo } from './syncApi';
import { recoverFamily } from './syncEngine';
import { deleteSyncSecrets, loadSyncSecrets, saveSyncSecrets } from './syncSecrets';

/** Joining, creating and leaving a family (docs/sync-famille.md §6.3, §6.4), for the screens. */

export const newSeed = () => Crypto.getRandomBytes(SEED_BYTES);

/** Name of this phone in the family's list of devices. */
function deviceName(): string {
  if (Platform.OS === 'android') {
    const model = (Platform.constants as { Model?: string } | undefined)?.Model;
    return model ? `Android · ${model}` : 'Android';
  }
  if (Platform.OS === 'web') {
    const ua = typeof navigator === 'object' ? navigator.userAgent : '';
    return /iPhone|iPad/.test(ua) ? 'iPhone (web)' : /Android/.test(ua) ? 'Android (web)' : 'Web';
  }
  return Platform.OS === 'ios' ? 'iPhone' : Platform.OS;
}

async function enter(db: SQLiteDatabase, seed: Uint8Array, serverUrl: string, access: DeviceAccess, shareSettings: boolean) {
  await saveSyncSecrets({ seed, deviceToken: access.deviceToken });
  await serialized(db, () =>
    enableSync(db, { familyId: access.familyId, deviceId: access.deviceId, serverUrl, serverEpoch: access.serverEpoch }, { shareSettings }),
  );
}

/** Creates the family of this seed on the server, after the words were checked. Everything here is shared. */
export async function createFamily(db: SQLiteDatabase, seed: Uint8Array, serverUrl = DEFAULT_SYNC_SERVER) {
  const keys = deriveKeys(seed);
  const label = sealLabel(keys, deviceName(), Crypto.getRandomBytes(NONCE_BYTES));
  const access = await createSyncApi(serverUrl, null).createFamily(keys.familyId, keys.authKey, label);
  await enter(db, seed, serverUrl, access, true);
}

/** merge: this phone's data joins the family's. replace: it is erased here first. */
export type JoinMode = 'merge' | 'replace';

/**
 * Joins with a member's QR (one-time invite) or with the 12 words. With the words, a family the
 * server does not know (emptied, or another server) is created again from this phone (§7.2).
 */
export async function joinFamily(db: SQLiteDatabase, pairing: Pairing, mode: JoinMode) {
  const serverUrl = pairing.serverUrl ?? DEFAULT_SYNC_SERVER;
  const keys = deriveKeys(pairing.seed);
  const api = createSyncApi(serverUrl, null);
  const label = sealLabel(keys, deviceName(), Crypto.getRandomBytes(NONCE_BYTES));
  let access: DeviceAccess;
  let recreated = false;
  if (pairing.invite) {
    access = await api.joinWithInvite(pairing.invite, label);
    if (access.familyId !== keys.familyId) throw new SyncApiError(403, 'wrong_family');
  } else {
    try {
      access = await api.joinWithKey(keys.familyId, keys.authKey, label);
    } catch (e) {
      if (!(e instanceof SyncApiError && e.code === 'unknown_family')) throw e;
      access = await api.createFamily(keys.familyId, keys.authKey, label);
      recreated = true;
    }
  }
  if (mode === 'replace') await serialized(db, () => clearFamilyData(db));
  // A family re-created from this phone takes its settings too: nobody else has them any more.
  await enter(db, pairing.seed, serverUrl, access, recreated);
}

/** The server forgot this phone (emptied or replaced): the family is created again from here (§7.2). */
export async function recoverOnNewServer(db: SQLiteDatabase) {
  const [state, secrets] = await Promise.all([getSyncState(db), loadSyncSecrets()]);
  if (!state.enabled || !state.serverUrl || !secrets) throw new SyncApiError(0, 'no_key');
  const keys = deriveKeys(secrets.seed);
  await recoverFamily({
    db,
    api: createSyncApi(state.serverUrl, null),
    keys,
    label: sealLabel(keys, deviceName(), Crypto.getRandomBytes(NONCE_BYTES)),
    saveToken: (deviceToken) => saveSyncSecrets({ seed: secrets.seed, deviceToken }),
    lock: (write) => serialized(db, write),
  });
}

async function memberApi(db: SQLiteDatabase) {
  const [state, secrets] = await Promise.all([getSyncState(db), loadSyncSecrets()]);
  if (!state.enabled || !state.serverUrl || !state.familyId || !secrets) throw new SyncApiError(0, 'no_key');
  return { state, secrets, keys: deriveKeys(secrets.seed), api: createSyncApi(state.serverUrl, secrets.deviceToken) };
}

/** The QR content inviting a new phone: valid 10 minutes, once. The seed never goes to the server. */
export async function inviteDevice(db: SQLiteDatabase): Promise<{ payload: string; expiresAt: string }> {
  const { state, secrets, api } = await memberApi(db);
  const { invite, expiresAt } = await api.invite(state.familyId!);
  return { payload: pairingPayload({ seed: secrets.seed, serverUrl: state.serverUrl, invite }), expiresAt };
}

export interface FamilyDevice extends DeviceInfo {
  /** Decrypted name; null if it was not set or is unreadable. */
  name: string | null;
}

export async function familyDevices(db: SQLiteDatabase): Promise<FamilyDevice[]> {
  const { api, keys } = await memberApi(db);
  return (await api.devices()).map((d) => ({ ...d, name: openLabel(keys, d.label) }));
}

/** A lost phone: it loses its access to the server (it keeps its own copy, docs §6.5). */
export async function revokeDevice(db: SQLiteDatabase, deviceId: string) {
  const { api } = await memberApi(db);
  await api.revoke(deviceId);
}

/** The recovery words of the family, for the screen behind the PIN. */
export async function recoveryWords(language: WordsLanguage): Promise<string[] | null> {
  const secrets = await loadSyncSecrets();
  return secrets ? seedToWords(secrets.seed, language) : null;
}

/** Leaves the family: this phone keeps its data; the server forgets its access (best effort, offline included). */
export async function leaveFamily(db: SQLiteDatabase) {
  try {
    const { state, api } = await memberApi(db);
    if (state.deviceId) await api.revoke(state.deviceId);
  } catch (e) {
    console.warn('[arivo] device not revoked on the server', e);
  }
  await serialized(db, () => disableSync(db));
  await deleteSyncSecrets();
}
