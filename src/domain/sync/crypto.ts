import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { hmac } from '@noble/hashes/hmac.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8ToBytes } from '@noble/hashes/utils.js';
import { entropyToMnemonic, mnemonicToEntropy } from '@scure/bip39';
import { wordlist as english } from '@scure/bip39/wordlists/english.js';
import { wordlist as french } from '@scure/bip39/wordlists/french.js';
import type { Hlc } from './hlc';
import { parseRecord, type SyncRecord } from './records';

/**
 * End-to-end encryption of the family's records (docs/sync-famille.md §6): the server only
 * sees opaque ids, clocks and ciphertexts. Pure: randomness (seed, nonces) comes from the caller.
 */

/** 128 bits: what the 12 recovery words hold. */
export const SEED_BYTES = 16;
export const NONCE_BYTES = 24;

export interface FamilyKeys {
  /** Public name of the family on the server (22 characters). */
  familyId: string;
  /** XChaCha20-Poly1305 key of the records. */
  enc: Uint8Array;
  /** HMAC key of the record ids. */
  mac: Uint8Array;
  /** Proves to the server that a phone belongs to the family (join, re-create); decrypts nothing. */
  authKey: string;
}

export function deriveKeys(seed: Uint8Array): FamilyKeys {
  if (seed.length !== SEED_BYTES) throw new Error('invalid seed');
  const root = hkdf(sha256, seed, undefined, utf8ToBytes('arivo-sync-v1'), 32);
  const sub = (info: string, length = 32) => hkdf(sha256, root, undefined, utf8ToBytes(info), length);
  return {
    familyId: toBase64Url(sub('family-id', 16)),
    enc: sub('enc'),
    mac: sub('mac'),
    authKey: toBase64Url(sub('auth')),
  };
}

// Recovery words (BIP39)

export type WordsLanguage = 'fr' | 'en';

const LISTS: Record<WordsLanguage, readonly string[]> = { fr: french, en: english };

/** Lowercase, without accents: "Académie" and "academie" are the same word. */
export const plain = (w: string) => w.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();

const PLAIN: Record<WordsLanguage, Map<string, string>> = {
  fr: new Map(french.map((w) => [plain(w), w])),
  en: new Map(english.map((w) => [plain(w), w])),
};

export function seedToWords(seed: Uint8Array, language: WordsLanguage): string[] {
  if (seed.length !== SEED_BYTES) throw new Error('invalid seed');
  // NFC: composed accents, as typed and displayed everywhere.
  return entropyToMnemonic(seed, LISTS[language] as string[])
    .split(' ')
    .map((w) => w.normalize('NFC'));
}

/** The seed of 12 typed words, in French or English, accents and case ignored; null if they are not a valid phrase. */
export function wordsToSeed(typed: string): Uint8Array | null {
  const words = typed.trim().split(/\s+/).map(plain);
  if (words.length !== 12) return null;
  for (const language of ['fr', 'en'] as const) {
    const canonical = words.map((w) => PLAIN[language].get(w));
    if (canonical.some((w) => w == null)) continue;
    try {
      return mnemonicToEntropy(canonical.join(' '), LISTS[language] as string[]);
    } catch {
      // Wrong checksum: a word mistyped into another valid word.
    }
  }
  return null;
}

// Records

/** What the server stores for one record (docs §4.2). */
export interface Envelope {
  /** HMAC of "table:uid": stable and opaque. */
  kid: string;
  /** In clear, so the server keeps the latest version. */
  hlc: Hlc;
  /** base64url(nonce ‖ ciphertext ‖ tag). */
  blob: string;
}

export const recordKid = (keys: FamilyKeys, t: string, uid: string) => toBase64Url(hmac(sha256, keys.mac, utf8ToBytes(`${t}:${uid}`)));

/** Binds a ciphertext to its family, id and clock: the server cannot move or replay it elsewhere. */
const aad = (keys: FamilyKeys, kid: string, hlc: Hlc) => utf8ToBytes(`${keys.familyId}|${kid}|${hlc}`);

export function encryptRecord(keys: FamilyKeys, record: SyncRecord, nonce: Uint8Array): Envelope {
  if (nonce.length !== NONCE_BYTES) throw new Error('invalid nonce');
  const kid = recordKid(keys, record.t, record.uid);
  const sealed = xchacha20poly1305(keys.enc, nonce, aad(keys, kid, record.hlc)).encrypt(utf8ToBytes(JSON.stringify(record)));
  const blob = new Uint8Array(NONCE_BYTES + sealed.length);
  blob.set(nonce);
  blob.set(sealed, NONCE_BYTES);
  return { kid, hlc: record.hlc, blob: toBase64Url(blob) };
}

/** The record of an envelope; throws if it was altered, is not the family's, or does not match its id and clock. */
export function decryptRecord(keys: FamilyKeys, env: Envelope): SyncRecord {
  const blob = fromBase64Url(env.blob);
  if (!blob || blob.length < NONCE_BYTES + 16) throw new Error('invalid blob');
  const plainText = xchacha20poly1305(keys.enc, blob.subarray(0, NONCE_BYTES), aad(keys, env.kid, env.hlc)).decrypt(blob.subarray(NONCE_BYTES));
  const record = parseRecord(JSON.parse(utf8ToString(plainText)));
  if (record.hlc !== env.hlc || recordKid(keys, record.t, record.uid) !== env.kid) throw new Error('record does not match its envelope');
  return record;
}

// Device names (the list of the family's phones): encrypted too, the server sees none.

const LABEL_MAX = 60;

export function sealLabel(keys: FamilyKeys, label: string, nonce: Uint8Array): string {
  if (nonce.length !== NONCE_BYTES) throw new Error('invalid nonce');
  const text = utf8ToBytes(Array.from(label).slice(0, LABEL_MAX).join(''));
  const sealed = xchacha20poly1305(keys.enc, nonce, utf8ToBytes(`${keys.familyId}|label`)).encrypt(text);
  const out = new Uint8Array(NONCE_BYTES + sealed.length);
  out.set(nonce);
  out.set(sealed, NONCE_BYTES);
  return toBase64Url(out);
}

/** null if it is not a label of this family. */
export function openLabel(keys: FamilyKeys, sealed: string | null): string | null {
  const bytes = sealed ? fromBase64Url(sealed) : null;
  if (!bytes || bytes.length < NONCE_BYTES + 16) return null;
  try {
    const aad = utf8ToBytes(`${keys.familyId}|label`);
    return utf8ToString(xchacha20poly1305(keys.enc, bytes.subarray(0, NONCE_BYTES), aad).decrypt(bytes.subarray(NONCE_BYTES)));
  } catch {
    return null;
  }
}

// Pairing QR (docs §6.3, §6.4)

export interface Pairing {
  seed: Uint8Array;
  /** Sync server; absent from a printed recovery QR (the default server is used). */
  serverUrl: string | null;
  /** One-time invitation of a new phone; absent from a recovery QR. */
  invite: string | null;
}

const PAIRING_PREFIX = 'arivo-sync:1?';

/** "arivo-sync:1?u=<server>&i=<invite>&s=<seed>": scanned by the new phone, never sent to the server. */
export function pairingPayload({ seed, serverUrl, invite }: Pairing): string {
  const params: string[] = [];
  if (serverUrl) params.push(`u=${encodeURIComponent(serverUrl)}`);
  if (invite) params.push(`i=${encodeURIComponent(invite)}`);
  params.push(`s=${toBase64Url(seed)}`);
  return PAIRING_PREFIX + params.join('&');
}

export function parsePairing(text: string): Pairing | null {
  const t = text.trim();
  if (!t.startsWith(PAIRING_PREFIX)) return null;
  const params = new Map<string, string>();
  try {
    for (const part of t.slice(PAIRING_PREFIX.length).split('&')) {
      const i = part.indexOf('=');
      if (i > 0) params.set(part.slice(0, i), decodeURIComponent(part.slice(i + 1)));
    }
  } catch {
    return null;
  }
  const seed = fromBase64Url(params.get('s') ?? '');
  if (!seed || seed.length !== SEED_BYTES) return null;
  const serverUrl = params.get('u') ?? null;
  if (serverUrl != null && !/^https:\/\/[a-z0-9.-]+(:\d+)?(\/[\w./-]*)?$/i.test(serverUrl)) return null;
  const invite = params.get('i') || null;
  if (invite != null && !/^[\w-]{16,128}$/.test(invite)) return null;
  return { seed, serverUrl, invite };
}

// base64url without padding (RFC 4648 §5)

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
const INDEX = new Map([...ALPHABET].map((c, i) => [c, i]));

export function toBase64Url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = Math.min(4, Math.ceil(((bytes.length - i) * 8) / 6));
    for (let j = 0; j < chars; j++) out += ALPHABET[(n >> (18 - 6 * j)) & 63];
  }
  return out;
}

export function fromBase64Url(text: string): Uint8Array | null {
  if (text.length % 4 === 1) return null;
  const out = new Uint8Array(Math.floor((text.length * 6) / 8));
  let bits = 0;
  let value = 0;
  let o = 0;
  for (const c of text) {
    const v = INDEX.get(c);
    if (v == null) return null;
    value = ((value << 6) | v) & 0xfff;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (value >> bits) & 255;
    }
  }
  return out;
}

/** UTF-8 bytes to text (Hermes has TextEncoder, not always TextDecoder). Throws on a malformed sequence. */
export function utf8ToString(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; ) {
    const b = bytes[i++];
    const extra = b < 0x80 ? 0 : b >= 0xc2 && b < 0xe0 ? 1 : b >= 0xe0 && b < 0xf0 ? 2 : b >= 0xf0 && b < 0xf5 ? 3 : -1;
    if (extra < 0 || i + extra > bytes.length) throw new Error('invalid utf-8');
    let cp = extra === 0 ? b : b & (0x3f >> extra);
    for (let j = 0; j < extra; j++) {
      const c = bytes[i++];
      if ((c & 0xc0) !== 0x80) throw new Error('invalid utf-8');
      cp = (cp << 6) | (c & 0x3f);
    }
    if ((extra === 2 && (cp < 0x800 || (cp >= 0xd800 && cp < 0xe000))) || (extra === 3 && (cp < 0x10000 || cp > 0x10ffff))) {
      throw new Error('invalid utf-8');
    }
    out += String.fromCodePoint(cp);
  }
  return out;
}
