import { describe, expect, it } from 'vitest';
import { ForbiddenError } from '@rexezuge/errors';
import type { AccessIdentity } from '../accessAuth.ts';
import { accessAuth, apiKeyAuth, authenticatedKeyId } from './auth.ts';
import { registerContract } from './contracts.ts';
import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { z } from 'zod';
import type { AccessAuthMiddlewareOptions } from './auth.ts';
import { createApiApp } from './createApiApp.ts';
import type { FamilyMiddleware } from './types.ts';

interface Env {
  ACCESS?: { getIdentity(): Promise<AccessIdentity | undefined> };
  TEAM_DOMAIN?: string;
  POLICY_AUD?: string;
  DEV_AUTH_EMAIL?: string;
}

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };

function appWith(userAuth: FamilyMiddleware<Env>, apiAuth?: FamilyMiddleware<Env>): ReturnType<typeof createApiApp<Env>> {
  return createApiApp<Env>({
    logger: () => silent,
    docs: false,
    auth: { '/user/*': userAuth, ...(apiAuth && { '/api/*': apiAuth }) },
    routes: (app) => {
      app.get('/user/me', (c) => c.json({ id: c.get('AuthenticatedUserId'), email: c.get('AuthenticatedUserEmailAddress') }));
      app.get('/api/me', (c) => c.json({ id: c.get('AuthenticatedUserId') }));
    },
  });
}

function access(overrides: Partial<AccessAuthMiddlewareOptions<Env, object>> = {}): FamilyMiddleware<Env> {
  return accessAuth<Env>({
    teamDomain: (env) => env.TEAM_DOMAIN,
    policyAud: (env) => env.POLICY_AUD,
    resolveUserId: async (email) => `id-of:${email}`,
    ...overrides,
  });
}

const binding = (identity: AccessIdentity | undefined): Env['ACCESS'] => ({ getIdentity: async () => identity });

async function exceptionType(response: Response): Promise<string> {
  return ((await response.json()) as { Exception: { Type: string } }).Exception.Type;
}

describe('accessAuth', () => {
  it('publishes the account the verified binding identity resolves to', async () => {
    const response = await appWith(access()).request(
      '/user/me',
      {},
      { ACCESS: binding({ email: 'Ada@Example.com', email_verified: true }) },
    );
    expect(await response.json()).toEqual({ id: 'id-of:ada@example.com', email: 'ada@example.com' });
  });

  it('answers 401 in the envelope when email_verified is false (either spelling)', async () => {
    for (const identity of [
      { email: 'ada@example.com', email_verified: false },
      { email: 'ada@example.com', emailVerified: false },
    ]) {
      const response = await appWith(access()).request('/user/me', {}, { ACCESS: binding(identity) });
      expect(response.status).toBe(401);
      expect(await exceptionType(response)).toBe('Unauthorized');
    }
  });

  it('answers 401 when no Access binding exists — absence is not an open door', async () => {
    expect((await appWith(access()).request('/user/me', {}, {})).status).toBe(401);
  });

  it('uses the account’s current address over the sign-in one', async () => {
    const app = appWith(access({ resolveUserId: async () => ({ id: 'acct-1', email: 'New@Example.com' }) }));
    const response = await app.request('/user/me', {}, { ACCESS: binding({ email: 'old@example.com' }) });
    expect(await response.json()).toEqual({ id: 'acct-1', email: 'new@example.com' });
  });

  it('refuses an empty account id', async () => {
    const app = appWith(access({ resolveUserId: async () => ' ' }));
    expect((await app.request('/user/me', {}, { ACCESS: binding({ email: 'a@example.com' }) })).status).toBe(401);
  });

  it('honours the dev bypass only when allow-listed, and demo only under it', async () => {
    const allowed = access({ devBypass: (env) => ({ allowed: env.DEV_AUTH_EMAIL !== undefined, email: env.DEV_AUTH_EMAIL }) });
    expect(await (await appWith(allowed).request('/user/me', {}, { DEV_AUTH_EMAIL: 'Dev@Example.com' })).json()).toEqual({
      id: 'id-of:dev@example.com',
      email: 'dev@example.com',
    });
    const denied = access({ devBypass: { allowed: false, email: 'dev@example.com' }, demo: { enabled: true, email: 'demo@example.com' } });
    expect((await appWith(denied).request('/user/me', {}, {})).status).toBe(401);
    const demo = access({ devBypass: { allowed: true }, demo: { enabled: true, email: 'Demo@Example.com' } });
    expect(await (await appWith(demo).request('/user/me', {}, {})).json()).toEqual({
      id: 'id-of:demo@example.com',
      email: 'demo@example.com',
    });
  });

  it('verifies the JWT assertion through the injected verifier, with a custom binding resolver', async () => {
    const app = appWith(
      access({
        binding: () => {},
        verifier: { verify: async (token) => (token === 'good' ? 'jwt@example.com' : Promise.reject(new Error('bad'))) },
      }),
    );
    const env = { TEAM_DOMAIN: 'https://team.cloudflareaccess.com', POLICY_AUD: 'aud' };
    const ok = await app.request('/user/me', { headers: { 'cf-access-jwt-assertion': 'good' } }, env);
    expect(await ok.json()).toEqual({ id: 'id-of:jwt@example.com', email: 'jwt@example.com' });
    expect((await app.request('/user/me', { headers: { 'cf-access-jwt-assertion': 'bad' } }, env)).status).toBe(401);
  });
});

describe('apiKeyAuth', () => {
  const user = access();

  it('answers 401 when the port finds no principal', async () => {
    const app = appWith(user, apiKeyAuth<Env>({ verify: async () => null }));
    const response = await app.request('/api/me');
    expect(response.status).toBe(401);
    expect(await exceptionType(response)).toBe('Unauthorized');
  });

  it('publishes the principal on the same variables accessAuth sets', async () => {
    const app = appWith(user, apiKeyAuth<Env>({ verify: async () => ({ userId: 'u9', email: 'k@example.com' }) }));
    expect(await (await app.request('/api/me')).json()).toEqual({ id: 'u9' });
  });

  it('lets a ServiceError thrown by the port answer itself', async () => {
    const app = appWith(
      user,
      apiKeyAuth<Env>({
        verify: async () => {
          throw new ForbiddenError('Key revoked.');
        },
      }),
    );
    expect((await app.request('/api/me')).status).toBe(403);
  });
});

describe('apiKeyAuth — principal-less key mode', () => {
  const user = access();
  const keyApp = (verify: () => Promise<never>, extra: { hits?: string[] } = {}): ReturnType<typeof createApiApp<Env>> =>
    createApiApp<Env>({
      logger: () => silent,
      docs: false,
      auth: { '/api/*': apiKeyAuth<Env>({ verify: verify as never }) },
      routes: (app) =>
        app.get('/api/me', (c) => {
          extra.hits?.push('handler');
          return c.json({
            user: c.get('AuthenticatedUserId') ?? null,
            email: c.get('AuthenticatedUserEmailAddress') ?? null,
            key: authenticatedKeyId(c),
            application: c.get('AuthenticatedApplicationId') ?? null,
          });
        }),
    });

  it('publishes the key and application, and invents no user', async () => {
    const app = keyApp(async () => ({ keyId: 'key-1', applicationId: 'app-1' }) as never);
    expect(await (await app.request('/api/me')).json()).toEqual({ user: null, email: null, key: 'key-1', application: 'app-1' });
  });

  it('a key with no application publishes no application', async () => {
    const app = keyApp(async () => ({ keyId: 'key-1' }) as never);
    expect(await (await app.request('/api/me')).json()).toEqual({ user: null, email: null, key: 'key-1', application: null });
  });

  it.each([
    ['null', null],
    ['a blank key id', { keyId: '  ' }],
    ['a non-string key id', { keyId: 5 }],
    ['an oversized key id', { keyId: 'k'.repeat(257) }],
    ['a blank application id', { keyId: 'k', applicationId: '' }],
    ['a user principal with a blank id', { userId: ' ', email: 'a@b.test' }],
    ['a value that is neither shape', { nothing: true }],
    ['a string', 'key-1'],
  ])('fails closed on %s: 401, and the handler never runs', async (_name, principal) => {
    const hits: string[] = [];
    const response = await keyApp(async () => principal as never, { hits }).request('/api/me');
    expect(response.status).toBe(401);
    expect(hits).toEqual([]);
  });

  it('keeps the user mode unchanged', async () => {
    const app = appWith(user, apiKeyAuth<Env>({ verify: async () => ({ userId: 'u9', email: 'k@example.com' }) }));
    expect(await (await app.request('/api/me')).json()).toEqual({ id: 'u9' });
  });

  it('reads null from authenticatedKeyId on a user surface', async () => {
    const app = createApiApp<Env>({
      logger: () => silent,
      docs: false,
      auth: { '/api/*': apiKeyAuth<Env>({ verify: async () => ({ userId: 'u', email: 'u@x.test' }) }) },
      routes: (a) => a.get('/api/k', (c) => c.json({ key: authenticatedKeyId(c) })),
    });
    expect(await (await app.request('/api/k')).json()).toEqual({ key: null });
  });

  it('keys the identity rate limit on the key id, not the client address', async () => {
    const app = createApiApp<Env>({
      logger: () => silent,
      docs: false,
      auth: { '/api/*': apiKeyAuth<Env>({ verify: async (c) => ({ keyId: c.req.header('x-key') ?? '' }) }) },
      rateLimits: [{ path: '/api/*', keyPrefix: 'keyid', windowMs: 60_000, max: 1 }],
      routes: (a) => a.get('/api/k', (c) => c.json({ ok: true })),
    });
    const call = (key: string): Promise<Response> => Promise.resolve(app.request('/api/k', { headers: { 'x-key': key } }));
    expect((await call('a')).status).toBe(200);
    expect((await call('b')).status).toBe(200);
    expect((await call('a')).status).toBe(429);
    const native = createApiApp<Env & { L?: { limit(o: { key: string }): Promise<{ success: boolean }> } }>({
      logger: () => silent,
      docs: false,
      auth: { '/api/*': apiKeyAuth({ verify: async () => ({ keyId: 'nk' }) }) },
      rateLimits: [{ path: '/api/*', keyPrefix: 'n', windowMs: 1000, max: 1, binding: (env) => env.L }],
      routes: (a) => a.get('/api/k', (c) => c.json({ ok: true })),
    });
    const seen: string[] = [];
    await native.request('/api/k', undefined, { L: { limit: async ({ key }) => (seen.push(key), { success: true }) } });
    expect(seen).toEqual(['n:key:nk']);
  });

  describe('contract auth: apiKey', () => {
    const contract = defineContract({
      hook: defineEndpoint({ method: 'GET', path: '/api/hook', auth: 'apiKey', response: z.object({ key: z.string().nullable() }) }),
      panel: defineEndpoint({ method: 'GET', path: '/api/panel', auth: 'access', response: z.object({ ok: z.boolean() }) }),
    });
    const build = (principal: unknown): ReturnType<typeof createApiApp<Env>> =>
      createApiApp<Env>({
        logger: () => silent,
        docs: false,
        auth: { '/api/*': apiKeyAuth<Env>({ verify: async () => principal as never }) },
        routes: (app) =>
          registerContract(app, contract, { hook: (_input, c) => ({ key: authenticatedKeyId(c) }), panel: () => ({ ok: true }) }),
      });

    it('answers an apiKey endpoint for a verified key principal', async () => {
      const response = await build({ keyId: 'k1' }).request('/api/hook');
      expect(await response.json()).toEqual({ key: 'k1' });
    });

    it('never lets a key principal reach an access endpoint, which needs the user', async () => {
      expect((await build({ keyId: 'k1' }).request('/api/panel')).status).toBe(401);
    });

    it('still answers 401 for an apiKey endpoint with no auth middleware mounted', async () => {
      const bare = createApiApp<Env>({
        logger: () => silent,
        docs: false,
        routes: (app) => registerContract(app, contract, { hook: () => ({ key: null }), panel: () => ({ ok: true }) }),
      });
      expect((await bare.request('/api/hook')).status).toBe(401);
    });
  });
});
