import { describe, expect, it, vi } from 'vitest';
import { bytesToBase64 } from '@rexezuge/shared';
import { AesGcmKeyError, decryptSecretSalted, encryptSecret } from './aes-gcm.ts';
import type { EncryptedEnvelope } from './aes-gcm.ts';
import { createColumnCipher } from './ColumnCipher.ts';
import type { D1Queryable } from './D1Types.ts';
import { EncryptedDAO } from './EncryptedDAO.ts';

const KEY_A = bytesToBase64(new Uint8Array(32).fill(1));
const KEY_B = bytesToBase64(new Uint8Array(32).fill(2));

/**
 * A row written by `EncryptedDAO` before `createColumnCipher` existed (key A, plaintext 'fixture-plaintext'). Frozen:
 * it proves the stored format did not move.
 */
const STORED: EncryptedEnvelope = { ciphertext: 'dWLekALBfzJYi6orASXeC+tLn1QOLS6qe6fIlR7PB14N', iv: 'dOX6U/btHk9OuiVT' };

class Dao extends EncryptedDAO {
  public opened(envelope: EncryptedEnvelope): Promise<string> {
    return this.open(envelope);
  }
  public keysNow(): Promise<readonly string[]> {
    return this.resolveKeys();
  }
  public sealed(value: string): Promise<EncryptedEnvelope> {
    return this.seal(value);
  }
}

describe('createColumnCipher', () => {
  it('opens a row stored before the helper existed, and EncryptedDAO opens it too', async () => {
    expect(await createColumnCipher({ keys: KEY_A }).open(STORED)).toBe('fixture-plaintext');
    expect(await new Dao({} as D1Queryable, KEY_A).opened(STORED)).toBe('fixture-plaintext');
  });

  it('EncryptedDAO.resolveKeys answers through the cipher', async () => {
    expect(await new Dao({} as D1Queryable, () => [KEY_A, KEY_B]).keysNow()).toEqual([KEY_A, KEY_B]);
  });

  it('writes the same format EncryptedDAO reads, and the reverse', async () => {
    const cipher = createColumnCipher({ keys: KEY_A });
    const dao = new Dao({} as D1Queryable, KEY_A);
    const fromCipher = await cipher.seal('hello');
    expect(Object.keys(fromCipher).sort()).toEqual(['ciphertext', 'iv']);
    expect(await dao.opened(fromCipher)).toBe('hello');
    expect(await cipher.open(await dao.sealed('world'))).toBe('world');
    expect(await cipher.openJson(await cipher.sealJson({ a: [1] }))).toEqual({ a: [1] });
  });

  it('seals under the first key and opens under any, for a rotation', async () => {
    const old = await encryptSecret('legacy', KEY_B);
    const cipher = createColumnCipher({ keys: [KEY_A, KEY_B] });
    expect(await cipher.open(old)).toBe('legacy');
    expect(await createColumnCipher({ keys: KEY_A }).open(await cipher.seal('new'))).toBe('new');
  });

  it('fails closed on a wrong key, without plaintext', async () => {
    await expect(createColumnCipher({ keys: KEY_B }).open(STORED)).rejects.toBeInstanceOf(AesGcmKeyError);
  });

  it('resolves an async provider lazily and once, and does not cache a failure', async () => {
    const provider = vi.fn(async () => KEY_A);
    const cipher = createColumnCipher({ keys: provider });
    expect(provider).not.toHaveBeenCalled();
    expect(() => cipher.keys).toThrow(AesGcmKeyError);
    expect(await cipher.open(STORED)).toBe('fixture-plaintext');
    await cipher.seal('x');
    expect(provider).toHaveBeenCalledTimes(1);
    expect(cipher.keys).toEqual([KEY_A]);

    const flaky = vi.fn().mockRejectedValueOnce(new Error('vault secret=abc')).mockResolvedValue(KEY_A);
    const retrying = createColumnCipher({ keys: flaky });
    const failure = await retrying.seal('x').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AesGcmKeyError);
    expect(String((failure as Error).message)).not.toContain('abc');
    expect(await retrying.open(await retrying.seal('x'))).toBe('x');
  });

  it('refuses an empty key list at construction, and an empty provider result on first use', async () => {
    expect(() => createColumnCipher({ keys: [] })).toThrow(AesGcmKeyError);
    await expect(createColumnCipher({ keys: () => '' }).seal('x')).rejects.toBeInstanceOf(AesGcmKeyError);
  });

  it('with info, uses the salted HKDF envelope and separates domains', async () => {
    const cipher = createColumnCipher({ keys: KEY_A, info: 'mail-bee:email-action' });
    const envelope = await cipher.seal('payload');
    expect(Object.keys(envelope).sort()).toEqual(['ciphertext', 'iv', 'salt']);
    expect(await cipher.open(envelope)).toBe('payload');
    expect(await decryptSecretSalted(envelope, KEY_A, { info: 'mail-bee:email-action' })).toBe('payload');
    await expect(createColumnCipher({ keys: KEY_A, info: 'other' }).open(envelope)).rejects.toBeInstanceOf(AesGcmKeyError);
    expect(() => createColumnCipher({ keys: KEY_A, info: '' })).toThrow(AesGcmKeyError);
  });
});
