import { describe, expect, it } from 'vitest';
import { BadRequestError, InternalServerError } from '@rexezuge/errors';
import { apiKeyAuth } from './auth.ts';
import { createApiApp } from './createApiApp.ts';
import type { ApiAppOptions } from './createApiApp.ts';
import { errorDocument, escapeXml } from '../errorDocument.ts';
import type { ErrorShape } from './errorHandler.ts';

interface Env {
  LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

const silent = { debug: (): void => {}, info: (): void => {}, warn: (): void => {}, error: (): void => {} };

/**
The OpenAI-compatible dialect: `{ error: { message, type, code } }`.
*/
const openai: ErrorShape = {
  match: '/v1/*',
  toBody: (error) => ({ error: { message: error.message, type: error.type, code: error.code } }),
};

const keyAuth = apiKeyAuth<Env>({
  verify: async (c) => (c.req.header('authorization') === 'Bearer good' ? { userId: 'u', email: 'u@x.test' } : null),
});

function build(options: ApiAppOptions<Env> = {}): ReturnType<typeof createApiApp<Env>> {
  return createApiApp<Env>({
    logger: () => silent,
    docs: false,
    errors: { shapes: [openai] },
    auth: { '/v1/*': keyAuth, '/user/*': keyAuth },
    hardening: { maxBodyBytes: 4, origin: { paths: ['/v1/*'] }, contentType: { paths: ['/v1/*'] } },
    routes: (app) => {
      for (const path of ['/v1/boom', '/v1/bad', '/user/boom']) {
        app.post(path, (c) => {
          if (path.endsWith('bad')) throw new BadRequestError('model is required');
          void c;
          throw new InternalServerError('db password=hunter2 leaked');
        });
      }
    },
    ...options,
  });
}

const post = (path: string, extra: Record<string, string> = {}, body = '{}'): Request =>
  new Request(`http://localhost${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: 'Bearer good', origin: 'http://localhost', ...extra },
    body,
  });

async function json(response: Response): Promise<unknown> {
  return response.json();
}

describe('errors.shapes — per-path body dialect', () => {
  it('shapes an error thrown by a route on a matching path and keeps its status', async () => {
    const response = await build().request(post('/v1/bad'));
    expect(response.status).toBe(400);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(await json(response)).toEqual({ error: { message: 'model is required', type: 'BadRequest', code: 'BAD_REQUEST' } });
  });

  it('never exposes a raw 5xx message, in either dialect', async () => {
    const response = await build().request(post('/v1/boom'));
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(text).not.toContain('hunter2');
    expect(JSON.parse(text)).toEqual({
      error: { message: expect.stringContaining('internal error') as string, type: 'InternalServerError', code: 'INTERNAL_SERVER_ERROR' },
    });
  });

  it('leaves every other path in the family envelope', async () => {
    const response = await build().request(post('/user/boom'));
    expect(response.status).toBe(500);
    expect(await json(response)).toHaveProperty('Exception.Type', 'InternalServerError');
  });

  it('shapes the 404, the auth rejection and the guard rejections, keeping their headers', async () => {
    const app = build();
    const notFound = await app.request(post('/v1/nope'));
    expect(notFound.status).toBe(404);
    expect(await json(notFound)).toHaveProperty('error.type', 'NotFound');

    const unauthorized = await app.request(post('/v1/bad', { authorization: 'Bearer wrong' }));
    expect(unauthorized.status).toBe(401);
    expect(await json(unauthorized)).toHaveProperty('error.code', 'UNAUTHORIZED');

    const method = await app.request(new Request('http://localhost/v1/bad', { method: 'PROPFIND' }));
    expect(method.status).toBe(405);
    expect(method.headers.get('Allow')).toBeTruthy();
    expect(await json(method)).toHaveProperty('error.type', 'MethodNotAllowed');

    const large = await app.request(post('/v1/bad', {}, '{"too":"large"}'));
    expect(large.status).toBe(413);
    expect(await json(large)).toHaveProperty('error.type', 'PayloadTooLarge');

    const media = await app.request(post('/v1/bad', { 'content-type': 'text/plain' }));
    expect(media.status).toBe(415);
    expect(await json(media)).toHaveProperty('error.type', 'UnsupportedMediaType');

    const origin = await app.request(post('/v1/bad', { origin: 'https://evil.example' }));
    expect(origin.status).toBe(403);
    expect(await json(origin)).toHaveProperty('error.type', 'Forbidden');
  });

  it('shapes the rate-limit 429 (in-isolate and native) and keeps Retry-After', async () => {
    const limited = build({ rateLimits: [{ path: '/v1/*', keyPrefix: 'v1', windowMs: 60_000, max: 1, key: 'ip' }] });
    expect((await limited.request(post('/v1/bad'))).status).toBe(400);
    const second = await limited.request(post('/v1/bad'));
    expect(second.status).toBe(429);
    expect(second.headers.get('Retry-After')).toBe('60');
    expect(await json(second)).toEqual({
      error: { message: 'Too many requests. Retry after 60s.', type: 'RateLimited', code: 'RATE_LIMITED' },
    });

    const native = build({
      rateLimits: [{ path: '/v1/*', keyPrefix: 'v1n', windowMs: 30_000, max: 1, binding: (env) => env.LIMITER, key: 'ip' }],
    });
    const response = await native.request(post('/v1/bad'), undefined, { LIMITER: { limit: async () => ({ success: false }) } });
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('30');
    expect(await json(response)).toHaveProperty('error.type', 'RateLimited');
  });

  it('answers the default envelope for a rate limit when no shape matches', async () => {
    const app = build({ errors: {}, rateLimits: [{ path: '/v1/*', keyPrefix: 'plain', windowMs: 60_000, max: 1, key: 'ip' }] });
    await app.request(post('/v1/bad'));
    const response = await app.request(post('/v1/bad'));
    expect(response.status).toBe(429);
    expect(await json(response)).toEqual({ Exception: { Type: 'RateLimited', Message: 'Too many requests. Retry after 60s.' } });
  });

  it('falls back to the envelope when toBody throws or is not serializable, and honours first match and a surface toResponse', async () => {
    const throwing: ErrorShape = {
      match: '/v1/*',
      toBody: () => {
        throw new Error('broken dialect');
      },
    };
    expect(await json(await build({ errors: { shapes: [throwing] } }).request(post('/v1/bad')))).toHaveProperty(
      'Exception.Type',
      'BadRequest',
    );
    const circular: ErrorShape = {
      match: '/v1/*',
      toBody: () => {
        const loop: Record<string, unknown> = {};
        loop['self'] = loop;
        return loop;
      },
    };
    expect(await json(await build({ errors: { shapes: [circular] } }).request(post('/v1/bad')))).toHaveProperty(
      'Exception.Type',
      'BadRequest',
    );
    const undefinedBody: ErrorShape = { match: '/v1/*', toBody: () => {} };
    expect((await build({ errors: { shapes: [undefinedBody] } }).request(post('/v1/bad'))).status).toBe(400);

    const first = await build({ errors: { shapes: [{ match: '/v1/bad', toBody: () => ({ first: true }) }, openai] } }).request(
      post('/v1/bad'),
    );
    expect(await json(first)).toEqual({ first: true });

    const surface = await build({ errors: { shapes: [openai], toResponse: () => new Response('surface', { status: 418 }) } }).request(
      post('/v1/bad'),
    );
    expect(surface.status).toBe(418);
  });
});

describe('errors.shapes — non-JSON documents', () => {
  const dav: ErrorShape = {
    match: '/v1/*',
    toBody: (error) => errorDocument(`<D:error xmlns:D="DAV:"><D:m>${escapeXml(error.message)}</D:m></D:error>`, 'application/xml'),
  };

  it('answers XML for a route error and a guard rejection, with kit-owned status and headers', async () => {
    const app = build({ errors: { shapes: [dav] } });
    const route = await app.request(post('/v1/bad'));
    expect(route.status).toBe(400);
    expect(route.headers.get('content-type')).toBe('application/xml; charset=utf-8');
    expect(route.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await route.text()).toBe('<D:error xmlns:D="DAV:"><D:m>model is required</D:m></D:error>');
    const guard = await app.request(post('/v1/bad', {}, '{"too":"big"}'));
    expect(guard.status).toBe(413);
    expect(guard.headers.get('content-type')).toContain('application/xml');
    const masked = await app.request(post('/v1/boom'));
    expect(masked.status).toBe(500);
    expect(await masked.text()).not.toContain('hunter2');
  });

  it('falls back to the JSON envelope for a media type outside the allow-list', async () => {
    const html: ErrorShape = {
      match: '/v1/*',
      toBody: () => errorDocument('<script>x</script>', 'text/html' as 'text/xml'),
    };
    const response = await build({ errors: { shapes: [html] } }).request(post('/v1/bad'));
    expect(response.status).toBe(400);
    expect(response.headers.get('content-type')).toContain('application/json');
    expect(JSON.stringify(await json(response))).toContain('model is required');
  });

  it('does not mistake a plain {body, contentType} object for a document', async () => {
    const lookalike: ErrorShape = { match: '/v1/*', toBody: () => ({ body: '<x/>', contentType: 'application/xml' }) };
    const response = await build({ errors: { shapes: [lookalike] } }).request(post('/v1/bad'));
    expect(response.headers.get('content-type')).toBe('application/json');
  });

  it('escapeXml escapes markup and drops characters XML cannot carry', () => {
    expect(escapeXml(`a&b<c>"d"'e'`)).toBe('a&amp;b&lt;c&gt;&quot;d&quot;&apos;e&apos;');
    expect(escapeXml('ok\u0000\u0008\u000B\uD800￾\tz\n\u{1F600}')).toBe('ok\tz\n\u{1F600}');
    expect(errorDocument('t', 'text/plain').contentType).toBe('text/plain');
  });
});
