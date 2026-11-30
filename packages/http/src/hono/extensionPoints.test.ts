import { contentJson, OpenAPIRoute } from 'chanfana';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { DEFAULT_ALLOWED_METHODS } from '../requestGuards.ts';
import { resetRateLimitForTests } from '../testing.ts';
import { createApiApp } from './createApiApp.ts';
import type { ApiAppOptions } from './createApiApp.ts';

interface Env {
  DB?: unknown;
}

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };
const JSON_HEADERS = { 'content-type': 'application/json' };

function build(options: ApiAppOptions<Env> = {}): ReturnType<typeof createApiApp<Env>> {
  return createApiApp<Env>({ logger: () => silent, requestId: () => 'req-1', docs: false, ...options });
}

function chunked(text: string): RequestInit {
  const stream = new ReadableStream({
    start(controller): void {
      controller.enqueue(new TextEncoder().encode(text));
      controller.close();
    },
  });
  return { method: 'POST', headers: JSON_HEADERS, body: stream, duplex: 'half' } as RequestInit;
}

beforeEach(() => {
  resetRateLimitForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('routes(app, { hono }) — custom verbs', () => {
  const methods = [...DEFAULT_ALLOWED_METHODS, 'PROPFIND', 'MKCOL'];

  it('mounts a PROPFIND route behind the guards, auth and the error boundary', async () => {
    const app = build({
      hardening: { methods },
      auth: {
        '/dav/*': async (c, next) => {
          if (c.req.header('x-key') !== 'good') return c.json({ Exception: { Type: 'Unauthorized', Message: 'no' } }, 401);
          await next();
        },
      },
      routes: (chanfana, { hono }) => {
        chanfana.get('/health', (c) => c.json({ ok: true }));
        hono.on(['PROPFIND', 'MKCOL'], '/dav/*', (c) => new Response(`<ok/>${c.req.method}`, { status: 207 }));
        hono.on('PROPFIND', '/boom', () => {
          throw new Error('secret detail');
        });
      },
    });
    expect((await app.request('/health')).status).toBe(200);
    expect((await app.request('/dav/a', { method: 'PROPFIND' })).status).toBe(401);
    const ok = await app.request('/dav/a', { method: 'PROPFIND', headers: { 'x-key': 'good' } });
    expect(ok.status).toBe(207);
    expect(await ok.text()).toBe('<ok/>PROPFIND');
    expect(ok.headers.get('X-Request-Id')).toBe('req-1');
    expect(ok.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect((await app.request('/dav/b', { method: 'MKCOL', headers: { 'x-key': 'good' } })).status).toBe(207);
    const failed = await app.request('/boom', { method: 'PROPFIND' });
    expect(failed.status).toBe(500);
    expect(await failed.text()).not.toContain('secret detail');
  });

  it('still refuses a custom verb the method guard was not told about', async () => {
    const app = build({ routes: (_chanfana, { hono }) => hono.on('PROPFIND', '/dav/*', () => new Response('x')) });
    expect((await app.request('/dav/a', { method: 'PROPFIND' })).status).toBe(405);
  });

  it('applies the body ceiling to a raw route', async () => {
    const app = build({
      hardening: { methods, maxBodyBytes: 4 },
      routes: (_chanfana, { hono }) => hono.on('PROPFIND', '/dav/*', () => new Response('x')),
    });
    const response = await app.request('/dav/a', { method: 'PROPFIND', body: '0123456789' });
    expect(response.status).toBe(413);
  });
});

describe('hardening.maxBodyBytes — per path', () => {
  const policy = {
    default: 8,
    paths: [
      { match: '/upload/*', maxBytes: 64 },
      { match: /^\/tiny$/, maxBytes: 2 },
      { match: (path: string) => path === '/fn', maxBytes: 32 },
    ],
  };
  const app = build({
    hardening: { maxBodyBytes: policy, contentType: { paths: [] } },
    routes: (a) => {
      for (const path of ['/upload/x', '/tiny', '/fn', '/other'])
        a.post(path, async (c) => c.json({ length: (await c.req.text()).length }));
    },
  });
  const send = (path: string, body: string): Promise<Response> => Promise.resolve(app.request(path, { method: 'POST', body }));

  it('applies the first matching rule and the default elsewhere', async () => {
    expect((await send('/upload/x', 'x'.repeat(40))).status).toBe(200);
    expect((await send('/upload/x', 'x'.repeat(65))).status).toBe(413);
    expect((await send('/tiny', 'xxx')).status).toBe(413);
    expect((await send('/fn', 'x'.repeat(30))).status).toBe(200);
    expect((await send('/other', 'x'.repeat(9))).status).toBe(413);
    expect((await send('/other', 'x'.repeat(8))).status).toBe(200);
  });

  it('caps a streamed body per path too', async () => {
    const request = (path: string, text: string): Promise<Response> => Promise.resolve(app.request(path, chunked(text)));
    expect((await request('/upload/x', 'x'.repeat(40))).status).toBe(200);
    expect((await request('/other', 'x'.repeat(40))).status).toBe(413);
  });

  it('validates every ceiling at construction', () => {
    expect(() => build({ hardening: { maxBodyBytes: { default: 8, paths: [{ match: '/a', maxBytes: 0 }] } } })).toThrow(/maxBodyBytes/);
    expect(() => build({ hardening: { maxBodyBytes: { default: -1, paths: [] } } })).toThrow(/maxBodyBytes/);
  });

  it('caps a JSON body that chanfana parses, declared or streamed', async () => {
    class Create extends OpenAPIRoute {
      public override schema = { request: { body: contentJson(z.object({ name: z.string() })) }, responses: {} };
      public override async handle(): Promise<Response> {
        const data = await this.getValidatedData<typeof this.schema>();
        return Response.json({ name: data.body.name });
      }
    }
    const json = build({ hardening: { maxBodyBytes: 24 }, routes: (a) => a.post('/things', Create) });
    const body = JSON.stringify({ name: 'x'.repeat(40) });
    const declared = await json.request('/things', { method: 'POST', headers: JSON_HEADERS, body });
    expect(declared.status).toBe(413);
    const streamed = await json.request('/things', chunked(body));
    expect(streamed.status).toBe(413);
    const small = await json.request('/things', { method: 'POST', headers: JSON_HEADERS, body: '{"name":"ok"}' });
    expect(small.status).toBe(200);
  });
});

describe('hardening guard excludes', () => {
  it('lets contentType.exclude skip the guard on matching paths only, and logs the patterns once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const app = build({
      hardening: { contentType: { exclude: ['/user/files/*', /^\/user\/raw$/, (path) => path === '/user/fn'] } },
      routes: (a) => {
        for (const path of ['/user/files/a', '/user/raw', '/user/fn', '/user/json']) a.post(path, (c) => c.json({ ok: true }));
      },
    });
    const post = (path: string): Promise<Response> =>
      Promise.resolve(
        app.request(path, { method: 'POST', headers: { 'content-type': 'application/xml', origin: 'http://localhost' }, body: '<a/>' }),
      );
    expect((await post('/user/files/a')).status).toBe(200);
    expect((await post('/user/raw')).status).toBe(200);
    expect((await post('/user/fn')).status).toBe(200);
    expect((await post('/user/json')).status).toBe(415);
    const messages = warn.mock.calls.map((call) => call.join(' '));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('hardening.contentType.exclude');
    expect(messages[0]).toContain('/user/files/*');
    expect(messages[0]).toContain(String.raw`/^\/user\/raw$/`);
    expect(messages[0]).toContain('[predicate]');
  });

  it('lets origin.exclude skip the origin guard on matching paths only, and logs the patterns once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const app = build({
      hardening: { contentType: { paths: [] }, origin: { exclude: ['/user/files/'] } },
      routes: (a) => {
        a.post('/user/files/a', (c) => c.json({ ok: true }));
        a.post('/user/other', (c) => c.json({ ok: true }));
      },
    });
    const post = (path: string): Promise<Response> =>
      Promise.resolve(app.request(path, { method: 'POST', headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' } }));
    expect((await post('/user/files/a')).status).toBe(200);
    expect((await post('/user/other')).status).toBe(403);
    const messages = warn.mock.calls.map((call) => call.join(' '));
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('hardening.origin.exclude');
  });

  it('logs nothing when no exclude is configured', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    build();
    build({ hardening: { contentType: { exclude: [] } } });
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('rateLimits[].exclude', () => {
  it('does not charge excluded paths, and charges the rest', async () => {
    const app = build({
      rateLimits: [
        { path: '/*', keyPrefix: 'dav', windowMs: 60_000, max: 1, key: 'ip', exclude: ['/user/*', (path) => path === '/health'] },
      ],
      routes: (a) => {
        for (const path of ['/user/x', '/health', '/v/a']) a.get(path, (c) => c.json({ ok: true }));
      },
    });
    for (const path of ['/user/x', '/user/x', '/health', '/health']) expect((await app.request(path)).status).toBe(200);
    expect((await app.request('/v/a')).status).toBe(200);
    expect((await app.request('/v/a')).status).toBe(429);
  });

  it('skips the native binding for an excluded path', async () => {
    const limit = vi.fn(async () => ({ success: false }));
    const app = build({
      rateLimits: [{ path: '/*', keyPrefix: 'n', windowMs: 1000, max: 1, key: 'ip', binding: () => ({ limit }), exclude: ['/free'] }],
      routes: (a) => {
        a.get('/free', (c) => c.json({}));
        a.get('/paid', (c) => c.json({}));
      },
    });
    expect((await app.request('/free')).status).toBe(200);
    expect(limit).not.toHaveBeenCalled();
    expect((await app.request('/paid')).status).toBe(429);
  });
});

describe('hardening.maxBodyBytes — resolved from env', () => {
  interface LimitEnv {
    MAX?: unknown;
  }
  const errors: unknown[][] = [];
  const logger = { ...silent, error: (...args: unknown[]): void => void errors.push(args) };
  const build = (resolve: (env: LimitEnv) => unknown): ReturnType<typeof createApiApp<LimitEnv>> =>
    createApiApp<LimitEnv>({
      logger: () => logger,
      docs: false,
      hardening: { maxBodyBytes: resolve as never, contentType: { paths: [] } },
      routes: (a) => a.post('/x', async (c) => c.json({ length: (await c.req.text()).length })),
    });
  const send = (app: ReturnType<typeof build>, env: LimitEnv, body: string, streamed = false): Promise<Response> =>
    Promise.resolve(app.request('/x', streamed ? chunked(body) : { method: 'POST', body }, env));

  it('resolves a number per request from the bindings', async () => {
    const app = build((env) => env.MAX);
    expect((await send(app, { MAX: 4 }, 'abcd')).status).toBe(200);
    expect((await send(app, { MAX: 4 }, 'abcde')).status).toBe(413);
    expect((await send(app, { MAX: 100 }, 'abcde')).status).toBe(200);
    expect((await send(app, { MAX: 4 }, 'abcde', true)).status).toBe(413);
  });

  it('resolves a per-path policy', async () => {
    const app = build((env) => ({ default: Number(env.MAX), paths: [{ match: '/x', maxBytes: 3 }] }));
    expect((await send(app, { MAX: 100 }, 'abcd')).status).toBe(413);
    expect((await send(app, { MAX: 100 }, 'abc')).status).toBe(200);
  });

  it.each([0, -1, 1.5, NaN, Number.MAX_SAFE_INTEGER + 1, '10', null, undefined, {}, { default: 1 }, { default: 0, paths: [] }])(
    'fails closed with the 500 envelope on an invalid resolved value (%s)',
    async (value) => {
      errors.length = 0;
      const response = await send(
        build(() => value),
        {},
        'ok',
      );
      expect(response.status).toBe(500);
      const body = (await response.json()) as { Exception: { Type: string; Message: string } };
      expect(body.Exception.Type).toBe('InternalServerError');
      expect(JSON.stringify(body)).not.toMatch(/maxBodyBytes/);
      expect(errors.some((entry) => String(entry[0]).includes('maxBodyBytes'))).toBe(true);
    },
  );

  it('fails closed when the resolver throws, without echoing its message', async () => {
    const response = await send(
      build(() => {
        throw new Error('secret detail');
      }),
      {},
      'ok',
    );
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain('secret detail');
  });
});
