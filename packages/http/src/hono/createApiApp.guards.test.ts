import { beforeEach, describe, expect, it } from 'vitest';
import { resetRateLimitForTests } from '../testing.ts';
import { apiKeyAuth } from './auth.ts';
import { createApiApp } from './createApiApp.ts';
import type { ApiAppOptions } from './createApiApp.ts';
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

const keyAuth = apiKeyAuth<Env>({
  verify: async (c) => (c.req.header('x-key') === 'good' ? { userId: 'u1', email: 'One@Example.com' } : null),
});

beforeEach(() => {
  resetRateLimitForTests();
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

describe('createApiApp — WebSocket upgrade on the origin guard', () => {
  const app = build({ routes: (a) => a.get('/user/updates', (c) => c.json({ ok: true })) });
  const upgrade = (headers: Record<string, string>): Promise<Response> =>
    Promise.resolve(app.request(`${ORIGIN}/user/updates`, { headers: { upgrade: 'websocket', ...headers } }));

  it('admits a same-origin upgrade and refuses a foreign or origin-less one with the 403 envelope', async () => {
    expect((await upgrade({ origin: ORIGIN })).status).toBe(200);
    const foreign = await upgrade({ origin: 'https://evil.example' });
    expect(foreign.status).toBe(403);
    expect((await envelope(foreign)).Type).toBe('Forbidden');
    expect((await upgrade({})).status).toBe(403);
  });

  it('leaves a plain GET on the same path alone', async () => {
    expect((await app.request(`${ORIGIN}/user/updates`)).status).toBe(200);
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
