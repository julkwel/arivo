import { fromBase64Url, SEED_BYTES, toBase64Url } from './crypto';

/** What a phone of a family keeps secret: the family seed (the 12 words) and its server access. */
export interface SyncSecrets {
  seed: Uint8Array;
  deviceToken: string;
}

export function serializeSecrets({ seed, deviceToken }: SyncSecrets): string {
  return JSON.stringify({ s: toBase64Url(seed), t: deviceToken });
}

export function parseSecrets(text: string | null): SyncSecrets | null {
  if (!text) return null;
  try {
    const data = JSON.parse(text) as { s?: unknown; t?: unknown };
    const seed = typeof data.s === 'string' ? fromBase64Url(data.s) : null;
    if (!seed || seed.length !== SEED_BYTES || typeof data.t !== 'string' || !data.t) return null;
    return { seed, deviceToken: data.t };
  } catch {
    return null;
  }
}
