import { createCipheriv, createHmac, hkdfSync } from 'node:crypto';
import { hchacha, xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { describe, expect, it } from 'vitest';
import {
  decryptRecord,
  deriveKeys,
  encryptRecord,
  fromBase64Url,
  pairingPayload,
  parsePairing,
  recordKid,
  seedToWords,
  toBase64Url,
  utf8ToString,
  wordsToSeed,
} from '../sync/crypto';
import { makeRecord } from '../sync/records';

const hex = (s: string) => Uint8Array.from(Buffer.from(s.replace(/\s/g, ''), 'hex'));
const toHex = (b: Uint8Array) => Buffer.from(b).toString('hex');

/** Fixed inputs of the frozen vectors: a family created with these must decrypt forever. */
const SEED = hex('000102030405060708090a0b0c0d0e0f');
const NONCE = hex('404142434445464748494a4b4c4d4e4f5051525354555657');
// schema 12 written out: the plaintext of the vector must not follow later migrations.
const RECORD = {
  ...makeRecord('transactions', '6f1c2a7e-3b4d-4e5f-8a9b-0c1d2e3f4a5b', '1765800000000-0000-ab12cd34', {
  type: 'expense',
  amount: 15000,
  fee: 0,
  to_amount: null,
  category: 'food',
  note: 'Riz, 2 kapoaka · 🍚',
  date: '2026-12-15',
  created_at: '2026-12-15T08:00:00.000Z',
  original_currency: null,
  original_amount: null,
  rate: null,
  rate_date: null,
  account_uid: '0a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d',
  to_account_uid: null,
  recurring_uid: null,
  invoice_uid: null,
  }),
  schema: 12,
};

describe('sync crypto: primitives', () => {
  it('XChaCha20-Poly1305 matches the test vector of draft-irtf-cfrg-xchacha (A.3.1)', () => {
    const key = hex('808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f');
    const plain = new TextEncoder().encode(
      "Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.",
    );
    const sealed = xchacha20poly1305(key, NONCE, hex('50515253c0c1c2c3c4c5c6c7')).encrypt(plain);
    expect(toHex(sealed)).toBe(
      'bd6d179d3e83d43b9576579493c0e939572a1700252bfaccbed2902c21396cbb731c7f1b0b4aa6440bf3a82f4eda7e39ae64c6708c54c216cb96b72e1213b4522f8c9ba40db5d945b11b69b982c1bb9e3f3fac2bc369488f76b2383565d3fff921f9664c97637da9768812f615c68b13b52e' +
        'c0875924c1c7987947deafd8780acf49',
    );
  });

  it('XChaCha20-Poly1305 is HChaCha20 + the ChaCha20-Poly1305 of Node (OpenSSL)', () => {
    const key = hex('1f'.repeat(32));
    const aad = hex('0102');
    const plain = new TextEncoder().encode('Arivo · famille');
    // Subkey from the first 16 nonce bytes, then the IETF AEAD with 4 zero bytes + the last 8.
    const u32 = (b: Uint8Array) => new Uint32Array(b.slice().buffer);
    const sub = new Uint32Array(8);
    hchacha(u32(hex('657870616e642033322d62797465206b')), u32(key), u32(NONCE.subarray(0, 16)), sub);
    const c = createCipheriv('chacha20-poly1305', new Uint8Array(sub.buffer), Buffer.concat([Buffer.alloc(4), NONCE.subarray(16)]), {
      authTagLength: 16,
    });
    c.setAAD(aad, { plaintextLength: plain.length });
    const openssl = Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
    expect(toHex(xchacha20poly1305(key, NONCE, aad).encrypt(plain))).toBe(openssl.toString('hex'));
  });
});

describe('sync crypto: family keys', () => {
  it('derives the keys with HKDF-SHA256 as Node does', () => {
    const keys = deriveKeys(SEED);
    const root = new Uint8Array(hkdfSync('sha256', SEED, new Uint8Array(0), 'arivo-sync-v1', 32));
    const sub = (info: string, n = 32) => new Uint8Array(hkdfSync('sha256', root, new Uint8Array(0), info, n));
    expect(toHex(keys.enc)).toBe(toHex(sub('enc')));
    expect(toHex(keys.mac)).toBe(toHex(sub('mac')));
    expect(keys.authKey).toBe(Buffer.from(sub('auth')).toString('base64url'));
    expect(keys.familyId).toBe(Buffer.from(sub('family-id', 16)).toString('base64url'));
    expect(keys.familyId).toHaveLength(22);
    expect(() => deriveKeys(SEED.subarray(1))).toThrow(/seed/);
  });

  it('frozen vector: family id, auth key and record id of the seed 00…0f', () => {
    const keys = deriveKeys(SEED);
    expect(keys.familyId).toBe('Hwbj9wtc-UE8DAiZPmYxlA');
    expect(keys.authKey).toBe('e0yqiFVDo4PBvRiGd-67EELWEHcQcv9XgGabcEWSC1w');
    expect(recordKid(keys, RECORD.t, RECORD.uid)).toBe(createHmac('sha256', keys.mac).update(`${RECORD.t}:${RECORD.uid}`).digest('base64url'));
    expect(recordKid(keys, RECORD.t, RECORD.uid)).toBe('ySbqq7O7VtWhdjjyMZtjxnNM3iCpQ9F8GrhGtXJwJBM');
  });
});

describe('sync crypto: recovery words', () => {
  it('matches the BIP39 test vectors', () => {
    expect(seedToWords(new Uint8Array(16), 'en').join(' ')).toBe(
      'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',
    );
    expect(seedToWords(hex('7f'.repeat(16)), 'en').join(' ')).toBe('legal winner thank year wave sausage worth useful legal winner thank yellow');
    expect(seedToWords(hex('80'.repeat(16)), 'en').join(' ')).toBe('letter advice cage absurd amount doctor acoustic avoid letter advice cage above');
  });

  it('gives 12 French words back as the seed, accents and case ignored', () => {
    const words = seedToWords(SEED, 'fr');
    expect(words).toHaveLength(12);
    expect(words.join(' ')).toBe('abaisser agréable inductif agréable éligible achat bolide boucle amateur exister dérober bloquer');
    expect(toHex(wordsToSeed(words.join(' '))!)).toBe(toHex(SEED));
    const sloppy = `  ${words.map((w) => w.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase()).join('   ')} `;
    expect(toHex(wordsToSeed(sloppy)!)).toBe(toHex(SEED));
    expect(toHex(wordsToSeed(seedToWords(SEED, 'en').join(' '))!)).toBe(toHex(SEED));
  });

  it('rejects a wrong count, an unknown word or a wrong checksum', () => {
    const words = seedToWords(SEED, 'en');
    expect(wordsToSeed(words.slice(1).join(' '))).toBeNull();
    expect(wordsToSeed([...words.slice(0, 11), 'arivo'].join(' '))).toBeNull();
    // Another valid word in last place breaks the checksum (almost always: 1 chance in 16).
    expect(wordsToSeed([...words.slice(0, 11), words[11] === 'zoo' ? 'zero' : 'zoo'].join(' '))).toBeNull();
  });

  it('accents never make two French words the same', async () => {
    const { wordlist } = await import('@scure/bip39/wordlists/french.js');
    const plain = new Set(wordlist.map((w) => w.normalize('NFKD').replace(/[̀-ͯ]/g, '')));
    expect(plain.size).toBe(2048);
  });
});

describe('sync crypto: records', () => {
  it('frozen vector: the envelope of a record', () => {
    const env = encryptRecord(deriveKeys(SEED), RECORD, NONCE);
    expect(env.hlc).toBe(RECORD.hlc);
    expect(env.blob.startsWith(toBase64Url(NONCE))).toBe(true);
    expect(env.blob).toBe(
      'QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZX0ntl1RIT5EeqpBavd7u0e8C1vFsOvxFOD_gENlrL2wZBg9It2KoJEbIP6hS0Mmrx15nKE_OcgcOWGe2pE8WNznhF0IInq93M_EcVneLtS20m96TiR02Aec2hoNmY2_kJ0tchHUTfQG3DUutFjZkPZXa-c_Gbc4tXq8A1GUJCerHiUNsoBcmf7rT6F4KXlppPCjJ_asl8lkzMWHDRaMZOo0gkrfl89o3npz_XYmJvy8hQhmyhhO9fNJhGjTvYnkGiAsj2xZS-TGbO1_z0atXoTLxvjGTLPU5_W5IJqCoLiUuFnHey3EIvRNEUyk6p1NNyghPdmLapQAv8Jg8AIVexfpxYqreWla86mhzCtHCJv_WMpkUHZvsCna0NIDWKteav60AUFbxoc1gdwcdLoCx_6VtJ11a19ib6cOt29aZOFclsNJ8dfVxo50jqUnoHS4D-lU6_tw7qZdEsOtuJbeHNlnt4s_5thWgy_NCR-40L9XXU7CpnzwDYiX7Ok66xKC4plIVSjBTBWpgAzAt-2URytijNnU9tciBoja9yld17GIZAdMeO4AKZNBDxwBWNtxFg3CNcNDbvvv9yNglaMzMJFlw9keN1rWM2JW2i6cGasoxKt0y9X5ehHPNBdwAMSr8rVSAeyBEgKvjvmi4ZtpI-9KJ5X0cqv3SKOxeWH1GFmyXG2UZSFcA',
    );
  });

  it('decrypts what it encrypts, unicode included', () => {
    const keys = deriveKeys(SEED);
    expect(decryptRecord(keys, encryptRecord(keys, RECORD, NONCE))).toEqual(RECORD);
    const deletion = makeRecord('accounts', 'a1', '1765800000000-0001-ab12cd34', null);
    expect(decryptRecord(keys, encryptRecord(keys, deletion, NONCE))).toEqual(deletion);
  });

  it('refuses an altered blob, another family, or an envelope moved to another id or clock', () => {
    const keys = deriveKeys(SEED);
    const env = encryptRecord(keys, RECORD, NONCE);
    const bytes = fromBase64Url(env.blob)!;
    bytes[40] ^= 1;
    expect(() => decryptRecord(keys, { ...env, blob: toBase64Url(bytes) })).toThrow();
    expect(() => decryptRecord(deriveKeys(hex('ff'.repeat(16))), env)).toThrow();
    const other = encryptRecord(keys, { ...RECORD, uid: 'other' }, NONCE);
    expect(() => decryptRecord(keys, { ...env, kid: other.kid })).toThrow();
    expect(() => decryptRecord(keys, { ...env, hlc: '1765800000000-0001-ab12cd34' })).toThrow();
    expect(() => decryptRecord(keys, { ...env, blob: 'AAAA' })).toThrow(/blob/);
  });
});

describe('sync crypto: pairing QR', () => {
  it('carries the server, the invitation and the seed', () => {
    const payload = pairingPayload({ seed: SEED, serverUrl: 'https://sync.evolueoo.com', invite: 'Zm9vYmFyYmF6cXV4LTEyMzQ1' });
    expect(payload).toBe('arivo-sync:1?u=https%3A%2F%2Fsync.evolueoo.com&i=Zm9vYmFyYmF6cXV4LTEyMzQ1&s=AAECAwQFBgcICQoLDA0ODw');
    expect(parsePairing(payload)).toEqual({ seed: SEED, serverUrl: 'https://sync.evolueoo.com', invite: 'Zm9vYmFyYmF6cXV4LTEyMzQ1' });
    // Printed recovery QR: the seed alone.
    expect(parsePairing(pairingPayload({ seed: SEED, serverUrl: null, invite: null }))).toEqual({ seed: SEED, serverUrl: null, invite: null });
  });

  it('refuses another QR, a short seed or a server not in https', () => {
    expect(parsePairing('https://arivo.evolueoo.com')).toBeNull();
    expect(parsePairing('arivo-sync:1?s=AAEC')).toBeNull();
    expect(parsePairing('arivo-sync:1?u=http%3A%2F%2Fevil.example&s=AAECAwQFBgcICQoLDA0ODw')).toBeNull();
    expect(parsePairing('arivo-sync:1?i=x&s=AAECAwQFBgcICQoLDA0ODw')).toBeNull();
    expect(parsePairing('arivo-sync:1?s=%E0%A4%A')).toBeNull();
  });
});

describe('sync crypto: encodings', () => {
  it('base64url and UTF-8 agree with Node', () => {
    for (let n = 0; n < 40; n++) {
      const bytes = Uint8Array.from({ length: n }, (_, i) => (i * 37 + n) & 255);
      expect(toBase64Url(bytes)).toBe(Buffer.from(bytes).toString('base64url'));
      expect(toHex(fromBase64Url(toBase64Url(bytes))!)).toBe(toHex(bytes));
    }
    expect(fromBase64Url('a+b/')).toBeNull();
    const text = 'Ariary · é è à ç · 🍚 · 中文 · \u0000';
    expect(utf8ToString(new TextEncoder().encode(text))).toBe(text);
    expect(() => utf8ToString(hex('c3'))).toThrow();
    expect(() => utf8ToString(hex('eda080'))).toThrow();
  });
});

describe('sync crypto: speed', () => {
  it('encrypts and decrypts 10 000 records', () => {
    const keys = deriveKeys(SEED);
    const start = performance.now();
    const envs = Array.from({ length: 10000 }, (_, i) => encryptRecord(keys, { ...RECORD, uid: `u${i}` }, NONCE));
    const mid = performance.now();
    for (const env of envs) decryptRecord(keys, env);
    const end = performance.now();
    console.log(`sync crypto: 10 000 records encrypted in ${Math.round(mid - start)} ms, decrypted in ${Math.round(end - mid)} ms`);
    expect(end - start).toBeLessThan(20000);
  });
});
