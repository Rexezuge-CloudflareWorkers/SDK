import { Hono } from 'hono';
import type { MiddlewareHandler } from 'hono';
import { describe, expect, it } from 'vitest';
import { checkContentLength, checkContentType, checkMethod, checkOrigin } from '../requestGuards.ts';
import { createApiApp } from './createApiApp.ts';
import { bodyLimitGuard, contentTypeGuard, methodGuard, originGuard } from './hardening.ts';
import { createErrorHandler, ERROR_OPTIONS_KEY } from './errorHandler.ts';

interface ProcessLike {
  on(event: string, listener: () => void): unknown;
  off(event: string, listener: () => void): unknown;
}
// The package's tests carry no node types; the process object is all this file needs from node.
const process = (globalThis as unknown as { process: ProcessLike }).process;

type Line = [level: string, message: string, fields: unknown];

function recorder(): { lines: Line[]; logger: Record<'debug' | 'info' | 'warn' | 'error', (m: string, f?: unknown) => void> } {
  const lines: Line[] = [];
  const at =
    (level: string) =>
    (message: string, fields?: unknown): void =>
      void lines.push([level, message, fields]);
  return { lines, logger: { debug: at('debug'), info: at('info'), warn: at('warn'), error: at('error') } };
}

interface Case {
  name: string;
  request: () => Request;
  /**
  The throwing guard the previous release used, rebuilt from the pure checks.
  */
  legacy: (request: Request) => Error | null;
  /**
  The pattern the guard is mounted on, which the log line reports as the route.
  */
  mount: string;
  status: number;
}

const json = (headers: Record<string, string>, body = '{}', method = 'POST', path = '/user/x'): Request =>
  new Request(`http://localhost${path}`, { method, headers, body: method === 'GET' ? undefined : body });

const CASES: Case[] = [
  {
    name: '403 from the origin guard',
    request: () => json({ 'content-type': 'application/json', origin: 'https://evil.example' }),
    legacy: (r) => checkOrigin(r, {}),
    mount: '/user/*',
    status: 403,
  },
  {
    name: '415 from the content-type guard',
    request: () => json({ 'content-type': 'text/plain' }, 'x', 'POST', '/api/x'),
    legacy: (r) => checkContentType(r),
    mount: '/api/*',
    status: 415,
  },
  {
    name: '413 from a declared Content-Length',
    request: () => json({ 'content-type': 'application/json', 'content-length': '99999999' }, '{}', 'POST', '/api/x'),
    legacy: (r) => checkContentLength(r),
    mount: '/*',
    status: 413,
  },
  {
    name: '405 from the method guard (with Allow)',
    request: () => json({}, '', 'PROPFIND', '/api/x'),
    legacy: (r) => checkMethod(r.method),
    mount: '/*',
    status: 405,
  },
];

/**
The previous behaviour: a middleware that throws and an `onError` that answers.
*/
function legacyApp(mount: string, legacy: (request: Request) => Error | null, logger: ReturnType<typeof recorder>['logger']): Hono {
  const app = new Hono();
  app.onError(createErrorHandler());
  app.use('*', async (c, next) => {
    c.set('logger' as never, logger as never);
    c.set('requestId' as never, 'req-1' as never);
    c.set(ERROR_OPTIONS_KEY as never, {} as never);
    await next();
  });
  app.use(mount, async (c, next) => {
    const rejection = legacy(c.req.raw);
    if (rejection) throw rejection;
    await next();
  });
  app.all('*', (c) => c.text('reached'));
  return app;
}

describe('guard rejections answer instead of throwing', () => {
  for (const entry of CASES) {
    it(`${entry.name}: same status, envelope, headers and log as the throwing form`, async () => {
      const before = recorder();
      const after = recorder();
      const expected = await legacyApp(entry.mount, entry.legacy, before.logger).fetch(entry.request());
      const app = createApiApp({ logger: () => after.logger, requestId: () => 'req-1', docs: false });
      const actual = await app.fetch(entry.request());

      expect(expected.status).toBe(entry.status);
      expect(actual.status).toBe(entry.status);
      expect(await actual.json()).toEqual(await expected.json());
      for (const name of ['content-type', 'allow', 'retry-after']) expect(actual.headers.get(name)).toBe(expected.headers.get(name));
      expect(after.lines).toEqual(before.lines);
      expect(after.lines).toHaveLength(1);
      // The outer middleware still decorates the answer.
      expect(actual.headers.get('X-Request-Id')).toBe('req-1');
      expect(actual.headers.get('X-Content-Type-Options')).toBe('nosniff');
    });
  }

  it('keeps the Allow header on a 405', async () => {
    const app = createApiApp({ logger: () => recorder().logger, docs: false });
    const response = await app.fetch(json({}, '', 'PROPFIND', '/api/x'));
    expect(response.headers.get('Allow')).toMatch(/GET/);
  });

  it('answers a streamed body over the ceiling as 413', async () => {
    const app = createApiApp({ logger: () => recorder().logger, docs: false, hardening: { maxBodyBytes: 4 } });
    const stream = new ReadableStream<Uint8Array>({
      start(controller): void {
        controller.enqueue(new TextEncoder().encode('0123456789'));
        controller.close();
      },
    });
    const request = new Request('http://localhost/api/x', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: stream,
      duplex: 'half',
    } as RequestInit);
    const response = await app.fetch(request);
    expect(response.status).toBe(413);
    expect(response.headers.get('X-Request-Id')).not.toBeNull();
  });
});

describe('no guard path produces a rejected promise', () => {
  const guards: Array<[string, MiddlewareHandler, () => Request]> = [
    ['methodGuard', methodGuard(), () => json({}, '', 'PROPFIND', '/x')],
    ['originGuard', originGuard(), () => json({ origin: 'https://evil.example' })],
    ['contentTypeGuard', contentTypeGuard(), () => json({ 'content-type': 'text/plain' }, 'x')],
    ['bodyLimitGuard (declared)', bodyLimitGuard(4), () => json({ 'content-length': '999' })],
    [
      'bodyLimitGuard (streamed)',
      bodyLimitGuard(4),
      () =>
        new Request('http://localhost/x', {
          method: 'POST',
          body: new ReadableStream<Uint8Array>({
            start(controller): void {
              controller.enqueue(new TextEncoder().encode('0123456789'));
              controller.close();
            },
          }),
          duplex: 'half',
        } as RequestInit),
    ],
  ];

  for (const [name, guard, request] of guards) {
    it(`${name} resolves with the rejection response`, async () => {
      const app = new Hono();
      // No onError: a thrown rejection would surface as a 500 from Hono's default handler.
      let outcome: 'resolved' | 'rejected' = 'resolved';
      app.use('*', async (c, next) => {
        try {
          await guard(c, next);
        } catch {
          outcome = 'rejected';
          throw new Error('guard rejected');
        }
      });
      app.all('*', (c) => c.text('reached'));
      const response = await app.fetch(request());
      expect(outcome).toBe('resolved');
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.status).toBeLessThan(500);
    });
  }

  it('raises no unhandledRejection or rejectionHandled event through createApiApp', async () => {
    let events = 0;
    const count = (): void => void events++;
    process.on('unhandledRejection', count);
    process.on('rejectionHandled', count);
    try {
      const app = createApiApp({ logger: () => recorder().logger, docs: false, hardening: { maxBodyBytes: 4 } });
      for (const entry of CASES) await app.fetch(entry.request());
      await new Promise((resolve) => setTimeout(resolve, 20));
    } finally {
      process.off('unhandledRejection', count);
      process.off('rejectionHandled', count);
    }
    expect(events).toBe(0);
  });
});
