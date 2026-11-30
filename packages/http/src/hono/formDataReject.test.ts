import { describe, expect, it } from 'vitest';
import { createApiApp } from './createApiApp.ts';

interface ProcessLike {
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
  off(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
}
// The package's tests carry no node types; the process object is all this file needs from node.
const process = (globalThis as unknown as { process: ProcessLike }).process;

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };

function build(maxBodyBytes: number, extra: object = {}): ReturnType<typeof createApiApp> {
  return createApiApp({
    logger: () => silent,
    docs: false,
    hardening: {
      maxBodyBytes,
      contentType: { allowed: ['application/json', 'multipart/form-data'] },
      origin: { allowMissingOrigin: true },
      ...extra,
    },
    routes: (app) => {
      app.post('/user/upload', (c) => c.json({ ok: true }));
    },
  });
}

function formData(bytes: number): FormData {
  const form = new FormData();
  form.append('note', 'hello');
  form.append('file', new Blob([new Uint8Array(bytes)], { type: 'image/png' }), 'a.png');
  return form;
}

describe('rejecting a FormData request body', () => {
  it('answers 413 for an oversized FormData upload without an unhandled error', async () => {
    const unhandled: unknown[] = [];
    const listener = (reason: unknown): void => void unhandled.push(reason);
    process.on('unhandledRejection', listener);
    const response = await build(100).request('/user/upload', { method: 'POST', body: formData(5000) });
    await new Promise((resolve) => setTimeout(resolve, 20));
    process.off('unhandledRejection', listener);
    expect(response.status).toBe(413);
    expect(unhandled).toEqual([]);
  });

  it('answers 415 and 403 for a FormData body on a guard that rejects it', async () => {
    const jsonOnly = build(1_000_000, { contentType: { allowed: ['application/json'] } });
    expect((await jsonOnly.request('/user/upload', { method: 'POST', body: formData(10) })).status).toBe(415);
    const strict = build(1_000_000, { origin: {} });
    expect((await strict.request('/user/upload', { method: 'POST', body: formData(10) })).status).toBe(403);
  });

  it('does not throw when the body is already locked or fully consumed', async () => {
    const locked = new Request('http://localhost/user/upload', { method: 'POST', body: formData(10) });
    locked.body?.getReader();
    const strict = build(1_000_000, { contentType: { allowed: ['application/json'] } });
    expect((await strict.fetch(locked)).status).toBe(415);
    const consumed = new Request('http://localhost/user/upload', { method: 'POST', body: formData(10) });
    await consumed.arrayBuffer();
    expect((await strict.fetch(consumed)).status).toBe(415);
  });
});
