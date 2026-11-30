import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { registerContract, schemaFromEndpoint } from './contracts.ts';
import { createApiApp } from './createApiApp.ts';
import type { DocsOptions } from './createApiApp.ts';

interface Env {
  TAG?: string;
}

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };

const contract = defineContract({
  me: defineEndpoint({ method: 'GET', path: '/user/me', auth: 'access', response: z.object({ id: z.string() }) }),
  deliver: defineEndpoint({
    method: 'POST',
    path: '/api/:api_key/deliver',
    auth: 'apiKey',
    params: z.object({ api_key: z.string() }),
    response: null,
  }),
  health: defineEndpoint({ method: 'GET', path: '/health', auth: 'public', response: z.object({ ok: z.boolean() }) }),
});

async function document(docs: DocsOptions = {}): Promise<{
  components?: { securitySchemes?: Record<string, unknown> };
  paths: Record<string, Record<string, { security?: unknown }>>;
}> {
  const app = createApiApp<Env>({
    logger: () => silent,
    docs: { info: { title: 'T', version: '1' }, ...docs },
    routes: (a) =>
      registerContract(a, contract, {
        me: () => ({ id: 'u' }),
        deliver: () => null,
        health: () => ({ ok: true }),
      }),
  });
  return (await (await app.request('/openapi.json')).json()) as Awaited<ReturnType<typeof document>>;
}

describe('contract auth in the OpenAPI document', () => {
  it('emits security and securitySchemes: Access as an apiKey header, the key surface as a bearer token, public bare', async () => {
    const doc = await document();
    expect(doc.paths['/user/me']?.['get']?.security).toEqual([{ CloudflareAccess: [] }]);
    expect(doc.paths['/api/{api_key}/deliver']?.['post']?.security).toEqual([{ ApiKey: [] }]);
    expect(doc.paths['/health']?.['get']).not.toHaveProperty('security');
    expect(doc.components?.securitySchemes?.['CloudflareAccess']).toMatchObject({
      type: 'apiKey',
      in: 'header',
      name: 'Cf-Access-Jwt-Assertion',
    });
    expect(doc.components?.securitySchemes?.['ApiKey']).toMatchObject({ type: 'http', scheme: 'bearer' });
  });

  it('lets an app declare how its keys travel: Access as header or cookie, a path key documented as such', async () => {
    const doc = await document({
      security: {
        access: {
          CloudflareAccess: { type: 'apiKey', in: 'header', name: 'Cf-Access-Jwt-Assertion' },
          CloudflareAccessCookie: { type: 'apiKey', in: 'cookie', name: 'CF_Authorization' },
        },
        apiKey: {
          ApiKeyInPath: {
            type: 'apiKey',
            in: 'header',
            name: 'X-Api-Key',
            description: 'The key is the `api_key` path segment of /api/{api_key}/... (OpenAPI cannot place an apiKey in a path).',
          },
        },
      },
    });
    expect(doc.paths['/user/me']?.['get']?.security).toEqual([{ CloudflareAccess: [] }, { CloudflareAccessCookie: [] }]);
    expect(doc.paths['/api/{api_key}/deliver']?.['post']?.security).toEqual([{ ApiKeyInPath: [] }]);
    expect(Object.keys(doc.components?.securitySchemes ?? {}).sort()).toEqual([
      'ApiKeyInPath',
      'CloudflareAccess',
      'CloudflareAccessCookie',
    ]);
  });

  it('rejects an empty surface, a bad name, and one name with two meanings, at startup', () => {
    const build = (security: NonNullable<DocsOptions['security']>): unknown =>
      createApiApp<Env>({ logger: () => silent, docs: { security } });
    expect(() => build({ access: {} })).toThrow(/at least one scheme/);
    expect(() => build({ apiKey: { 'bad name': { type: 'http', scheme: 'bearer' } } })).toThrow(/must match/);
    expect(() =>
      build({
        access: { Shared: { type: 'http', scheme: 'bearer' } },
        apiKey: { Shared: { type: 'apiKey', in: 'query', name: 'k' } },
      }),
    ).toThrow(/twice/);
  });

  it('keeps the fail-closed 401 whatever the document says', async () => {
    const app = createApiApp<Env>({
      logger: () => silent,
      docs: false,
      routes: (a) => registerContract(a, contract, { me: () => ({ id: 'u' }), deliver: () => null, health: () => ({ ok: true }) }),
    });
    expect((await app.request('/user/me')).status).toBe(401);
  });

  it('schemaFromEndpoint carries the default names, none for public', () => {
    expect(schemaFromEndpoint(contract.me).security).toEqual([{ CloudflareAccess: [] }]);
    expect(schemaFromEndpoint(contract.health)).not.toHaveProperty('security');
    expect(schemaFromEndpoint(contract.deliver, { access: [], apiKey: ['K1', 'K2'] }).security).toEqual([{ K1: [] }, { K2: [] }]);
  });
});
