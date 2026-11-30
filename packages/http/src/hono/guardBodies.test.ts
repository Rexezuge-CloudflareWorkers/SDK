import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApiApp } from './createApiApp.ts';
import type { ApiAppOptions } from './createApiApp.ts';

interface Env {
  TAG?: string;
}

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };

function build(options: ApiAppOptions<Env> = {}): ReturnType<typeof createApiApp<Env>> {
  return createApiApp<Env>({
    logger: () => silent,
    docs: false,
    routes: (app) => {
      app.post('/api/webhooks/outlook/notify', (c) => c.json({ ok: true }));
      app.post('/api/other', (c) => c.json({ ok: true }));
    },
    ...options,
  });
}

/**
A body stream that records whether anyone cancelled it, and what it delivers.
*/
function streamBody(
  chunks: string[],
  hang = false,
  failCancel = false,
): { body: ReadableStream<Uint8Array>; state: { cancelled: boolean } } {
  const state = { cancelled: false };
  const encoder = new TextEncoder();
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller): void | Promise<void> {
      const chunk = chunks[index++];
      // A hanging source never finishes by itself: only a cancel ends it, as with a slow or malicious client.
      if (chunk === undefined) return hang ? new Promise<void>(() => {}) : controller.close();
      controller.enqueue(encoder.encode(chunk));
    },
    cancel(): void {
      state.cancelled = true;
      if (failCancel) throw new Error('cancel failed');
    },
  });
  return { body, state };
}

function post(path: string, headers: Record<string, string>, body?: BodyInit | null): Request {
  return new Request(`http://localhost${path}`, { method: 'POST', headers, body, duplex: 'half' } as RequestInit);
}

interface ProcessLike {
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
  off(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
}
// The package's tests carry no node types; the process object is all this file needs from node.
const process = (globalThis as unknown as { process: ProcessLike }).process;

const ALLOW = { contentType: { allowEmptyBody: ['/api/webhooks/outlook/*'] } };

describe('hardening.contentType.allowEmptyBody', () => {
  it('is off by default: an empty text/plain POST is a 415', async () => {
    // No Content-Length: the body is *unknown* to the header check, which is the Graph handshake's shape.
    const res = await build().request(post('/api/webhooks/outlook/notify', { 'content-type': 'text/plain' }));
    expect(res.status).toBe(415);
  });

  it('admits an empty body whatever the content type, with Content-Length 0 or none at all', async () => {
    const app = build({ hardening: ALLOW });
    expect((await app.request(post('/api/webhooks/outlook/notify', { 'content-type': 'text/plain', 'content-length': '0' }))).status).toBe(
      200,
    );
    expect((await app.request(post('/api/webhooks/outlook/notify', { 'content-type': 'text/plain' }))).status).toBe(200);
    const streamed = streamBody([]);
    expect((await app.request(post('/api/webhooks/outlook/notify', { 'content-type': 'text/plain' }, streamed.body))).status).toBe(200);
  });

  it('still checks a non-empty body, and does not trust Content-Length: 0 over the stream', async () => {
    const app = build({ hardening: ALLOW });
    expect(
      (await app.request(post('/api/webhooks/outlook/notify', { 'content-type': 'text/plain', 'content-length': '5' }, 'hello'))).status,
    ).toBe(415);
    const lying = streamBody(['', 'payload'], true);
    expect(
      (await app.request(post('/api/webhooks/outlook/notify', { 'content-type': 'text/plain', 'content-length': '0' }, lying.body))).status,
    ).toBe(415);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(lying.state.cancelled).toBe(true);
    const chunked = streamBody(['{"a":', '1}']);
    expect((await app.request(post('/api/webhooks/outlook/notify', { 'content-type': 'application/json' }, chunked.body))).status).toBe(
      200,
    );
  });

  it('replays a peeked non-empty body intact to the route', async () => {
    const app = build({
      hardening: ALLOW,
      routes: (a) => a.post('/api/webhooks/outlook/echo', async (c) => c.json(await c.req.json())),
    });
    const { body } = streamBody(['{"a":', '1}']);
    const res = await app.request(post('/api/webhooks/outlook/echo', { 'content-type': 'application/json' }, body));
    expect(await res.json()).toEqual({ a: 1 });
  });

  it('applies to the matched paths only', async () => {
    const app = build({ hardening: ALLOW });
    expect((await app.request(post('/api/other', { 'content-type': 'text/plain' }))).status).toBe(415);
  });

  it('announces the patterns at startup, like exclude', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    build({ hardening: ALLOW });
    expect(warn.mock.calls.flat().join(' ')).toContain(
      'allowEmptyBody: the content-type guard admits an empty body on /api/webhooks/outlook/*',
    );
    warn.mockRestore();
  });
});

describe('guard rejections release the request body (no dangling stream promise)', () => {
  const unhandled: unknown[] = [];
  const record = (reason: unknown): void => void unhandled.push(reason);
  afterEach(() => {
    process.off('unhandledRejection', record);
    unhandled.length = 0;
  });

  it.each([
    ['415 content type', { 'content-type': 'text/plain', 'content-length': '10' }, 415],
    ['403 origin', { 'content-type': 'application/json', 'content-length': '10', origin: 'https://evil.example' }, 403],
  ])('cancels the unread body on a %s rejection', async (_name, headers, status) => {
    process.on('unhandledRejection', record);
    const { body, state } = streamBody(['x'.repeat(10)]);
    const app = build({ hardening: { origin: { paths: ['/api/*'] } } });
    const res = await app.request(post('/api/other', headers, body));
    expect(res.status).toBe(status);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(state.cancelled).toBe(true);
    expect(unhandled).toEqual([]);
  });

  it('cancels a chunked body that outgrows the ceiling, with a 413 and nothing unhandled', async () => {
    process.on('unhandledRejection', record);
    const { body, state } = streamBody(['aaaa', 'bbbb', 'cccc']);
    const res = await build({ hardening: { maxBodyBytes: 6 } }).request(post('/api/other', { 'content-type': 'application/json' }, body));
    expect(res.status).toBe(413);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(state.cancelled).toBe(true);
    expect(unhandled).toEqual([]);
  });

  it('413s on a declared length over the ceiling and cancels the body', async () => {
    const { body, state } = streamBody(['aaaa']);
    const res = await build({ hardening: { maxBodyBytes: 3 } }).request(
      post('/api/other', { 'content-type': 'application/json', 'content-length': '100' }, body),
    );
    expect(res.status).toBe(413);
    expect(state.cancelled).toBe(true);
  });

  it('a body within the ceiling still reaches the route', async () => {
    const { body } = streamBody(['{"a":', '1}']);
    const res = await build({
      hardening: { maxBodyBytes: 100 },
      routes: (a) => a.post('/api/echo', async (c) => c.json(await c.req.json())),
    }).request(post('/api/echo', { 'content-type': 'application/json' }, body));
    expect(await res.json()).toEqual({ a: 1 });
  });
});

describe('a body that refuses to be cancelled', () => {
  const unhandled: unknown[] = [];
  const record = (reason: unknown): void => void unhandled.push(reason);

  it('never leaks the failed cancel as an unhandled rejection, whichever guard rejected', async () => {
    process.on('unhandledRejection', record);
    const app = build({ hardening: { ...ALLOW, maxBodyBytes: 6 } });
    const wrongType = streamBody(['x'], true, true);
    expect((await app.request(post('/api/other', { 'content-type': 'text/plain', 'content-length': '1' }, wrongType.body))).status).toBe(
      415,
    );
    const lying = streamBody(['', 'payload'], true, true);
    expect(
      (await app.request(post('/api/webhooks/outlook/notify', { 'content-type': 'text/plain', 'content-length': '0' }, lying.body))).status,
    ).toBe(415);
    const oversized = streamBody(['aaaa', 'bbbb'], true, true);
    expect((await app.request(post('/api/other', { 'content-type': 'application/json' }, oversized.body))).status).toBe(413);
    await new Promise((resolve) => setTimeout(resolve, 10));
    process.off('unhandledRejection', record);
    expect(unhandled).toEqual([]);
  });

  it('propagates a downstream cancel of a replayed (peeked) body to the source', async () => {
    const source = streamBody(['{"a":', '1}'], true);
    const app = build({
      hardening: ALLOW,
      routes: (a) =>
        a.post('/api/webhooks/outlook/drop', async (c) => {
          await c.req.raw.body?.cancel();
          return c.json({ ok: true });
        }),
    });
    const res = await app.request(
      post('/api/webhooks/outlook/drop', { 'content-type': 'application/json', 'content-length': '0' }, source.body),
    );
    expect(res.status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(source.state.cancelled).toBe(true);
  });
});
