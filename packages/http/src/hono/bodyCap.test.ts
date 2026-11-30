import { afterEach, describe, expect, it } from 'vitest';
import { PayloadTooLargeError } from '@rexezuge/errors';
import { createApiApp } from './createApiApp.ts';
import type { ApiAppOptions } from './createApiApp.ts';

interface ProcessLike {
  on(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
  off(event: 'unhandledRejection', listener: (reason: unknown) => void): unknown;
}
const process = (globalThis as unknown as { process: ProcessLike }).process;

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };
const CHUNK = 32 * 1024;

interface Source {
  body: ReadableStream<Uint8Array>;
  state: { pulls: number; cancelled: boolean };
}

/**
A chunked source of `count` chunks of `size` bytes, counting how many were pulled.
*/
function source(count: number, size = CHUNK): Source {
  const state = { pulls: 0, cancelled: false };
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller): void {
        if (state.pulls >= count) return controller.close();
        state.pulls += 1;
        controller.enqueue(new Uint8Array(size).fill(7));
      },
      cancel(): void {
        state.cancelled = true;
      },
    },
    { highWaterMark: 0 },
  );
  return { body, state };
}

function post(path: string, body: ReadableStream<Uint8Array>): Request {
  return new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body,
    duplex: 'half',
  } as RequestInit);
}

function build(
  maxBytes: number,
  routes: ApiAppOptions<object>['routes'],
  extra: ApiAppOptions<object> = {},
): ReturnType<typeof createApiApp<object>> {
  return createApiApp<object>({
    logger: () => silent,
    docs: false,
    hardening: { maxBodyBytes: maxBytes, contentType: { allowByPath: [{ match: '/up/*', allow: ['application/octet-stream'] }] } },
    routes,
    ...extra,
  });
}

async function drain(stream: ReadableStream<Uint8Array>): Promise<number> {
  const reader = stream.getReader();
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return total;
    total += value.byteLength;
  }
}

describe('the body cap streams', () => {
  const unhandled: unknown[] = [];
  const record = (reason: unknown): void => void unhandled.push(reason);
  afterEach(() => {
    process.off('unhandledRejection', record);
    unhandled.length = 0;
  });

  it('hands the handler a stream and forwards every byte without buffering the upload', async () => {
    const seen = { isStream: false, pullsAtStart: -1, bytes: 0 };
    const src = source(40); // 1.25 MiB, far more than the lookahead
    const app = build(2 * 1024 * 1024, (a) =>
      a.post('/up/file', async (c) => {
        const body = c.req.raw.body;
        seen.isStream = body instanceof ReadableStream;
        seen.pullsAtStart = src.state.pulls;
        seen.bytes = await drain(body as ReadableStream<Uint8Array>);
        return c.json({ ok: true });
      }),
    );
    const res = await app.request(post('/up/file', src.body));
    expect(res.status).toBe(200);
    expect(seen.isStream).toBe(true);
    expect(seen.bytes).toBe(40 * CHUNK);
    // Only the lookahead window had been read when the handler started: the rest was still at the source.
    expect(seen.pullsAtStart).toBeLessThanOrEqual(3);
    expect(src.state.pulls).toBe(40);
  });

  it('answers 413 before the handler runs when a small body already exceeds the cap', async () => {
    let ran = false;
    const src = source(4, 1000);
    const app = build(2500, (a) =>
      a.post('/up/file', (c) => {
        ran = true;
        return c.json({ ok: true });
      }),
    );
    const res = await app.request(post('/up/file', src.body));
    expect(res.status).toBe(413);
    expect(ran).toBe(false);
  });

  it('errors the stream mid-body with a PayloadTooLargeError and answers 413 when the handler lets it escape', async () => {
    process.on('unhandledRejection', record);
    let reason: unknown;
    const src = source(100); // 3.1 MiB against a 512 KiB cap
    const app = build(512 * 1024, (a) =>
      a.post('/up/file', async (c) => {
        try {
          await drain(c.req.raw.body as ReadableStream<Uint8Array>);
        } catch (error) {
          reason = error;
          throw error;
        }
        return c.json({ ok: true });
      }),
    );
    const res = await app.request(post('/up/file', src.body));
    expect(res.status).toBe(413);
    expect(reason).toBeInstanceOf(PayloadTooLargeError);
    await new Promise((resolve) => setTimeout(resolve, 20));
    // The source was cancelled long before it was exhausted.
    expect(src.state.cancelled).toBe(true);
    expect(src.state.pulls).toBeLessThan(40);
    expect(unhandled).toEqual([]);
  });

  it('reports 413, not the handler status, when the handler swallowed the stream error', async () => {
    const app = build(512 * 1024, (a) =>
      a.post('/up/file', async (c) => {
        try {
          await drain(c.req.raw.body as ReadableStream<Uint8Array>);
        } catch {
          return c.json({ failed: 'upstream' }, 500);
        }
        return c.json({ ok: true });
      }),
    );
    const res = await app.request(post('/up/file', source(100).body));
    expect(res.status).toBe(413);
    expect(((await res.json()) as { Exception: { Type: string } }).Exception.Type).toBe('PayloadTooLarge');
    expect(res.headers.get('content-length')).not.toBe('12');
  });

  it('surfaces 413 for a downstream fetch that fails because the stream errored', async () => {
    const upstream = async (request: Request): Promise<Response> => {
      await drain(request.body as ReadableStream<Uint8Array>);
      return new Response('stored');
    };
    const app = build(512 * 1024, (a) =>
      a.post('/up/file', async (c) => {
        try {
          const forwarded = new Request('http://origin.internal/store', {
            method: 'POST',
            body: c.req.raw.body,
            duplex: 'half',
          } as RequestInit);
          return new Response(await (await upstream(forwarded)).text());
        } catch (error) {
          return c.json({ upstream: error instanceof Error ? error.name : 'unknown' }, 502);
        }
      }),
    );
    expect((await app.request(post('/up/file', source(100).body))).status).toBe(413);
    expect((await app.request(post('/up/file', source(4).body))).status).toBe(200);
  });

  it('refuses a declared Content-Length over the cap at once, without reading', async () => {
    const src = source(4);
    const app = build(1000, (a) => a.post('/up/file', (c) => c.json({ ok: true })));
    const request = new Request('http://localhost/up/file', {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream', 'content-length': '999999' },
      body: src.body,
      duplex: 'half',
    } as RequestInit);
    expect((await app.fetch(request)).status).toBe(413);
    expect(src.state.pulls).toBe(0);
  });

  it('propagates a handler cancel of the counted body to the source', async () => {
    const src = source(40);
    const app = build(2 * 1024 * 1024, (a) =>
      a.post('/up/file', async (c) => {
        await c.req.raw.body?.cancel();
        return c.json({ ok: true });
      }),
    );
    expect((await app.request(post('/up/file', src.body))).status).toBe(200);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(src.state.cancelled).toBe(true);
  });
});
