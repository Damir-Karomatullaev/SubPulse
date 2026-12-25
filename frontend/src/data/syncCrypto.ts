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
