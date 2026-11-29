import { describe, expect, it } from 'vitest';
import { ForbiddenError } from '@rexezuge/errors';
import type { AccessIdentity } from '../accessAuth.ts';
import { accessAuth, apiKeyAuth } from './auth.ts';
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
