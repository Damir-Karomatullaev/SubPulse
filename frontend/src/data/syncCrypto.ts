import type { EncryptedEnvelope, SyncBundle } from './types';
import { SYNC_SCHEMA_VERSION } from './types';

const PBKDF2_ITERATIONS = 200_000;

export function b64uEncode(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function b64uDecode(encoded: string): Uint8Array {
  const clean = encoded.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '='.repeat((4 - (clean.length % 4)) % 4);
  const binary = atob(padded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(buf).set(bytes);
  return buf;
}

async function importAesKey(rawKey: Uint8Array): Promise<CryptoKey> {
  if (rawKey.byteLength !== 32) {
    throw new Error('AES-256-GCM key must be 32 bytes');
  }
  return crypto.subtle.importKey('raw', toArrayBuffer(rawKey), { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

export async function deriveKeyFromPassphrase(
  passphrase: string,
  salt: Uint8Array
): Promise<Uint8Array> {
  const enc = new TextEncoder();
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    enc.encode(passphrase),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: toArrayBuffer(salt),
      iterations: PBKDF2_ITERATIONS,
      hash: 'SHA-256',
    },
    keyMaterial,
    256
  );
  return new Uint8Array(bits);
}

/**
 * Matches backend/app/sync.py encrypt_json_envelope byte-for-byte.
 */
export async function encryptBundleEnvelope(
  bundle: SyncBundle,
  rawKey: Uint8Array
): Promise<EncryptedEnvelope> {
  const key = await importAesKey(rawKey);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const plaintext = new TextEncoder().encode(JSON.stringify(bundle));
  const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, key, plaintext);
  return {
    v: SYNC_SCHEMA_VERSION,
    alg: 'AES-256-GCM',
    nonce: b64uEncode(nonce),
    ciphertext: b64uEncode(new Uint8Array(cipherBuf)),
  };
}

/**
 * Matches backend/app/sync.py decrypt_json_envelope byte-for-byte.
 */
export async function decryptBundleEnvelope(
  envelope: { nonce: string; ciphertext: string },
  rawKey: Uint8Array
): Promise<SyncBundle> {
  const key = await importAesKey(rawKey);
  const nonce = b64uDecode(envelope.nonce);
  const ciphertext = b64uDecode(envelope.ciphertext);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBuffer(nonce) },
    key,
    toArrayBuffer(ciphertext)
  );
  const parsed = JSON.parse(new TextDecoder().decode(plainBuf)) as SyncBundle;
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Неверный формат расшифрованного пакета');
  }
  return parsed;
}

const PAIR_HKDF_INFO = 'subpulse-pair-v2';

export function normalizePairCode(raw: string): string {
  return raw.replace(/\D/g, '');
}

/**
 * Generates an ephemeral ECDH P-256 keypair matching Python cryptography SECP256R1 uncompressed point.
 */
export async function generateEcdhP256KeyPair(): Promise<{
  privateKey: CryptoKey;
  publicKeyB64u: string;
}> {
  const pair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const rawPub = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  return {
    privateKey: pair.privateKey,
    publicKeyB64u: b64uEncode(rawPub),
  };
}

/**
 * Derives 32-byte AES-256-GCM pairing key using ECDH P-256 + HKDF-SHA256.
 * Matches backend/app/sync.py derive_ecdh_pairing_key byte-for-byte.
 */
export async function deriveEcdhPairingKey(
  privateKey: CryptoKey,
  macPubB64u: string,
  pairCode: string
): Promise<Uint8Array> {
  const macPubRaw = b64uDecode(macPubB64u);
  const macPubKey = await crypto.subtle.importKey(
    'raw',
    toArrayBuffer(macPubRaw),
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: macPubKey },
    privateKey,
    256
  );
  const hkdfBase = await crypto.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveBits']);
  const enc = new TextEncoder();
  const salt = enc.encode(normalizePairCode(pairCode));
  const info = enc.encode(PAIR_HKDF_INFO);
  const derived = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt: toArrayBuffer(salt), info: toArrayBuffer(info) },
    hkdfBase,
    256
  );
  return new Uint8Array(derived);
}
