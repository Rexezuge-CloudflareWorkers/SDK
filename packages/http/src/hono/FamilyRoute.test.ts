import { describe, expect, it } from 'vitest';
import { contentJson, OpenAPIRoute } from 'chanfana';
import type { ValidatedData } from 'chanfana';
import type { Context } from 'hono';
import { z } from 'zod';
import { DatabaseError, NotFoundError } from '@rexezuge/errors';
import { errorResponses } from '../openApiErrors.ts';
import { createApiApp } from './createApiApp.ts';
import { FamilyRoute } from './FamilyRoute.ts';
import type { RouteResult } from './FamilyRoute.ts';
import type { FamilyEnv } from './types.ts';

interface Env {
  GREETING: string;
}

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };

const CreateSchema = {
  request: {
    params: z.object({ id: z.string() }),
    body: contentJson(z.object({ name: z.string().min(1) })),
  },
  responses: { ...errorResponses([400, 500]) },
};

class CreateThing extends FamilyRoute<typeof CreateSchema, Env, object, { greeting: string; id: string }> {
  public override schema = CreateSchema;

  protected async handleRequest(
    input: ValidatedData<typeof CreateSchema>,
    c: Context<FamilyEnv<Env>>,
  ): Promise<RouteResult<{ greeting: string; id: string }>> {
    return { greeting: `${c.env.GREETING}, ${input.body.name}`, id: input.params.id };
  }
}

const QuerySchema = { request: { query: z.object({ mode: z.enum(['none', 'raw', 'missing', 'db', 'flaky']) }) } };

class Modes extends FamilyRoute<typeof QuerySchema, Env> {
  public override schema = QuerySchema;

  protected async handleRequest(input: ValidatedData<typeof QuerySchema>): Promise<RouteResult<unknown>> {
    switch (input.query.mode) {
      case 'none': {
        return null;
      }
      case 'raw': {
        return new Response('raw', { status: 202 });
      }
      case 'missing': {
        throw new NotFoundError('No such thing.');
      }
      case 'db': {
        throw new DatabaseError('no such column: secret_col');
      }
      default: {
        throw new DatabaseError('database is locked', true);
      }
    }
  }
}

class Dialect extends FamilyRoute {
  protected async handleRequest(): Promise<RouteResult<unknown>> {
    throw new NotFoundError();
  }

  protected override errorMapping(): { toResponse: () => Response } {
    return { toResponse: () => new Response('code=70', { status: 200 }) };
  }
}

class Overrider extends FamilyRoute {
  public override async handle(): Promise<Response> {
    return new Response('bypassed');
  }

  protected async handleRequest(): Promise<RouteResult<unknown>> {
    return null;
  }
}

class PlainRoute extends OpenAPIRoute {
  public override schema = { request: { query: z.object({ n: z.coerce.number() }) } };

  public override async handle(): Promise<object> {
    return this.getValidatedData();
  }
}

function app(): ReturnType<typeof createApiApp<Env>> {
  return createApiApp<Env>({
    logger: () => silent,
    docs: false,
    routes: (a) => {
      a.post('/api/things/:id', CreateThing);
      a.get('/api/modes', Modes);
      a.get('/api/dialect', Dialect);
      a.get('/api/plain', PlainRoute);
    },
  });
}

const ENV: Env = { GREETING: 'Hello' };

async function exception(response: Response): Promise<{ Type: string; Message: string }> {
  return ((await response.json()) as { Exception: { Type: string; Message: string } }).Exception;
}

describe('FamilyRoute', () => {
  it('hands the handler chanfana-validated input and the typed context', async () => {
    const response = await app().request(
      '/api/things/t1',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":"Ada"}' },
      ENV,
    );
    expect(await response.json()).toEqual({ greeting: 'Hello, Ada', id: 't1' });
  });

  it('answers invalid input with the 400 envelope naming the field', async () => {
    const response = await app().request(
      '/api/things/t1',
      { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"name":""}' },
      ENV,
    );
    expect(response.status).toBe(400);
    const body = await exception(response);
    expect(body.Type).toBe('BadRequest');
    expect(body.Message).toMatch(/^Invalid request: body\.name: /);
  });

  it('shapes null as 204 and passes a Response through', async () => {
    expect((await app().request('/api/modes?mode=none', {}, ENV)).status).toBe(204);
    const raw = await app().request('/api/modes?mode=raw', {}, ENV);
    expect(raw.status).toBe(202);
    expect(await raw.text()).toBe('raw');
  });

  it('maps failures through the kit mapper: 4xx kept, 5xx masked, retryable 503', async () => {
    const missing = await app().request('/api/modes?mode=missing', {}, ENV);
    expect(missing.status).toBe(404);
    expect((await exception(missing)).Message).toBe('No such thing.');
    const db = await app().request('/api/modes?mode=db', {}, ENV);
    expect(db.status).toBe(500);
    expect((await exception(db)).Message).not.toContain('secret_col');
    expect((await app().request('/api/modes?mode=flaky', {}, ENV)).status).toBe(503);
  });

  it('lets a route speak its own dialect through errorMapping', async () => {
    expect(await (await app().request('/api/dialect', {}, ENV)).text()).toBe('code=70');
  });

  it('refuses a subclass that overrides handle(), at registration', () => {
    const router = createApiApp<Env>({ logger: () => silent, docs: false });
    expect(() => router.get('/x', Overrider)).toThrow(/Overrider overrides handle\(\), which FamilyRoute owns/);
  });

  it('routes a plain OpenAPIRoute validation failure to the app envelope', async () => {
    const response = await app().request('/api/plain?n=abc', {}, ENV);
    expect(response.status).toBe(400);
    expect((await exception(response)).Type).toBe('BadRequest');
    expect(await (await app().request('/api/plain?n=2', {}, ENV)).json()).toEqual({ query: { n: 2 } });
  });
});
