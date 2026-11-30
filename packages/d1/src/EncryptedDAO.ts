import { UNMETERED_SUBREQUESTS } from '@rexezuge/shared';
import type { SubrequestMeter } from '@rexezuge/shared';
import { AesGcmKeyError, decryptSecret, encryptSecret } from './aes-gcm.ts';
import type { EncryptedEnvelope } from './aes-gcm.ts';
import { BaseDAO } from './BaseDAO.ts';
import type { BilledRowsForTable } from './BaseDAO.ts';
import type { D1Queryable } from './D1Types.ts';

/**
 * The key port an {@link EncryptedDAO} is constructed with.
 *
 * Either one base64 key (the Mail-*, CalDAV-Bridge, ChordDHT-Tracker shape),
 * or the keys to try in preference order (Edge-Git's): `keys[0]` is the only
 * key new ciphertext is written under, and the rest are decrypt-only fallbacks
 * for rows written before a rotation.
 *
 * The composition root resolves it once (from a secret binding, a KMS, a test
 * fixture); the DAO never reads `env`, so it cannot use a key it was not wired
 * with and is testable without a real secret.
 */
type EncryptionKeys = string | readonly string[];

/**
 * A key port that is resolved lazily: a function returning the same shapes as {@link EncryptionKeys}, synchronously
 * or as a promise (a Secrets Store binding's `get()`, a KMS call). It is called **at most once per DAO instance**
 * (on the first {@link EncryptedDAO.seal} / {@link EncryptedDAO.open}) and a successful result is cached; a
 * rejection, an empty list or a non-string key fails that call closed with an `AesGcmKeyError` and is **not**
 * cached, so the next call asks again. The DAO never reads `env` itself: the function closes over the binding.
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
  if (!list.every((key) => typeof key === 'string' && key !== '')) {
    throw new AesGcmKeyError('An encryption key is not a non-empty string');
  }
  return list as string[];
}

/**
 * A DAO whose rows carry AES-GCM envelopes.
 *
 * Converged from the `EncryptedDAO` copies in Mail-Bee, Mail-Meow, Mail-Otter,
 * CalDAV-Bridge and ChordDHT-Tracker (`masterKey: string`), AWS-AccessBridge and
 * Edge-Git (`encryptionKeys` with a meter). Both constructor shapes are accepted,
 * `masterKey` stays readable for subclasses that call `encryptSecret`
 * themselves, and the envelope work moves into {@link seal} / {@link open} so a
 * subclass stops repeating the key handling:
 *
 * - {@link seal} always encrypts under the first key.
 * - {@link open} tries each key in order and fails closed with the
 *   `AesGcmKeyError` of the last attempt — never plaintext, never `null`.
 *
 * The key port may also be a function ({@link EncryptionKeyProvider}) for a key that is only available through an async
 * binding (a Secrets Store): it is resolved lazily on first use, once per instance.
 *
 * ## Extending
 *
 * Subclass it like `BaseDAO`; the SQL is yours, the cipher and key policy are
 * the kit's. Override {@link open} only to add telemetry — the fail-closed
 * contract is the point.
 */
abstract class EncryptedDAO extends BaseDAO {
  /**
  The keys of the sync form, in preference order; `null` while a {@link EncryptionKeyProvider} has not resolved yet.
  */
  private resolved: readonly string[] | null;
  private pending: Promise<readonly string[]> | null = null;
  private readonly provider: EncryptionKeyProvider | null;

  /**
   * @param database The binding.
   * @param keys The key port: the keys themselves, or a {@link EncryptionKeyProvider} resolved lazily, once.
   * @param meter The invocation's subrequest counter.
   * @param options Forwarded to `BaseDAO`.
   */
  public constructor(
    database: D1Queryable,
    keys: EncryptionKeys | EncryptionKeyProvider,
    meter: SubrequestMeter = UNMETERED_SUBREQUESTS,
    options: { billedRowsForTable?: BilledRowsForTable } = {},
  ) {
    super(database, meter, options);
    if (typeof keys === 'function') {
      this.provider = keys;
      this.resolved = null;
    } else {
      this.provider = null;
      this.resolved = normalizeKeys(keys);
    }
  }

  /**
   * The keys, in preference order. Never empty. With a provider they are only available after the first
   * {@link seal} / {@link open} resolved it; reading them earlier throws, because a getter cannot await: use
   * {@link resolveKeys} in code that may run first.
   */
  protected get encryptionKeys(): readonly string[] {
    if (this.resolved === null) {
      throw new AesGcmKeyError('The encryption keys of this DAO are resolved lazily; await resolveKeys() first');
    }
    return this.resolved;
  }

  /**
  The key new ciphertext is written under (`keys[0]`). Same availability as {@link encryptionKeys}.
  */
  protected get masterKey(): string {
    return this.encryptionKeys[0] as string;
  }

  /**
   * The keys, resolving the provider on the first call (once per instance, concurrent callers share one call).
   * The sync form answers at once. Fails closed; a failure is not cached.
   */
  protected async resolveKeys(): Promise<readonly string[]> {
    if (this.resolved !== null) return this.resolved;
    this.pending ??= (async (): Promise<readonly string[]> => {
      try {
        return normalizeKeys(await (this.provider as EncryptionKeyProvider)());
      } catch (error: unknown) {
        if (error instanceof AesGcmKeyError) throw error;
        // A static message: what a secrets backend threw is not ours to echo.
        throw new AesGcmKeyError('The encryption key provider failed');
      }
    })();
    try {
      this.resolved = await this.pending;
      return this.resolved;
    } finally {
      this.pending = null;
    }
  }

  /**
  Encrypt one value under {@link masterKey}.
  */
  protected async seal(plaintext: string): Promise<EncryptedEnvelope> {
    const [key] = await this.resolveKeys();
    return encryptSecret(plaintext, key as string);
  }

  /**
  Decrypt one envelope, trying each key in order. Fails closed.
  */
  protected async open(envelope: EncryptedEnvelope): Promise<string> {
    let lastError: unknown = null;
    for (const key of await this.resolveKeys()) {
      try {
        return await decryptSecret(envelope, key);
      } catch (error: unknown) {
        lastError = error;
      }
    }
    throw lastError;
  }

  /**
  {@link seal} for a JSON-serialisable value.
  */
  protected sealJson(value: unknown): Promise<EncryptedEnvelope> {
    return this.seal(JSON.stringify(value));
  }

  /**
  {@link open} and `JSON.parse`. The cast is the caller's claim about the row.
  */
  protected async openJson<T>(envelope: EncryptedEnvelope): Promise<T> {
    return JSON.parse(await this.open(envelope)) as T;
  }
}

export { EncryptedDAO };
export type { EncryptionKeyProvider, EncryptionKeys };
