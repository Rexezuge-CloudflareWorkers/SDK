import { UNMETERED_SUBREQUESTS } from '@rexezuge/shared';
import type { SubrequestMeter } from '@rexezuge/shared';
import type { EncryptedEnvelope } from './aes-gcm.ts';
import { BaseDAO } from './BaseDAO.ts';
import { createColumnCipher } from './ColumnCipher.ts';
import type { ColumnCipher, EncryptionKeyProvider, EncryptionKeys } from './ColumnCipher.ts';
import type { BilledRowsForTable } from './BaseDAO.ts';
import type { D1Queryable } from './D1Types.ts';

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
 * The cipher is {@link createColumnCipher}, which a DAO that does not extend this class can use directly. The key port may also be a function ({@link EncryptionKeyProvider}) for a key that is only available through an async
 * binding (a Secrets Store): it is resolved lazily on first use, once per instance.
 *
 * ## Extending
 *
 * Subclass it like `BaseDAO`; the SQL is yours, the cipher and key policy are
 * the kit's. Override {@link open} only to add telemetry — the fail-closed
 * contract is the point.
 */
abstract class EncryptedDAO extends BaseDAO {
  private readonly cipher: ColumnCipher;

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
    this.cipher = createColumnCipher({ keys });
  }

  /**
   * The keys, in preference order. Never empty. With a provider they are only available after the first
   * {@link seal} / {@link open} resolved it; reading them earlier throws, because a getter cannot await: use
   * {@link resolveKeys} in code that may run first.
   */
  protected get encryptionKeys(): readonly string[] {
    return this.cipher.keys;
  }

  /**
  The key new ciphertext is written under (`keys[0]`). Same availability as {@link encryptionKeys}.
  */
  protected get masterKey(): string {
    return this.encryptionKeys[0];
  }

  /**
   * The keys, resolving the provider on the first call (once per instance, concurrent callers share one call).
   * The sync form answers at once. Fails closed; a failure is not cached.
   */
  protected resolveKeys(): Promise<readonly string[]> {
    return this.cipher.resolveKeys();
  }

  /**
  Encrypt one value under {@link masterKey}.
  */
  protected seal(plaintext: string): Promise<EncryptedEnvelope> {
    return this.cipher.seal(plaintext);
  }

  /**
  Decrypt one envelope, trying each key in order. Fails closed.
  */
  protected open(envelope: EncryptedEnvelope): Promise<string> {
    return this.cipher.open(envelope);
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
