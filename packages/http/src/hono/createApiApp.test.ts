import { getSwaggerUI } from 'chanfana';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BadRequestError, DatabaseError } from '@rexezuge/errors';
import { resetRateLimitForTests } from '../testing.ts';
import { apiKeyAuth } from './auth.ts';
import { CONTENT_SECURITY_POLICY, inlineScriptHashes } from '../securityHeaders.ts';
import { createApiApp } from './createApiApp.ts';
import { DOCS_CONTENT_SECURITY_POLICY, isDocsPath, SWAGGER_UI_ASSET_SOURCE } from './docs.ts';
import { consoleLogger } from './requestContext.ts';
import type { ApiAppOptions } from './createApiApp.ts';
import type { BookmarkPort, BookmarkSession } from './bookmarks.ts';
import type { FamilyMiddleware } from './types.ts';

interface Env {
  DB?: unknown;
  LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

const ORIGIN = 'https://app.example.com';
const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };

function build(options: ApiAppOptions<Env> = {}): ReturnType<typeof createApiApp<Env>> {
  return createApiApp<Env>({ logger: () => silent, requestId: () => 'req-1', docs: false, ...options });
}

async function envelope(response: Response): Promise<{ Type: string; Message: string }> {
  return ((await response.json()) as { Exception: { Type: string; Message: string } }).Exception;
}

/**
An API-key surface that accepts `x-key: good` as user `u1`.
*/
const keyAuth = apiKeyAuth<Env>({
  verify: async (c) => (c.req.header('x-key') === 'good' ? { userId: 'u1', email: 'One@Example.com' } : null),
});

beforeEach(() => {
  resetRateLimitForTests();
});

describe('createApiApp — the default request logger', () => {
  it('redacts a token-bearing argument before it reaches the console', async () => {
    const calls: unknown[][] = [];
    const spies = (['info', 'warn'] as const).map((level) =>
      vi.spyOn(console, level).mockImplementation((...args) => void calls.push(args)),
    );
    const app = createApiApp<Env>({
      docs: false,
      requestId: () => 'req-9',
      routes: (a) =>
        a.get('/log', (c) => {
          c.get('logger').info('upstream said', { authorization: 'Bearer abc.def', note: 'key sk-abcdefghijklmnop1234', status: 502 });
          c.get('logger').warn(new Error('failed with token=hunter2'));
          return c.json({ ok: true });
        }),
    });
    expect((await app.request('/log')).status).toBe(200);
    const text = JSON.stringify(calls);
    expect(text).not.toMatch(/abc\.def|hunter2|sk-abcdefghijklmnop1234/);
    expect(calls[0]?.[0]).toBe('[req-9]');
    expect(calls[0]?.[2]).toEqual({ authorization: '[REDACTED]', note: 'key [REDACTED]', status: 502 });
    for (const spy of spies) spy.mockRestore();
  });
});

describe('createApiApp — the boundary', () => {
  it('answers an unmatched path with the 404 envelope, security headers and the request id', async () => {
    const response = await build().request('/nope');
    expect(response.status).toBe(404);
    expect((await envelope(response)).Type).toBe('NotFound');
    expect(response.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(response.headers.get('X-Request-Id')).toBe('req-1');
  });

  it('answers the envelope even when a beforeAuth hook throws, without leaking its message', async () => {
    const throwing: FamilyMiddleware<Env> = async () => {
      throw new Error('D1_ERROR: no such table: secrets');
    };
    const response = await build({ hooks: { beforeAuth: [throwing] } }).request('/anything');
    expect(response.status).toBe(500);
    const body = await envelope(response);
    expect(body.Type).toBe('DatabaseError');
    expect(body.Message).not.toContain('secrets');
    expect(response.headers.get('X-Frame-Options')).toBe('DENY');
  });

  it('logs a failure with a static message and plain fields only', async () => {
    const lines: unknown[][] = [];
    const logger = { ...silent, error: (...args: unknown[]): void => void lines.push(args) };
    const app = build({ logger: () => logger, routes: (a) => a.get('/boom', () => Promise.reject(new Error('token=abc'))) });
    await app.request('/boom');
    expect(lines).toEqual([
      [
        'Request failed with a server error',
        { type: 'InternalError', status: 500, requestId: 'req-1', method: 'GET', route: '/boom', errorName: 'Error' },
      ],
    ]);
    expect(JSON.stringify(lines)).not.toContain('token=abc');
  });

  it('adds the class name and the taxonomy code of a ServiceError, still without its message', async () => {
    const lines: unknown[][] = [];
    const logger = { ...silent, error: (...args: unknown[]): void => void lines.push(args) };
    const app = build({
      logger: () => logger,
      routes: (a) => a.get('/db/:id', () => Promise.reject(new DatabaseError('no such table: users'))),
    });
    await app.request('/db/7');
    const fields = lines[0]?.[1] as Record<string, unknown>;
    expect(fields).toMatchObject({ errorName: 'DatabaseError', route: '/db/:id', method: 'GET' });
    expect(typeof fields['errorCode']).toBe('string');
    expect(JSON.stringify(lines)).not.toContain('users');
    expect(JSON.stringify(lines)).not.toContain('/db/7');
  });

  it('hands the raw error of a 5xx (only) to reportUnhandled, and survives a sink that throws', async () => {
    const seen: Array<[unknown, unknown]> = [];
    const app = build({
      errors: { reportUnhandled: (error, context) => void seen.push([error, context]) },
      routes: (a) => {
        a.get('/boom', () => Promise.reject(new Error('token=abc')));
        a.get('/bad', () => Promise.reject(new BadRequestError('nope')));
      },
    });
    await app.request('/bad');
    expect(seen).toEqual([]);
    expect((await app.request('/boom')).status).toBe(500);
    expect(seen).toHaveLength(1);
    expect((seen[0]?.[0] as Error).message).toBe('token=abc');
    expect(seen[0]?.[1]).toEqual({ status: 500, requestId: 'req-1', method: 'GET', route: '/boom' });
    const throwing = build({
      errors: {
        reportUnhandled: () => {
          throw new Error('sink down');
        },
      },
      routes: (a) => a.get('/boom', () => Promise.reject(new Error('x'))),
    });
    expect((await throwing.request('/boom')).status).toBe(500);
  });

  it('maps a retryable DatabaseError to 503 and a spent allowance to 503 + Retry-After', async () => {
    const app = build({
      errors: { dailyLimit: (error) => (error instanceof Error && error.message === 'spent' ? { resetsAt: Date.now() + 5000 } : null) },
      routes: (a) => {
        a.get('/locked', () => Promise.reject(new DatabaseError('locked', true)));
        a.get('/spent', () => Promise.reject(new Error('spent')));
      },
    });
    expect((await app.request('/locked')).status).toBe(503);
    const spent = await app.request('/spent');
    expect(spent.status).toBe(503);
    expect(Number(spent.headers.get('Retry-After'))).toBeGreaterThan(0);
  });

  it('marks the authenticated surfaces no-store by default', async () => {
    const app = build({ routes: (a) => a.get('/user/me', (c) => c.json({ ok: true })) });
    expect((await app.request('/user/me')).headers.get('Cache-Control')).toBe('no-store');
  });

  it('serves /docs and /openapi.json unless docs is false', async () => {
    const app = createApiApp<Env>({ logger: () => silent, docs: { info: { title: 'T', version: '1' } } });
    expect((await app.request('/openapi.json')).status).toBe(200);
    expect((await app.request('/docs')).status).toBe(200);
    expect((await build().request('/openapi.json')).status).toBe(404);
  });

  it('gives /docs the Swagger UI policy and every other HTML response the strict one', async () => {
    const app = createApiApp<Env>({
      logger: () => silent,
      routes: (a) => {
        a.get('/page', (c) => c.html('<p>hi</p>'));
        a.get('/docs-like', (c) => c.html('<p>hi</p>'));
      },
    });
    const docs = await app.request('/docs');
    const policy = docs.headers.get('Content-Security-Policy') ?? '';
    expect(policy).toContain(SWAGGER_UI_ASSET_SOURCE);
    expect(docs.headers.get('X-Frame-Options')).toBe('DENY');

    // Every external asset chanfana's page loads must be inside the policy, and its one inline boot script is
    // admitted by hash: script-src carries no 'unsafe-inline'.
    const html = await docs.text();
    const scriptSrc = policy.split('; ').find((directive) => directive.startsWith('script-src')) ?? '';
    expect(scriptSrc).not.toContain('unsafe-inline');
    const hashes = await inlineScriptHashes(html);
    expect(hashes).toHaveLength(1);
    expect(scriptSrc).toContain(hashes[0]);
    expect(DOCS_CONTENT_SECURITY_POLICY).toContain("'unsafe-inline'");
    const assets = [...html.matchAll(/(?:src|href)="(https:\/\/[^"]+)"/g)].map((match) => match[1] ?? '');
    expect(assets.length).toBeGreaterThan(0);
    for (const asset of assets) expect(asset.startsWith(SWAGGER_UI_ASSET_SOURCE)).toBe(true);
    expect(getSwaggerUI('/openapi.json')).toContain(SWAGGER_UI_ASSET_SOURCE);

    for (const path of ['/page', '/docs-like']) {
      expect((await app.request(path)).headers.get('Content-Security-Policy')).toBe(CONTENT_SECURITY_POLICY);
    }
    expect(CONTENT_SECURITY_POLICY).not.toContain('cdn.jsdelivr.net');
  });

  it('serves HTML with script-src self only by default, and admits a shell hash or a per-request nonce', async () => {
    const hashes = await inlineScriptHashes('<script>boot()</script><script src="/a.js"></script>');
    const page = (a: { get: (path: string, handler: (c: never) => Response) => void }): void =>
      a.get('/page', (() => new Response('<p>x</p>', { headers: { 'content-type': 'text/html' } })) as never);
    const plain = build({ routes: page as never });
    const csp = (await plain.request('/page')).headers.get('Content-Security-Policy') ?? '';
    expect(csp).toContain("script-src 'self';");
    expect(csp).not.toMatch(/script-src[^;]*unsafe-inline/);

    const hashed = build({ securityHeaders: { scriptHashes: hashes }, routes: page as never });
    expect((await hashed.request('/page')).headers.get('Content-Security-Policy')).toContain(`script-src 'self' ${hashes[0]};`);

    const seen: (string | undefined)[] = [];
    const nonced = build({
      securityHeaders: { scriptNonce: true },
      routes: (a) =>
        a.get('/page', (c) => {
          seen.push(c.get('cspNonce'));
          return c.html('<p>x</p>');
        }),
    });
    const first = (await nonced.request('/page')).headers.get('Content-Security-Policy') ?? '';
    const second = (await nonced.request('/page')).headers.get('Content-Security-Policy') ?? '';
    expect(first).toContain(`'nonce-${seen[0]}'`);
    expect(first).not.toBe(second);
    expect(seen[0]).not.toBe(seen[1]);
  });

  it('refuses a looser script source at construction', () => {
    expect(() => build({ securityHeaders: { scriptHashes: ["'unsafe-inline'"] } })).toThrow(/sha256/);
  });

  it('follows a custom docs url and applies no docs policy when docs is off', async () => {
    const custom = createApiApp<Env>({ logger: () => silent, docs: { url: '/api-docs' } });
    expect((await custom.request('/api-docs')).headers.get('Content-Security-Policy')).toContain(SWAGGER_UI_ASSET_SOURCE);
    const off = build({ routes: (a) => a.get('/docs', (c) => c.html('<p>mine</p>')) });
    expect((await off.request('/docs')).headers.get('Content-Security-Policy')).toBe(CONTENT_SECURITY_POLICY);
  });

  it('matches the docs path exactly, with or without one trailing slash', () => {
    expect(isDocsPath('/docs', '/docs')).toBe(true);
    expect(isDocsPath('/docs/', '/docs')).toBe(true);
    expect(isDocsPath('/docs/x', '/docs')).toBe(false);
    expect(isDocsPath('/', '/')).toBe(true);
  });

  it('answers a CORS preflight and exposes X-Request-Id', async () => {
    const app = build({ cors: { origin: ORIGIN } });
    const preflight = await app.request('/user/x', {
      method: 'OPTIONS',
      headers: { origin: ORIGIN, 'access-control-request-method': 'POST' },
    });
    expect(preflight.status).toBe(204);
    const simple = await app.request('/nope', { headers: { origin: ORIGIN } });
    expect(simple.headers.get('Access-Control-Expose-Headers')).toContain('X-Request-Id');
  });
});

describe('createApiApp — hardening', () => {
  const app = build({ routes: (a) => a.post('/user/things', (c) => c.json({ ok: true })) });
  const post = (headers: Record<string, string>, body = '{}'): Promise<Response> =>
    Promise.resolve(app.request(`${ORIGIN}/user/things`, { method: 'POST', headers, body }));

  it('admits a same-origin JSON mutation', async () => {
    expect((await post({ origin: ORIGIN, 'content-type': 'application/json' })).status).toBe(200);
  });

  it('rejects a cross-site POST with the 403 envelope (CSRF)', async () => {
    const response = await post({ origin: 'https://evil.example', 'content-type': 'application/json' });
    expect(response.status).toBe(403);
    expect((await envelope(response)).Type).toBe('Forbidden');
    expect((await post({ origin: ORIGIN, 'sec-fetch-site': 'cross-site', 'content-type': 'application/json' })).status).toBe(403);
  });

  it('rejects a form-encodable body with 415', async () => {
    expect((await post({ origin: ORIGIN, 'content-type': 'text/plain' })).status).toBe(415);
  });

  it('rejects a method outside the allow-list with 405', async () => {
    const response = await app.request('/user/things', { method: 'PROPFIND' });
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
  });

  it('answers Allow from the configured hardening.methods', async () => {
    const readOnly = build({ hardening: { methods: ['GET'] }, routes: (a) => a.get('/api/x', (c) => c.json({})) });
    const response = await readOnly.request('/api/x', { method: 'POST' });
    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('GET');
  });

  it('rejects a declared or streamed body over the ceiling with 413', async () => {
    const small = build({ hardening: { maxBodyBytes: 4 }, routes: (a) => a.post('/api/x', async (c) => c.json(await c.req.json())) });
    const declared = await small.request('/api/x', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"a":1}' });
    expect(declared.status).toBe(413);
    const stream = new ReadableStream({
      start(controller): void {
        controller.enqueue(new TextEncoder().encode('{"abc":1}'));
        controller.close();
      },
    });
    const streamed = await small.request('/api/x', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: stream,
      duplex: 'half',
    } as RequestInit);
    expect(streamed.status).toBe(413);
  });

  it('refuses an invalid body ceiling at construction', () => {
    expect(() => build({ hardening: { maxBodyBytes: 0 } })).toThrow(/maxBodyBytes/);
  });

  it('trusts configured origins resolved from env', async () => {
    const custom = build({
      hardening: { origin: { allowedOrigins: () => ['https://pages.example.dev'] } },
      routes: (a) => a.post('/user/things', (c) => c.json({ ok: true })),
    });
    const response = await custom.request('/user/things', {
      method: 'POST',
      headers: { origin: 'https://pages.example.dev', 'content-type': 'application/json' },
      body: '{}',
    });
    expect(response.status).toBe(200);
  });
});

describe('createApiApp — slot order', () => {
  it('runs beforeAuth unauthenticated and afterAuth with the account', async () => {
    const seen: string[] = [];
    const before: FamilyMiddleware<Env> = async (c, next) => {
      seen.push(`before:${c.get('AuthenticatedUserId')}`);
      await next();
    };
    const after: FamilyMiddleware<Env> = async (c, next) => {
      seen.push(`after:${c.get('AuthenticatedUserId')}`);
      await next();
    };
    const app = build({
      auth: { '/api/*': keyAuth },
      hooks: { beforeAuth: [before], afterAuth: [{ path: '/api/*', handler: after }] },
      routes: (a) => a.get('/api/me', (c) => c.json({ id: c.get('AuthenticatedUserId'), email: c.get('AuthenticatedUserEmailAddress') })),
    });
    const response = await app.request('/api/me', { headers: { 'x-key': 'good' } });
    expect(await response.json()).toEqual({ id: 'u1', email: 'one@example.com' });
    expect(seen).toEqual(['before:undefined', 'after:u1']);
  });

  it('throttles an ip rule before auth, so a bad credential cannot dodge it', async () => {
    const app = build({
      auth: { '/api/*': keyAuth },
      rateLimits: [{ path: '/api/*', keyPrefix: 'ip', windowMs: 60_000, max: 1, key: 'ip' }],
    });
    expect((await app.request('/api/me')).status).toBe(401);
    expect((await app.request('/api/me')).status).toBe(429);
  });

  it('keys an identity rule on the account, after auth', async () => {
    const app = build({
      auth: { '/api/*': keyAuth },
      rateLimits: [{ path: '/api/*', keyPrefix: 'acct', windowMs: 60_000, max: 1 }],
      routes: (a) => a.get('/api/me', (c) => c.json({})),
    });
    expect((await app.request('/api/me', { headers: { 'x-key': 'good' } })).status).toBe(200);
    expect((await app.request('/api/me', { headers: { 'x-key': 'good' } })).status).toBe(429);
    expect((await app.request('/api/me')).status).toBe(401);
  });

  it('prefers the native binding and fails open when it throws', async () => {
    const keys: string[] = [];
    const app = build({
      rateLimits: [{ path: '*', keyPrefix: 'native', windowMs: 10_000, max: 1, key: 'ip', binding: (env) => env.LIMITER }],
      routes: (a) => a.get('/x', (c) => c.json({})),
    });
    const deny = { limit: async ({ key }: { key: string }): Promise<{ success: boolean }> => (keys.push(key), { success: false }) };
    const denied = await app.request('/x', { headers: { 'CF-Connecting-IP': '198.51.100.1' } }, { LIMITER: deny });
    expect(denied.status).toBe(429);
    expect(denied.headers.get('Retry-After')).toBe('10');
    expect(keys).toEqual(['native:ip:198.51.100.1']);
    const broken = { limit: (): Promise<{ success: boolean }> => Promise.reject(new Error('down')) };
    expect((await app.request('/x', {}, { LIMITER: broken })).status).toBe(200);
  });
});

describe('createApiApp — D1 bookmarks', () => {
  const bookmarks: BookmarkPort = {
    readBookmark: (request) => request.headers.get('x-d1-bookmark'),
    openSession: (db, bookmark) => db.withSession(bookmark ?? 'first-primary'),
    withBookmark: (response, session) => {
      const bookmark = session.getBookmark();
      if (bookmark !== null) response.headers.set('x-d1-bookmark', bookmark);
      return response;
    },
  };

  it('round-trips the bookmark and hands routes the session without mutating env', async () => {
    const opened: (string | undefined)[] = [];
    const session: BookmarkSession = { getBookmark: () => 'bookmark-2' };
    const env: Env = { DB: { withSession: (value?: string): BookmarkSession => (opened.push(value), session) } };
    const app = build({ d1: { binding: 'DB', bookmarks }, routes: (a) => a.get('/x', (c) => c.json({ isSession: c.env.DB === session })) });
    const response = await app.request('/x', { headers: { 'x-d1-bookmark': 'bookmark-1' } }, env);
    expect(await response.json()).toEqual({ isSession: true });
    expect(response.headers.get('x-d1-bookmark')).toBe('bookmark-2');
    expect(opened).toEqual(['bookmark-1']);
    expect(env.DB).not.toBe(session);
  });

  it('fails a request whose binding cannot open a session, in the envelope', async () => {
    const app = build({ d1: { binding: 'DB', bookmarks }, routes: (a) => a.get('/x', (c) => c.json({})) });
    const response = await app.request('/x', {}, {});
    expect(response.status).toBe(500);
    expect((await envelope(response)).Message).not.toContain('withSession');
  });
});

describe('requestContext defaults', () => {
  it('mints a UUID and logs through a console logger prefixed with it', async () => {
    const spies = (['debug', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}));
    const app = createApiApp<Env>({ docs: false, routes: (a) => a.get('/x', (c) => (c.get('logger').info('hello'), c.json({}))) });
    const response = await app.request('/x');
    const id = response.headers.get('X-Request-Id') ?? '';
    expect(id).toMatch(/^[\da-f-]{36}$/);
    expect(spies[1]).toHaveBeenCalledWith(`[${id}]`, 'hello');
    const logger = consoleLogger('r', {}, { LOG_LEVEL: 'debug' });
    logger.debug('d');
    logger.warn('w');
    logger.error('e');
    expect(spies[0]).toHaveBeenCalledWith('[r]', 'd');
    expect(spies[3]).toHaveBeenCalledWith('[r]', 'e');
    for (const spy of spies) spy.mockRestore();
  });

  it('keeps an immutable pass-through response intact', async () => {
    const frozen = Response.redirect('https://example.com/', 302);
    const app = build({ routes: (a) => a.get('/x', () => frozen) });
    expect((await app.request('/x')).status).toBe(302);
  });
});

describe('createApiApp — sensitivePaths', () => {
  const noStore = (response: Response): string | null => response.headers.get('Cache-Control');

  it('matches a string exactly, a trailing-slash string as a prefix, and keeps the default prefixes', async () => {
    const app = build({
      sensitivePaths: ['/generate-totp', '/private/'],
      routes: (a) => {
        a.get('/generate-totp', (c) => c.json({}));
        a.get('/generate-totp/extra', (c) => c.json({}));
        a.get('/private/x', (c) => c.json({}));
        a.get('/public', (c) => c.json({}));
      },
    });
    expect(noStore(await app.request('/generate-totp'))).toBe('no-store');
    expect(noStore(await app.request('/generate-totp/'))).toBe('no-store');
    expect(noStore(await app.request('/generate-totp/extra'))).toBeNull();
    expect(noStore(await app.request('/private/x'))).toBe('no-store');
    expect(noStore(await app.request('/public'))).toBeNull();
  });

  it('accepts a RegExp, a predicate and a /* prefix', async () => {
    const app = build({ sensitivePaths: [/^\/r-\d+$/, (path) => path === '/fn', '/pre/*'] });
    for (const path of ['/r-1', '/fn', '/pre/a', '/pre']) expect(noStore(await app.request(path))).toBe('no-store');
    for (const path of ['/r-x', '/fn2', '/prefix']) expect(noStore(await app.request(path))).toBeNull();
    const sticky = build({ sensitivePaths: [/\/s$/g] });
    expect(noStore(await sticky.request('/s'))).toBe('no-store');
    expect(noStore(await sticky.request('/s'))).toBe('no-store');
  });

  it('puts no-store on the IP limiter 429, error envelopes, a 404 and a hook failure', async () => {
    const throwing: FamilyMiddleware<Env> = async () => {
      throw new Error('boom');
    };
    const app = build({
      sensitivePaths: ['/secret', '/missing', '/boom'],
      rateLimits: [{ path: '/secret', keyPrefix: 'ip', windowMs: 60_000, max: 1, key: 'ip' }],
      hooks: { beforeAuth: [{ path: '/boom', handler: throwing }] },
      routes: (a) => a.get('/secret', (c) => c.json({ ok: true })),
    });
    expect(noStore(await app.request('/secret'))).toBe('no-store');
    const limited = await app.request('/secret');
    expect(limited.status).toBe(429);
    expect(noStore(limited)).toBe('no-store');
    expect(noStore(await app.request('/missing'))).toBe('no-store');
    const failed = await app.request('/boom');
    expect(failed.status).toBe(500);
    expect(noStore(failed)).toBe('no-store');
    const oversized = await app.request('/secret', { method: 'DELETE' });
    expect(oversized.status).toBeGreaterThanOrEqual(400);
    expect(noStore(oversized)).toBe('no-store');
  });
});
