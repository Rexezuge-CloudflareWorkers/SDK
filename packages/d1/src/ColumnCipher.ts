import { AesGcmKeyError, decryptSecret, decryptSecretSalted, encryptSecret, encryptSecretSalted } from './aes-gcm.ts';
import type { EncryptedEnvelope, SaltedEncryptedEnvelope } from './aes-gcm.ts';

/**
 * The key port of a {@link ColumnCipher} and of `EncryptedDAO`.
 *
 * Either one base64 key (the Mail-*, CalDAV-Bridge, ChordDHT-Tracker shape),
 * or the keys to try in preference order (Edge-Git's): `keys[0]` is the only
 * key new ciphertext is written under, and the rest are decrypt-only fallbacks
 * for rows written before a rotation.
 *
 * The composition root resolves it once (from a secret binding, a KMS, a test
 * fixture); the cipher never reads `env`, so it cannot use a key it was not wired
 * with and is testable without a real secret.
 */
type EncryptionKeys = string | readonly string[];

/**
 * A key port that is resolved lazily: a function returning the same shapes as {@link EncryptionKeys}, synchronously
 * or as a promise (a Secrets Store binding's `get()`, a KMS call). It is called **at most once per cipher**
 * (on the first `seal` / `open`) and a successful result is cached; a rejection, an empty list or a non-string key
 * fails that call closed with an `AesGcmKeyError` and is **not** cached, so the next call asks again.
 */
type EncryptionKeyProvider = () => EncryptionKeys | Promise<EncryptionKeys>;

/**
 * Validate a key port value into a non-empty list of non-empty strings.
 */
function normalizeKeys(keys: unknown): readonly string[] {
  const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? [...(keys as unknown[])] : null;
  if (list === null || list.length === 0) {
    throw new AesGcmKeyError('No encryption key is configured for this DAO');
  }
  if (list.some((key) => typeof key !== 'string' || key === '')) {
    throw new AesGcmKeyError('An encryption key is not a non-empty string');
  }
  return list as string[];
}

interface ColumnCipherOptions {
  /**
   * The key port: the keys themselves (preference order, `keys[0]` seals), or a {@link EncryptionKeyProvider}
   * resolved lazily, once.
   */
  keys: EncryptionKeys | EncryptionKeyProvider;
  /**
   * Domain separation. Absent: the plain envelope `{ ciphertext, iv }` of `EncryptedDAO` (AES-256-GCM under the key
   * as given). Present and non-empty: the salted envelope `{ ciphertext, iv, salt }` (a per-envelope HKDF-SHA-256
   * key, `info` as the HKDF info), the Mail-Bee / Mail-Otter format. An empty string throws, at construction.
   */
  info?: string;
}

/**
 * Seal and open one column value, with the key handling and the fail-closed policy of `EncryptedDAO`, for a DAO that
 * does not extend it (a repo-owned `BaseDAO` subclass, a plain class). Same envelope, same rules:
 *
 * - `seal` always encrypts under the first key.
 * - `open` tries each key in order and fails closed with the `AesGcmKeyError` of the last attempt: never plaintext,
 *   never `null`.
 * - A provider is resolved lazily, once; a failure is not cached and throws a static `AesGcmKeyError`.
 */
interface ColumnCipher<E extends EncryptedEnvelope = EncryptedEnvelope> {
  seal(plaintext: string): Promise<E>;
  open(envelope: E): Promise<string>;
  /**
  {@link seal} for a JSON-serialisable value.
  */
  sealJson(value: unknown): Promise<E>;
  /**
  {@link open} and `JSON.parse`. The cast is the caller's claim about the row.
  */
  openJson<T>(envelope: E): Promise<T>;
  /**
  The keys in preference order, resolving the provider on the first call. Fails closed.
  */
  resolveKeys(): Promise<readonly string[]>;
  /**
  The keys of the sync form (or a provider that already resolved). Throws before then: use {@link resolveKeys}.
  */
  readonly keys: readonly string[];
}

/**
 * Build a {@link ColumnCipher}.
 *
 * ```ts
 * const cipher = createColumnCipher({ keys: () => env.MASTER_KEY.get() });
 * await db.prepare('UPDATE t SET v = ?, v_iv = ? WHERE id = ?').bind(...)
 * const { ciphertext, iv } = await cipher.seal('secret');
 * ```
 */
function createColumnCipher(options: ColumnCipherOptions & { info: string }): ColumnCipher<SaltedEncryptedEnvelope>;
function createColumnCipher(options: ColumnCipherOptions & { info?: undefined }): ColumnCipher<EncryptedEnvelope>;
function createColumnCipher(options: ColumnCipherOptions): ColumnCipher<EncryptedEnvelope> | ColumnCipher<SaltedEncryptedEnvelope> {
  const { info } = options;
  if (info !== undefined && (typeof info !== 'string' || info === '')) {
    throw new AesGcmKeyError('A salted envelope needs a non-empty HKDF info string');
  }
  const provider = typeof options.keys === 'function' ? options.keys : null;
  let resolved: readonly string[] | null = provider === null ? normalizeKeys(options.keys) : null;
  let pending: Promise<readonly string[]> | null = null;

  const resolveKeys = async (): Promise<readonly string[]> => {
    if (resolved !== null) return resolved;
    pending ??= (async (): Promise<readonly string[]> => {
      try {
        return normalizeKeys(await (provider as EncryptionKeyProvider)());
      } catch (error: unknown) {
        if (error instanceof AesGcmKeyError) throw error;
        // A static message: what a secrets backend threw is not ours to echo.
        throw new AesGcmKeyError('The encryption key provider failed');
      }
    })();
    try {
      resolved = await pending;
      return resolved;
    } finally {
      pending = null;
    }
  };

  const seal = async (plaintext: string): Promise<SaltedEncryptedEnvelope | EncryptedEnvelope> => {
    const [key] = await resolveKeys();
    return info === undefined ? encryptSecret(plaintext, key) : encryptSecretSalted(plaintext, key, { info });
  };

  const open = async (envelope: EncryptedEnvelope): Promise<string> => {
    let lastError: unknown = null;
    for (const key of await resolveKeys()) {
      try {
        return info === undefined
          ? await decryptSecret(envelope, key)
          : await decryptSecretSalted(envelope as SaltedEncryptedEnvelope, key, { info });
      } catch (error: unknown) {
        lastError = error;
      }
    }
    throw lastError;
  };

  return {
    seal,
    open,
    sealJson: (value: unknown) => seal(JSON.stringify(value)),
    openJson: async <T>(envelope: EncryptedEnvelope): Promise<T> => JSON.parse(await open(envelope)) as T,
    resolveKeys,
    get keys(): readonly string[] {
      if (resolved === null) {
        throw new AesGcmKeyError('The encryption keys of this DAO are resolved lazily; await resolveKeys() first');
      }
      return resolved;
    },
  } as ColumnCipher<EncryptedEnvelope> | ColumnCipher<SaltedEncryptedEnvelope>;
}

export { createColumnCipher, normalizeKeys };
export type { ColumnCipher, ColumnCipherOptions, EncryptionKeyProvider, EncryptionKeys };
