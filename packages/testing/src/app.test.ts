import { describe, expect, it } from 'vitest';
import { createApiApp } from '@rexezuge/http/hono';
import { createTestApp, requestJson } from './app.ts';
import type { FetchableApp } from './app.ts';
import { resetAllForTests } from './reset.ts';

interface Env {
  GREETING: string;
}

function build() {
  return createApiApp<Env>({
    docs: false,
    routes: (app) => {
      app.get('/hello', (c) => c.json({ greeting: c.env.GREETING }));
      app.post('/echo', async (c) => c.json(await c.req.json<unknown>(), 201));
      app.get('/empty', () => new Response(null, { status: 204 }));
      app.get('/boom', () => {
        throw new Error('internal detail');
      });
      app.get('/later', (c) => {
        c.executionCtx.waitUntil(Promise.reject(new Error('background failure')));
        return c.json({ ok: true });
      });
    },
  });
}

describe('createTestApp', () => {
  it('passes env and returns the parsed JSON body', async () => {
    const api = createTestApp(build(), { env: { GREETING: 'hi' } });
    const result = await api.json<{ greeting: string }>('/hello');
    expect(result.status).toBe(200);
    expect(result.body).toEqual({ greeting: 'hi' });
    expect(result.headers.get('x-request-id')).toBeTruthy();
  });

  it('posts a JSON body by default when one is given, and merges headers per call', async () => {
    const seen: Headers[] = [];
    const app: FetchableApp = {
      fetch: (request) => {
        seen.push(request.headers);
        return Response.json({ method: request.method }, { status: 201 });
      },
    };
    const api = createTestApp(app, { headers: { 'x-a': 'default', 'x-b': 'default' } });
    const result = await api.json<{ method: string }>('/x', { body: { n: 1 }, headers: { 'x-b': 'call' } });
    expect(result).toMatchObject({ status: 201, body: { method: 'POST' } });
    expect(seen[0]?.get('content-type')).toBe('application/json');
    expect([seen[0]?.get('x-a'), seen[0]?.get('x-b')]).toEqual(['default', 'call']);
    await api.json('/x', { body: 1, headers: { 'content-type': 'application/vnd.test+json' }, method: 'PUT' });
    expect(seen[1]?.get('content-type')).toBe('application/vnd.test+json');
  });

  it('round-trips a body through the real app, an empty response and a kit-mapped error', async () => {
    const api = createTestApp(build(), { env: { GREETING: 'hi' } });
    expect(await api.json('/echo', { body: { a: 1 } })).toMatchObject({ status: 201, body: { a: 1 } });
    expect(await api.json('/empty')).toMatchObject({ status: 204, body: null });
    const failure = await api.json<{ Exception: { Type: string; Message: string } }>('/boom');
    expect(failure.status).toBe(500);
    expect(JSON.stringify(failure.body)).not.toContain('internal detail');
    expect(failure.body.Exception.Type).toBeTruthy();
    expect((await api.request('/missing')).status).toBe(404);
  });

  it('collects waitUntil promises and settles them without throwing', async () => {
    const api = createTestApp(build(), { env: { GREETING: 'hi' } });
    await api.json('/later');
    await expect(api.settled()).resolves.toBeUndefined();
  });

  it('requestJson is the one-shot form', async () => {
    const result = await requestJson<{ greeting: string }, Env>(build(), '/hello', { env: { GREETING: 'yo' } });
    expect(result.body.greeting).toBe('yo');
  });
});

describe('resetAllForTests', () => {
  it('runs without arguments', () => {
    expect(() => resetAllForTests()).not.toThrow();
  });
});
