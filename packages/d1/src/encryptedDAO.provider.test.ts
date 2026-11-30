import { describe, expect, it, vi } from 'vitest';
import { bytesToBase64 } from '@rexezuge/shared';
import { AesGcmKeyError, encryptSecret } from './aes-gcm.ts';
import type { EncryptedEnvelope } from './aes-gcm.ts';
import type { D1Queryable } from './D1Types.ts';
import { EncryptedDAO } from './EncryptedDAO.ts';

const KEY_A = bytesToBase64(new Uint8Array(32).fill(1));
const KEY_B = bytesToBase64(new Uint8Array(32).fill(2));
const NO_DB = {} as D1Queryable;

class SecretDAO extends EncryptedDAO {
  public sealed(value: unknown): Promise<EncryptedEnvelope> {
    return this.sealJson(value);
  }
  public opened<T>(envelope: EncryptedEnvelope): Promise<T> {
    return this.openJson<T>(envelope);
  }
  public key(): string {
    return this.masterKey;
  }
}

describe('EncryptedDAO with a key provider', () => {
  it('resolves an async provider lazily, once per instance, and round-trips', async () => {
    const provider = vi.fn(async () => KEY_A);
    const dao = new SecretDAO(NO_DB, provider);
    expect(provider).not.toHaveBeenCalled();
    const envelope = await dao.sealed({ token: 't' });
    expect(await dao.opened(envelope)).toEqual({ token: 't' });
    expect(await dao.opened(await dao.sealed('again'))).toBe('again');
    expect(provider).toHaveBeenCalledTimes(1);
    // The plain key reads back once resolved, and the envelope is the sync form's.
    expect(dao.key()).toBe(KEY_A);
    expect(await new SecretDAO(NO_DB, KEY_A).opened(envelope)).toEqual({ token: 't' });
  });

  it('shares one call between concurrent first users', async () => {
    const provider = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return [KEY_A, KEY_B];
    });
    const dao = new SecretDAO(NO_DB, provider);
    await Promise.all([dao.sealed(1), dao.sealed(2), dao.sealed(3)]);
    expect(provider).toHaveBeenCalledTimes(1);
  });

  it('accepts a sync provider and a list, writing under the first and opening with the fallback', async () => {
    const old = await new SecretDAO(NO_DB, KEY_B).sealed('legacy');
    const dao = new SecretDAO(NO_DB, () => [KEY_A, KEY_B]);
    expect(await dao.opened(old)).toBe('legacy');
    await expect(new SecretDAO(NO_DB, KEY_B).opened(await dao.sealed('new'))).rejects.toBeInstanceOf(AesGcmKeyError);
  });

  it('fails closed on an empty, malformed or failing provider, and does not cache the failure', async () => {
    await expect(new SecretDAO(NO_DB, () => []).sealed(1)).rejects.toBeInstanceOf(AesGcmKeyError);
    await expect(new SecretDAO(NO_DB, async () => '').sealed(1)).rejects.toBeInstanceOf(AesGcmKeyError);
    await expect(new SecretDAO(NO_DB, (() => [5]) as never).sealed(1)).rejects.toBeInstanceOf(AesGcmKeyError);
    const failure = await new SecretDAO(NO_DB, async () => {
      throw new Error('secrets store token=hunter2 unreachable');
    })
      .sealed(1)
      .catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(AesGcmKeyError);
    expect((failure as Error).message).not.toContain('hunter2');

    let calls = 0;
    const flaky = new SecretDAO(NO_DB, async () => {
      calls += 1;
      if (calls === 1) throw new Error('down');
      return KEY_A;
    });
    await expect(flaky.sealed(1)).rejects.toBeInstanceOf(AesGcmKeyError);
    await expect(flaky.sealed(1)).resolves.toBeDefined();
    expect(calls).toBe(2);
  });

  it('refuses the plain key getters until the provider has resolved', async () => {
    const dao = new SecretDAO(NO_DB, async () => KEY_A);
    expect(() => dao.key()).toThrow(AesGcmKeyError);
    await dao.sealed(1);
    expect(dao.key()).toBe(KEY_A);
  });

  it('still refuses an empty or malformed sync key list at construction', () => {
    expect(() => new SecretDAO(NO_DB, [])).toThrow(AesGcmKeyError);
    expect(() => new SecretDAO(NO_DB, [''])).toThrow(AesGcmKeyError);
    expect(() => new SecretDAO(NO_DB, 5 as never)).toThrow(AesGcmKeyError);
  });

  it('fails closed on a wrong provider key', async () => {
    const envelope = await encryptSecret('x', KEY_B);
    await expect(new SecretDAO(NO_DB, async () => KEY_A).opened(envelope)).rejects.toBeInstanceOf(AesGcmKeyError);
  });
});
