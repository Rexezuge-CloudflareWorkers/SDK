import { beforeEach, describe, expect, expectTypeOf, it } from 'vitest';
import { z } from 'zod';
import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { NotFoundError } from '@rexezuge/errors';
import { resetRateLimitForTests } from '../testing.ts';
import { apiKeyAuth } from './auth.ts';
import { registerContract, routeFromEndpoint, schemaFromEndpoint } from './contracts.ts';
import { createApiApp } from './createApiApp.ts';
import type { ContractHandlers } from './contracts.ts';

interface Env {
  TAG?: string;
}

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };
const ORIGIN = 'http://localhost';

const Item = z.object({ id: z.string(), name: z.string() });

const items = defineContract({
  getItem: defineEndpoint({
    method: 'GET',
    path: '/user/items/:id',
    summary: 'Read one item',
    tags: ['items'],
    auth: 'apiKey',
    params: z.object({ id: z.string() }),
    response: Item,
    errors: { 404: 'No such item' },
  }),
  listItems: defineEndpoint({
    method: 'GET',
    path: '/user/items',
    auth: 'apiKey',
    query: z.object({ limit: z.coerce.number().int().max(50).default(10) }),
    response: z.object({ items: z.array(Item), limit: z.number() }),
  }),
  renameItem: defineEndpoint({
    method: 'PUT',
    path: '/user/items/:id',
    description: 'Rename an item.',
    auth: 'apiKey',
    params: z.object({ id: z.string() }),
    body: z.object({ name: z.string().min(1) }),
    response: null,
    errors: [409],
  }),
  health: defineEndpoint({ method: 'GET', path: '/health', auth: 'public', response: z.object({ ok: z.boolean() }) }),
  // Authenticated by contract, but deliberately outside every auth surface.
  unguarded: defineEndpoint({ method: 'GET', path: '/internal/secret', auth: 'access', response: z.object({ secret: z.string() }) }),
});

const keyAuth = apiKeyAuth<Env>({
  verify: async (c) => (c.req.header('x-key') === 'good' ? { userId: 'u1', email: 'u1@example.com' } : null),
});

const handlers: ContractHandlers<typeof items, Env> = {
  getItem: async ({ params }, c) => {
    if (params.id === 'missing') throw new NotFoundError('No such item');
    return { id: params.id, name: `item of ${c.get('AuthenticatedUserId')}` };
  },
  listItems: async ({ query }) => ({ items: [], limit: query.limit }),
  renameItem: async ({ params, body }) => {
    expect(params.id).toBe('a');
    expect(body.name).toBe('B');
    return null;
  },
  health: () => ({ ok: true }), // not async: a handler may return the value directly
  unguarded: async () => ({ secret: 'leaked' }),
};

function build(): ReturnType<typeof createApiApp<Env>> {
  return createApiApp<Env>({
    logger: () => silent,
    auth: { '/user/*': keyAuth },
    docs: { info: { title: 'Items', version: '1' } },
    routes: (app) => registerContract(app, items, handlers),
  });
}

beforeEach(() => {
  resetRateLimitForTests();
});

describe('registerContract', () => {
  it('serves a validated, authenticated endpoint with the handler result', async () => {
    const response = await build().request('/user/items/a', { headers: { 'x-key': 'good' } });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ id: 'a', name: 'item of u1' });
  });

  it('hands the handler the zod output: coerced and defaulted query values', async () => {
    const app = build();
    expect(await (await app.request('/user/items?limit=5', { headers: { 'x-key': 'good' } })).json()).toEqual({ items: [], limit: 5 });
    expect(await (await app.request('/user/items', { headers: { 'x-key': 'good' } })).json()).toEqual({ items: [], limit: 10 });
    const invalid = await app.request('/user/items?limit=500', { headers: { 'x-key': 'good' } });
    expect(invalid.status).toBe(400);
  });

  it('answers 204 for a null-response endpoint and 400 for an invalid body', async () => {
    const app = build();
    const init = (body: unknown): RequestInit => ({
      method: 'PUT',
      headers: { 'x-key': 'good', 'content-type': 'application/json', origin: ORIGIN },
      body: JSON.stringify(body),
    });
    expect((await app.request('/user/items/a', init({ name: 'B' }))).status).toBe(204);
    const invalid = await app.request('/user/items/a', init({ name: '' }));
    expect(invalid.status).toBe(400);
    expect(((await invalid.json()) as { Exception: { Type: string } }).Exception.Type).toBe('BadRequest');
  });

  it('maps a thrown ServiceError to the envelope', async () => {
    const response = await build().request('/user/items/missing', { headers: { 'x-key': 'good' } });
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ Exception: { Type: 'NotFound', Message: 'No such item' } });
  });

  it('keeps the auth surface in charge, and fails closed when none is mounted', async () => {
    const app = build();
    expect((await app.request('/user/items/a')).status).toBe(401);
    expect((await app.request('/health')).status).toBe(200);
    const unguarded = await app.request('/internal/secret');
    expect(unguarded.status).toBe(401);
    expect(await unguarded.text()).not.toContain('leaked');
  });

  it('documents the endpoint in /openapi.json, errors included', async () => {
    const document = (await (await build().request('/openapi.json')).json()) as {
      paths: Record<string, Record<string, { summary?: string; tags?: string[]; responses: Record<string, unknown> }>>;
    };
    const getItem = document.paths['/user/items/{id}']?.get;
    expect(getItem?.summary).toBe('Read one item');
    expect(getItem?.tags).toEqual(['items']);
    expect(Object.keys(getItem?.responses ?? {}).sort()).toEqual(['200', '400', '401', '403', '404', '500']);
    expect(Object.keys(document.paths['/user/items/{id}']?.put?.responses ?? {})).toContain('204');
  });

  it('refuses a missing or an unknown handler at startup', () => {
    const partial: Record<string, unknown> = { ...handlers };
    delete partial.health;
    expect(() =>
      createApiApp<Env>({ logger: () => silent, docs: false, routes: (app) => registerContract(app, items, partial as typeof handlers) }),
    ).toThrow(/no handler for health/);
    expect(() =>
      createApiApp<Env>({
        logger: () => silent,
        docs: false,
        routes: (app) => registerContract(app, items, { ...handlers, extra: async () => null } as typeof handlers),
      }),
    ).toThrow(/extra is not in the contract/);
  });
});

describe('schemaFromEndpoint / routeFromEndpoint', () => {
  it('derives the request slots and the responses', () => {
    const schema = schemaFromEndpoint(items.renameItem);
    expect(Object.keys(schema.request ?? {}).sort()).toEqual(['body', 'params']);
    expect(schema.description).toBe('Rename an item.');
    expect(Object.keys(schema.responses ?? {})).toEqual(['204', '400', '401', '403', '409', '500']);
    expect(schemaFromEndpoint(items.health).request).toEqual({});
  });

  it('builds a route class usable without registerContract, named for its route', async () => {
    const Route = routeFromEndpoint<typeof items.health, Env>(items.health, async () => ({ ok: true }));
    expect(Route.name).toBe('GET /health');
    const app = createApiApp<Env>({ logger: () => silent, docs: false, routes: (a) => a.get('/health', Route) });
    expect(await (await app.request('/health')).json()).toEqual({ ok: true });
  });

  it('answers 204 for a null-response endpoint whatever the handler returned, but passes a Response through', async () => {
    const endpoint = defineEndpoint({ method: 'POST', path: '/ping', auth: 'public', response: null });
    const quiet = routeFromEndpoint(endpoint, async () => ({ ignored: true }) as unknown as null);
    const raw = routeFromEndpoint(endpoint, async () => new Response('made', { status: 202 }));
    const post = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' };
    const quietApp = createApiApp<Env>({ logger: () => silent, docs: false, routes: (a) => a.post('/ping', quiet) });
    expect((await quietApp.request('/ping', post)).status).toBe(204);
    const rawApp = createApiApp<Env>({ logger: () => silent, docs: false, routes: (a) => a.post('/ping', raw) });
    expect((await rawApp.request('/ping', post)).status).toBe(202);
  });
});

describe('catch-all and text endpoints', () => {
  const catchAll = defineContract({
    record: defineEndpoint({
      method: 'GET',
      path: '/*',
      summary: 'Read a record',
      auth: 'public',
      params: z.object({ path: z.string() }),
      response: { kind: 'text' },
      errors: [404],
    }),
  });

  function app(): ReturnType<typeof createApiApp<Env>> {
    return createApiApp<Env>({
      logger: () => silent,
      docs: { info: { title: 'Records', version: '1' } },
      routes: (a) =>
        registerContract(a, catchAll, {
          record: ({ params }) => {
            if (params.path === 'missing') throw new NotFoundError('No such record');
            return `record:${params.path}`;
          },
        }),
    });
  }

  it('captures the remainder (slashes included) and answers text/plain', async () => {
    const response = await app().request('/a/b/c');
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/plain; charset=UTF-8');
    expect(await response.text()).toBe('record:a/b/c');
    expect((await app().request('/')).status).toBe(404);
  });

  it('still answers the error envelope for a failure', async () => {
    const response = await app().request('/missing');
    expect(response.status).toBe(404);
    expect(((await response.json()) as { Exception: { Type: string } }).Exception.Type).toBe('NotFound');
  });

  it('documents text/plain in the response schema', () => {
    const schema = schemaFromEndpoint(catchAll.record);
    expect(schema.responses?.['200']).toMatchObject({ content: { 'text/plain': { schema: { type: 'string' } } } });
  });

  it('serves a custom text media type', async () => {
    const page = defineEndpoint({ method: 'GET', path: '/readme', auth: 'public', response: { kind: 'text', mediaType: 'text/markdown' } });
    const Route = routeFromEndpoint<typeof page, Env>(page, () => '# hi');
    const served = createApiApp<Env>({ logger: () => silent, docs: false, routes: (a) => a.get('/readme', Route) });
    const response = await served.request('/readme');
    expect(response.headers.get('content-type')).toBe('text/markdown; charset=UTF-8');
    expect(await response.text()).toBe('# hi');
  });
});

describe('declared success status', () => {
  const created = defineContract({
    create: defineEndpoint({
      method: 'POST',
      path: '/user/things',
      auth: 'apiKey',
      body: z.object({ name: z.string() }),
      response: Item,
      status: 201,
    }),
    enqueue: defineEndpoint({ method: 'POST', path: '/user/jobs', auth: 'apiKey', response: z.object({ id: z.string() }), status: 202 }),
    note: defineEndpoint({ method: 'POST', path: '/user/notes', auth: 'apiKey', response: { kind: 'text' }, status: 201 }),
    drop: defineEndpoint({
      method: 'DELETE',
      path: '/user/things/:id',
      auth: 'apiKey',
      params: z.object({ id: z.string() }),
      response: null,
    }),
  });
  const build = (): ReturnType<typeof createApiApp<Env>> =>
    createApiApp<Env>({
      logger: () => silent,
      docs: { info: { title: 't', version: '1' } },
      auth: { '/user/*': keyAuth },
      routes: (app) =>
        registerContract(app, created, {
          create: ({ body }) => ({ id: 'n1', name: body.name }),
          enqueue: () => ({ id: 'j1' }),
          note: () => 'made',
          drop: () => null,
        }),
    });
  const post = (body: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-key': 'good', origin: ORIGIN },
    body: JSON.stringify(body),
  });

  it('answers the declared status with the JSON body', async () => {
    const app = build();
    const response = await app.request('/user/things', post({ name: 'A' }));
    expect(response.status).toBe(201);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await response.json()).toEqual({ id: 'n1', name: 'A' });
    const accepted = await app.request('/user/jobs', post({}));
    expect(accepted.status).toBe(202);
    expect(await accepted.json()).toEqual({ id: 'j1' });
  });

  it('applies it to a text response and keeps 204 body-less', async () => {
    const app = build();
    const note = await app.request('/user/notes', post({}));
    expect(note.status).toBe(201);
    expect(await note.text()).toBe('made');
    const drop = await app.request('/user/things/a', { method: 'DELETE', headers: { 'x-key': 'good', origin: ORIGIN } });
    expect(drop.status).toBe(204);
    expect(await drop.text()).toBe('');
  });

  it('still rejects an unauthenticated caller before the handler, and documents the status in OpenAPI', async () => {
    const app = build();
    expect(
      (await app.request('/user/things', { ...post({ name: 'A' }), headers: { 'content-type': 'application/json', origin: ORIGIN } }))
        .status,
    ).toBe(401);
    const document = (await (await app.request('/openapi.json')).json()) as {
      paths: Record<string, Record<string, { responses: object }>>;
    };
    expect(Object.keys(document.paths['/user/things']?.post?.responses ?? {})).toContain('201');
    expect(Object.keys(document.paths['/user/things']?.post?.responses ?? {})).not.toContain('200');
    expect(Object.keys(schemaFromEndpoint(created.enqueue).responses ?? {})).toContain('202');
    expect(Object.keys(schemaFromEndpoint(created.note).responses ?? {})).toContain('201');
  });
});

describe('registerContract: E and V reach the handlers', () => {
  interface Bindings {
    DB: string;
  }
  interface Variables {
    Scope: number;
  }
  const contract = defineContract({
    read: defineEndpoint({ method: 'GET', path: '/read', auth: 'public', response: z.object({ db: z.string(), scope: z.number() }) }),
  });

  it('infers the bindings and variables from an inline app argument', async () => {
    const app = createApiApp<Bindings, Variables>({
      logger: () => silent,
      docs: false,
      hooks: { afterAuth: [async (c, next) => (c.set('Scope', 7), next())] },
      routes: (inline) =>
        registerContract(inline, contract, {
          read: (_input, c) => {
            expectTypeOf(c.env).toEqualTypeOf<Bindings>();
            expectTypeOf(c.get('Scope')).toEqualTypeOf<number>();
            return { db: c.env.DB, scope: c.get('Scope') };
          },
        }),
    });
    expect(await (await app.request('/read', undefined, { DB: 'd1' })).json()).toEqual({ db: 'd1', scope: 7 });

    // The app expression itself is the argument.
    registerContract(createApiApp<Bindings, Variables>({ docs: false }), contract, {
      read: (_input, c) => ({ db: c.env.DB, scope: c.get('Scope') }),
    });
  });

  it('gives routes a registerContract bound to E and V, independent of what app infers to', async () => {
    const app = createApiApp<Bindings, Variables>({
      logger: () => silent,
      docs: false,
      hooks: { afterAuth: [async (c, next) => (c.set('Scope', 3), next())] },
      routes: (_app, { registerContract: register }) =>
        register(contract, {
          read: (_input, c) => {
            expectTypeOf(c.env).toEqualTypeOf<Bindings>();
            expectTypeOf(c.get('Scope')).toEqualTypeOf<number>();
            return { db: c.env.DB, scope: c.get('Scope') };
          },
        }),
    });
    expect(await (await app.request('/read', undefined, { DB: 'd2' })).json()).toEqual({ db: 'd2', scope: 3 });
  });

  it('still refuses a missing or an unknown handler through the bound form', () => {
    expect(() =>
      createApiApp<Bindings, Variables>({
        docs: false,
        routes: (_app, { registerContract: register }) => register(contract, {} as never),
      }),
    ).toThrow(/no handler for read/);
    expect(() =>
      createApiApp<Bindings, Variables>({
        docs: false,
        routes: (_app, { registerContract: register }) =>
          register(contract, { read: () => ({ db: '', scope: 0 }), extra: () => ({}) } as never),
      }),
    ).toThrow(/extra is not in the contract/);
  });
});
