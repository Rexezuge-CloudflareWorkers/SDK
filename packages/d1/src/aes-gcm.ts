import { base64ToBytes, bytesToBase64 } from '@rexezuge/shared';

/**
 * AES-GCM envelope for values that must be recoverable.
 *
 * Converged from the seven drifted copies of `backend-data/crypto/aes-gcm.ts`
 * (AWS, CalDAV, Durable-DAV, Edge-Git, Edge-Sonic, Mail-Meow, Mail-Otter).
 * Durable-DAV's is the canonical shape; names are de-scoped from
 * "replication" because every repo that encrypts a secret — replication remote
 * passwords, SES credentials, OAuth client secrets — has the same problem.
 *
 * Key material is base64 of exactly 32 bytes. A missing or wrong-sized key
 * throws rather than returning plaintext: the alternative — a helper that
 * quietly passes the value through when it cannot encrypt — would store the
 * secret in the clear on exactly the deployments that forgot to configure a
 * key, and nothing would report it.
 */

const KEY_BYTES = 32;
const IV_BYTES = 12;

class AesGcmKeyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AesGcmKeyError';
  }
}

function rawKey(encodedKey: string | undefined | null): Uint8Array {
  if (typeof encodedKey !== 'string' || encodedKey.trim() === '') {
    throw new AesGcmKeyError('Encryption key is not configured; the secret cannot be stored');
  }
  let raw: Uint8Array;
  try {
    raw = base64ToBytes(encodedKey.trim());
  } catch {
    throw new AesGcmKeyError('Encryption key is not valid base64');
  }
  if (raw.byteLength !== KEY_BYTES) {
    throw new AesGcmKeyError(`Encryption key must decode to ${KEY_BYTES} bytes, got ${raw.byteLength}`);
  }
  return raw;
}

async function importKey(encodedKey: string | undefined | null): Promise<CryptoKey> {
  const raw = rawKey(encodedKey);
  try {
    return await crypto.subtle.importKey('raw', raw as BufferSource, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  } catch {
    throw new AesGcmKeyError('Encryption key could not be imported as an AES-GCM key');
  }
}

interface EncryptedEnvelope {
  ciphertext: string;
  iv: string;
}

/**
 * Encrypt one secret. The IV is random per call and returned alongside the
 * ciphertext so the caller can store the pair — reusing an IV under one key
 * destroys GCM's security guarantees outright, which is why it is not
 * internal to the ciphertext.
 */
async function encryptSecret(plaintext: string, encodedKey: string | undefined | null): Promise<EncryptedEnvelope> {
  const key = await importKey(encodedKey);
  const iv: Uint8Array = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed: ArrayBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    new TextEncoder().encode(plaintext),
  );
  return { ciphertext: bytesToBase64(new Uint8Array(sealed)), iv: bytesToBase64(iv) };
}

/**
 * Decrypt one envelope.
 *
 * Throws on a wrong key or tampered ciphertext rather than returning garbage:
 * a fail-closed decrypt turns a config mistake into a loud, immediate error
 * instead of corrupt data flowing into a downstream request.
 */
async function decryptSecret(envelope: EncryptedEnvelope, encodedKey: string | undefined | null): Promise<string> {
  const key = await importKey(encodedKey);
  const iv: Uint8Array = base64ToBytes(envelope.iv);
  const ciphertext: Uint8Array = base64ToBytes(envelope.ciphertext);
  let opened: ArrayBuffer;
  try {
    opened = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, ciphertext as BufferSource);
  } catch {
    // A wrong key and a tampered ciphertext are the same failure to GCM — it
    // authenticates the tag and refuses — and both must land as a typed error.
    // Without this the platform's `OperationError: The operation failed for
    // an operation-specific reason` escapes: a caller catching the documented
    // `AesGcmKeyError` misses it, a fail-closed caller that catches by type
    // falls through, and the one place it surfaces is a run's error message
    // with nothing an owner can act on.
    throw new AesGcmKeyError('The envelope could not be decrypted: wrong key or tampered ciphertext');
  }
  return new TextDecoder().decode(opened);
}

const SALT_BYTES = 16;

/**
 * The salted envelope: `{ ciphertext, iv, salt }`, all base64. Always these three string fields, whatever the
 * plaintext, so a column set (`payload`, `payload_iv`, `payload_salt`) never varies in shape.
 */
interface SaltedEncryptedEnvelope extends EncryptedEnvelope {
  salt: string;
}

/**
 * Domain separation for the salted envelope: the HKDF `info` string. Required and non-empty, because two
 * columns sealed under one master key must not derive the same key stream; name the purpose
 * (`'mail-otter-email-action-v1'`). It is part of the stored format: change it and every row stops opening.
 */
interface SaltedOptions {
  info: string;
}

function infoBytes(options: SaltedOptions): Uint8Array {
  if (typeof options?.info !== 'string' || options.info === '') {
    throw new AesGcmKeyError('A salted envelope needs a non-empty HKDF info string');
  }
  return new TextEncoder().encode(options.info);
}

/**
 * The per-envelope AES-256-GCM key: HKDF-SHA-256 over the 32-byte master key, with the envelope's salt and the
 * caller's `info`. Fixed parameters on purpose (no algorithm, hash or length option): this is the format Mail-Bee
 * and Mail-Otter already store, and a knob here is a knob that can silently make rows unreadable.
 */
async function deriveSaltedKey(encodedKey: string | undefined | null, salt: Uint8Array, info: Uint8Array): Promise<CryptoKey> {
  const raw = rawKey(encodedKey);
  try {
    const master = await crypto.subtle.importKey('raw', raw as BufferSource, 'HKDF', false, ['deriveKey']);
    return await crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: salt as BufferSource, info: info as BufferSource },
      master,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt'],
    );
  } catch {
    throw new AesGcmKeyError('Encryption key could not be used to derive an AES-GCM key');
  }
}

function fixedBytes(value: unknown, length: number): Uint8Array {
  if (typeof value !== 'string') throw new AesGcmKeyError('The envelope could not be decrypted: malformed envelope');
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(value);
  } catch {
    throw new AesGcmKeyError('The envelope could not be decrypted: malformed envelope');
  }
  if (bytes.byteLength !== length) throw new AesGcmKeyError('The envelope could not be decrypted: malformed envelope');
  return bytes;
}

/**
 * Encrypt one secret with a per-envelope salt (the salted variant of {@link encryptSecret}).
 *
 * Byte-compatible with the HKDF envelope Mail-Bee's and Mail-Otter's `EmailActionDAO` store: a fresh random 16-byte
 * salt, a fresh random 12-byte IV, key = HKDF-SHA-256(master, salt, info), AES-256-GCM. The salt and IV are random
 * per call and cannot be supplied (a caller-chosen IV is how GCM nonces get reused). Same key rules as
 * {@link encryptSecret}: a missing, non-base64 or non-32-byte key throws, never encrypts.
 */
async function encryptSecretSalted(
  plaintext: string,
  encodedKey: string | undefined | null,
  options: SaltedOptions,
): Promise<SaltedEncryptedEnvelope> {
  const info = infoBytes(options);
  const salt: Uint8Array = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const iv: Uint8Array = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const key = await deriveSaltedKey(encodedKey, salt, info);
  const sealed: ArrayBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    key,
    new TextEncoder().encode(plaintext),
  );
  return { ciphertext: bytesToBase64(new Uint8Array(sealed)), iv: bytesToBase64(iv), salt: bytesToBase64(salt) };
}

/**
 * Decrypt a salted envelope. Fails closed with `AesGcmKeyError` on a wrong key, wrong `info`, a tampered
 * ciphertext or a malformed envelope (salt not 16 bytes, IV not 12). Every failure carries one of a few fixed
 * messages: no key, salt, IV, `info` or ciphertext byte is ever echoed.
 */
async function decryptSecretSalted(
  envelope: SaltedEncryptedEnvelope,
  encodedKey: string | undefined | null,
  options: SaltedOptions,
): Promise<string> {
  const info = infoBytes(options);
  const salt = fixedBytes(envelope?.salt, SALT_BYTES);
  const iv = fixedBytes(envelope?.iv, IV_BYTES);
  if (typeof envelope.ciphertext !== 'string') throw new AesGcmKeyError('The envelope could not be decrypted: malformed envelope');
  const key = await deriveSaltedKey(encodedKey, salt, info);
  let opened: ArrayBuffer;
  try {
    const ciphertext: Uint8Array = base64ToBytes(envelope.ciphertext);
    opened = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: iv as BufferSource }, key, ciphertext as BufferSource);
  } catch {
    throw new AesGcmKeyError('The envelope could not be decrypted: wrong key or tampered ciphertext');
  }
  return new TextDecoder().decode(opened);
}

/**
Round-trip helper for tests and one-shot migrations.
*/
async function roundTripSecret(plaintext: string, encodedKey: string): Promise<string> {
  const envelope: EncryptedEnvelope = await encryptSecret(plaintext, encodedKey);
  return decryptSecret(envelope, encodedKey);
}

export {
  AesGcmKeyError,
  decryptSecret,
  decryptSecretSalted,
  encryptSecret,
  encryptSecretSalted,
  roundTripSecret,
  IV_BYTES,
  KEY_BYTES,
  SALT_BYTES,
};
export type { EncryptedEnvelope, SaltedEncryptedEnvelope, SaltedOptions };
