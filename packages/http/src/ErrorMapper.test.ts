import { describe, expect, it } from 'vitest';
import { DatabaseError, NotFoundError, RateLimitedError, ServiceError, UpgradeRequiredError } from '@rexezuge/errors';
import {
  errorBody,
  errorResponseFromUnknown,
  mapError,
  toErrorResponse,
  toServiceError,
  DAILY_LIMIT_MESSAGE_MAX,
  INTERNAL_SERVER_MESSAGE,
} from './ErrorMapper.ts';
import { errorResponses, exceptionResponse } from './openApiErrors.ts';

const json = (body: unknown, status: number, headers?: Record<string, string>): Response => Response.json(body, { status, headers });

describe('toServiceError', () => {
  it('passes a ServiceError through untouched', () => {
    // Re-wrapping would bury its context.
    const original = new NotFoundError();
    expect(toServiceError(original)).toBe(original);
  });

  it('normalizes anything else into the taxonomy', () => {
    expect(toServiceError(new Error('boom'))).toBeInstanceOf(ServiceError);
    expect(toServiceError('a string')).toBeInstanceOf(ServiceError);
  });
});

describe('errorBody', () => {
  it('keeps a 4xx message', () => {
    const body = errorBody(new NotFoundError('No such volume.'));
    expect(body.Exception.Type).toBe('NotFound');
    expect(body.Exception.Message).toBe('No such volume.');
  });

  it('masks a 5xx message — a D1 error names tables and columns', () => {
    const body = errorBody(new DatabaseError('no such table: credential_chain'));
    expect(body.Exception.Message).not.toContain('credential_chain');
    expect(body.Exception.Message).toMatch(/internal error/i);
  });
});

describe('toErrorResponse', () => {
  it('answers in the family envelope with the catalog status', () => {
    const response = toErrorResponse(new NotFoundError(), json);
    expect(response.status).toBe(404);
  });

  it('answers 500 for an unknown thrown value', () => {
    expect(toErrorResponse(new Error('boom'), json).status).toBe(500);
  });

  it('preserves a 429 rather than flattening it to 500', () => {
    // A client that is told "slow down" but reads a 500 retries immediately.
    expect(toErrorResponse(new RateLimitedError(), json).status).toBe(429);
  });

  it('maps an UpgradeRequiredError to a 426 with its message exposed', async () => {
    const response = toErrorResponse(new UpgradeRequiredError('Use the new client.'), json);
    expect(response.status).toBe(426);
    expect(await response.json()).toEqual({ Exception: { Type: 'UpgradeRequired', Message: 'Use the new client.' } });
  });

  it('attaches headers the caller declared for the status', () => {
    const response = toErrorResponse(new RateLimitedError(), json, {
      headers: (status): Record<string, string> => (status === 429 ? { 'Retry-After': '30' } : {}),
    });
    expect(response.headers.get('Retry-After')).toBe('30');
  });

  it('defers to a surface-specific dialect when one is supplied', () => {
    // One surface, one dialect: a client parsing that surface cannot read the
    // canonical envelope.
    const response = toErrorResponse(new NotFoundError(), json, { toResponse: () => new Response('code=70', { status: 200 }) });
    expect(response.status).toBe(200);
  });

  it('falls through when the surface declines to handle the error', () => {
    const response = toErrorResponse(new NotFoundError(), json, { toResponse: () => {} });
    expect(response.status).toBe(404);
  });
});

describe('errorResponseFromUnknown', () => {
  it('is the canonical name; toErrorResponse is its deprecated alias', () => {
    expect(toErrorResponse).toBe(errorResponseFromUnknown);
  });

  it('answers a structural ZodError as a 400 naming the first issue', async () => {
    class ZodError extends Error {
      public readonly issues = [{ path: ['body', 'name'], message: 'Required' }];
    }
    const zodError = new ZodError('zod');
    Object.defineProperty(zodError, 'name', { value: 'ZodError' });
    const response = errorResponseFromUnknown(zodError, json);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ Exception: { Type: 'BadRequest', Message: 'Invalid request: body.name: Required' } });
  });

  it('answers a chanfana MultiException as a 400 naming its first nested issue', async () => {
    const nested = { message: 'Expected string', path: ['query', 'limit'] };
    const multi = Object.assign(new Error('Multiple Exceptions'), { status: 400, errors: [nested], buildResponse: () => [] });
    const body = (await errorResponseFromUnknown(multi, json).json()) as { Exception: { Message: string } };
    expect(body.Exception.Message).toBe('Invalid request: query.limit: Expected string');
  });

  it('keeps a non-400 chanfana status and masks an invisible message', async () => {
    const hidden = Object.assign(new Error('secret'), { status: 404, isVisible: false, buildResponse: () => [] });
    const response = errorResponseFromUnknown(hidden, json);
    expect(response.status).toBe(404);
    expect(JSON.stringify(await response.json())).not.toContain('secret');
  });

  it('maps a Hono HTTPException by its status', () => {
    const httpException = Object.assign(new Error('nope'), { status: 403, getResponse: () => new Response() });
    expect(errorResponseFromUnknown(httpException, json).status).toBe(403);
  });

  it('types a raw D1 error as DatabaseError and masks it', async () => {
    const body = (await errorResponseFromUnknown(new Error('D1_ERROR: no such table: users'), json).json()) as {
      Exception: { Type: string; Message: string };
    };
    expect(body.Exception.Type).toBe('DatabaseError');
    expect(body.Exception.Message).not.toContain('users');
  });

  it('answers a retryable DatabaseError as a masked 503', async () => {
    const response = errorResponseFromUnknown(new DatabaseError('Failed to read: database is locked', true), json);
    expect(response.status).toBe(503);
    expect(JSON.stringify(await response.json())).not.toContain('locked');
  });

  it('answers a spent D1 daily allowance as 503 with Retry-After until the reset', () => {
    const mapped = mapError(new Error('exceeded'), { dailyLimit: () => ({ resetsAt: 61_000 }), clock: { now: () => 1000 } });
    expect(mapped.status).toBe(503);
    expect(mapped.headers['Retry-After']).toBe('60');
    expect(mapped.body.Exception.Type).toBe('ServiceUnavailable');
  });

  it("exposes the detector's own message on the 503, sanitised and length-capped", () => {
    const mapWith = (message: unknown): ReturnType<typeof mapError> =>
      mapError(new Error('raw d1 text: table users'), {
        dailyLimit: () => ({ resetsAt: 61_000, message: message as string }),
        clock: { now: () => 1000 },
      });
    const own = mapWith('The daily allowance is spent;\n it resets at 00:00 UTC.');
    expect(own.status).toBe(503);
    expect(own.body.Exception.Message).toBe('The daily allowance is spent; it resets at 00:00 UTC.');
    expect(own.headers['Retry-After']).toBe('60');
    expect(mapWith('x'.repeat(5000)).body.Exception.Message).toHaveLength(DAILY_LIMIT_MESSAGE_MAX);
    // Not a usable string: the catalog wording stays, and the caught error's text never appears.
    for (const bad of [undefined, 5, ' '.repeat(3), '\u0000\u0001', null]) {
      const mapped = mapWith(bad);
      expect(mapped.body.Exception.Message).not.toContain('raw d1');
      expect(mapped.body.Exception.Message.length).toBeGreaterThan(0);
    }
    expect(mapWith(undefined).body.Exception.Message).toBe(mapWith(5).body.Exception.Message);
  });

  it('answers an unknown value as 500 without leaking it', async () => {
    const response = errorResponseFromUnknown(new Error('token=abc'), json);
    expect(response.status).toBe(500);
    expect(JSON.stringify(await response.json())).not.toContain('token');
  });
});

describe('errorResponses', () => {
  it('describes each status with its catalog type and a masked 5xx', () => {
    const responses = errorResponses([400, 500]);
    expect(responses['400']?.content['application/json'].schema.properties.Exception.properties.Type.example).toBe('BadRequest');
    expect(responses['500']?.content['application/json'].schema.properties.Exception.properties.Message.example).toBe(
      INTERNAL_SERVER_MESSAGE,
    );
  });

  it('takes descriptions from a record and falls back for an uncatalogued status', () => {
    const responses = errorResponses({ 404: 'No such volume', 418: 'Teapot' });
    expect(responses['404']?.description).toBe('No such volume');
    expect(responses['418']?.content['application/json'].schema.properties.Exception.properties.Type.example).toBe('InternalServerError');
  });

  it('builds a single entry with explicit examples', () => {
    const entry = exceptionResponse('Conflict', { type: 'Conflict', message: 'Already a member.' });
    expect(entry.content['application/json'].schema.properties.Exception.properties.Message.example).toBe('Already a member.');
    expect(exceptionResponse('Default').content['application/json'].schema.properties.Exception.properties.Type.example).toBe('BadRequest');
  });
});
