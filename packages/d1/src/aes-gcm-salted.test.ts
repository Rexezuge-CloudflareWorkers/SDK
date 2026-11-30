import { describe, expect, it } from 'vitest';
import { base64ToBytes, bytesToBase64 } from '@rexezuge/shared';
import { AesGcmKeyError, decryptSecretSalted, encryptSecretSalted } from './index.ts';

const INFO = 'mail-otter-email-action-v1';
const PLAINTEXT = '{"to":"a@example.com","subject":"héllo"}';

/**
 * Produced by Mail-Otter's `encryptDataWithSalt` (`packages/backend-data/src/crypto/aes-gcm.ts`, identical in
 * Mail-Bee) with a fixed key, salt and IV. Never regenerate it with this kit: it exists to prove the stored rows
 * of those two repos open unchanged.
 */
const FIXTURE = {
  key: 'AAcOFRwjKjE4P0ZNVFtiaXB3foWMk5qhqK+2vcTL0tk=',
  ciphertext: '390Pc96UsAylm+iTAUQ6hQSZsAgbzlSQeEsr9PMuCvPCQUIUY3Uqnv0I7GU5aQeGQP+9rrWs2UiR',
  iv: 'AQIDBAUGBwgJCgsM',
  salt: 'yMfGxcTDwsHAv769vLu6uQ==',
};

/**
 * The consumer code, verbatim in its cryptography: the reference for the other direction (kit ciphertext opens with
 * the repos' own decrypt).
 */
async function legacyDecrypt(encrypted: string, iv: string, salt: string, masterKey: string): Promise<string> {
  const master = await crypto.subtle.importKey('raw', base64ToBytes(masterKey) as BufferSource, 'HKDF', false, ['deriveKey']);
  const key = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: base64ToBytes(salt) as BufferSource, info: new TextEncoder().encode(INFO) },
    master,
    { name: 'AES-GCM', length: 256 },
    false,
    ['decrypt'],
  );
  const opened = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: base64ToBytes(iv) as BufferSource },
    key,
    base64ToBytes(encrypted) as BufferSource,
  );
  return new TextDecoder().decode(opened);
}

describe('salted HKDF envelope', () => {
  const key = bytesToBase64(new Uint8Array(32).fill(7));
  const otherKey = bytesToBase64(new Uint8Array(32).fill(9));

  it('decrypts ciphertext produced by the Mail-Bee / Mail-Otter code', async () => {
    const { key: masterKey, ...envelope } = FIXTURE;
    await expect(decryptSecretSalted(envelope, masterKey, { info: INFO })).resolves.toBe(PLAINTEXT);
  });

  it('produces ciphertext the Mail-Bee / Mail-Otter code decrypts', async () => {
    const envelope = await encryptSecretSalted(PLAINTEXT, key, { info: INFO });
    await expect(legacyDecrypt(envelope.ciphertext, envelope.iv, envelope.salt, key)).resolves.toBe(PLAINTEXT);
  });

  it('has a constant shape: three base64 fields, 16-byte salt, 12-byte IV, fresh each call', async () => {
    const a = await encryptSecretSalted('x', key, { info: INFO });
    const b = await encryptSecretSalted('x', key, { info: INFO });
    expect(Object.keys(a).sort()).toStrictEqual(['ciphertext', 'iv', 'salt']);
    expect(base64ToBytes(a.salt)).toHaveLength(16);
    expect(base64ToBytes(a.iv)).toHaveLength(12);
    expect(a.salt).not.toBe(b.salt);
    expect(a.iv).not.toBe(b.iv);
    expect(a.ciphertext).not.toBe(b.ciphertext);
    expect(a.ciphertext).not.toContain('x');
  });

  it('is domain separated by info', async () => {
    const envelope = await encryptSecretSalted('v', key, { info: 'purpose-a' });
    await expect(decryptSecretSalted(envelope, key, { info: 'purpose-a' })).resolves.toBe('v');
    await expect(decryptSecretSalted(envelope, key, { info: 'purpose-b' })).rejects.toThrow(AesGcmKeyError);
  });

  it('requires a non-empty info string', async () => {
    await expect(encryptSecretSalted('v', key, { info: '' })).rejects.toThrow(AesGcmKeyError);
    await expect(decryptSecretSalted(await encryptSecretSalted('v', key, { info: 'a' }), key, {} as { info: string })).rejects.toThrow(
      AesGcmKeyError,
    );
  });

  it('fails closed on a missing, malformed or wrong-length key, on both directions', async () => {
    const envelope = await encryptSecretSalted('v', key, { info: INFO });
    for (const bad of [
      undefined,
      null,
      '',
      ' '.repeat(3),
      'not base64!!',
      bytesToBase64(new Uint8Array(16)),
      bytesToBase64(new Uint8Array(33)),
    ]) {
      await expect(encryptSecretSalted('v', bad, { info: INFO })).rejects.toThrow(AesGcmKeyError);
      await expect(decryptSecretSalted(envelope, bad, { info: INFO })).rejects.toThrow(AesGcmKeyError);
    }
  });

  it('fails closed on a wrong key, tampered ciphertext, and a malformed salt or IV', async () => {
    const envelope = await encryptSecretSalted('v', key, { info: INFO });
    await expect(decryptSecretSalted(envelope, otherKey, { info: INFO })).rejects.toThrow(AesGcmKeyError);
    const tampered = { ...envelope, ciphertext: `${envelope.ciphertext.slice(0, 2)}AAAA${envelope.ciphertext.slice(6)}` };
    await expect(decryptSecretSalted(tampered, key, { info: INFO })).rejects.toThrow(AesGcmKeyError);
    for (const broken of [
      { ...envelope, salt: bytesToBase64(new Uint8Array(8)) },
      { ...envelope, salt: '***' },
      { ...envelope, iv: bytesToBase64(new Uint8Array(16)) },
      { ...envelope, ciphertext: 7 as unknown as string },
      { ...envelope, salt: undefined as unknown as string },
    ]) {
      await expect(decryptSecretSalted(broken, key, { info: INFO })).rejects.toThrow(AesGcmKeyError);
    }
  });

  it('never puts key, salt, IV, info or ciphertext in an error message', async () => {
    const envelope = await encryptSecretSalted('v', key, { info: 'secret-purpose' });
    const messages: string[] = [];
    const attempts = [
      () => decryptSecretSalted(envelope, otherKey, { info: 'secret-purpose' }),
      () => decryptSecretSalted({ ...envelope, salt: 'AAAA' }, key, { info: 'secret-purpose' }),
      () => encryptSecretSalted('v', bytesToBase64(new Uint8Array(5)), { info: 'secret-purpose' }),
      () => decryptSecretSalted(envelope, 'definitely-not-base64!!', { info: 'secret-purpose' }),
    ];
    for (const attempt of attempts) {
      try {
        await attempt();
      } catch (error) {
        messages.push((error as Error).message);
      }
    }
    expect(messages).toHaveLength(attempts.length);
    for (const message of messages) {
      for (const secret of [key, otherKey, envelope.salt, envelope.iv, envelope.ciphertext, 'secret-purpose', 'definitely-not-base64']) {
        expect(message).not.toContain(secret);
      }
    }
  });
});
