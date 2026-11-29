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
 * ## Extending
 *
 * Subclass it like `BaseDAO`; the SQL is yours, the cipher and key policy are
 * the kit's. Override {@link open} only to add telemetry — the fail-closed
 * contract is the point.
 */
abstract class EncryptedDAO extends BaseDAO {
  /**
  The keys, in preference order. Never empty: the constructor refuses that.
  */
  protected readonly encryptionKeys: readonly string[];

  /**
   * @param database The binding.
   * @param keys The key port — see {@link EncryptionKeys}.
   * @param meter The invocation's subrequest counter.
   * @param options Forwarded to `BaseDAO`.
   */
  public constructor(
    database: D1Queryable,
    keys: EncryptionKeys,
    meter: SubrequestMeter = UNMETERED_SUBREQUESTS,
    options: { billedRowsForTable?: BilledRowsForTable } = {},
  ) {
    super(database, meter, options);
    const list = typeof keys === 'string' ? [keys] : [...keys];
    if (list.length === 0) {
      throw new AesGcmKeyError('No encryption key is configured for this DAO');
    }
    this.encryptionKeys = list;
  }

  /**
  The key new ciphertext is written under (`keys[0]`).
  */
  protected get masterKey(): string {
    return this.encryptionKeys[0];
  }

  /**
  Encrypt one value under {@link masterKey}.
  */
  protected seal(plaintext: string): Promise<EncryptedEnvelope> {
    return encryptSecret(plaintext, this.masterKey);
  }

  /**
  Decrypt one envelope, trying each key in order. Fails closed.
  */
  protected async open(envelope: EncryptedEnvelope): Promise<string> {
    let lastError: unknown = null;
    for (const key of this.encryptionKeys) {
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
export type { EncryptionKeys };
