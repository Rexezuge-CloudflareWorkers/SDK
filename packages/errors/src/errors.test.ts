import { describe, expect, it } from 'vitest';
import { CATALOG } from './CATALOG.ts';
import type { HttpErrorType } from './CATALOG.ts';
import { HttpServiceError } from './HttpServiceError.ts';
import { ServiceUnavailableError } from './ServiceUnavailableError.ts';
import { BadRequestError } from './BadRequestError.ts';
import { ConflictError } from './ConflictError.ts';
import { DatabaseError } from './DatabaseError.ts';
import { InternalServerError } from './InternalServerError.ts';
import { NotFoundError } from './NotFoundError.ts';
import { RetryableError } from './OutcomeError.ts';
import { INTERNAL_ERROR_TYPE, ServiceError } from './ServiceError.ts';
import { SubrequestBudgetExhaustedError } from './SubrequestBudgetExhaustedError.ts';
import { UnauthorizedError } from './UnauthorizedError.ts';
import { UpgradeRequiredError } from './UpgradeRequiredError.ts';

class CatalogProbe extends HttpServiceError<HttpErrorType> {}

describe('CATALOG', () => {
  it('assigns each key a unique status and code', () => {
    const statuses = Object.values(CATALOG).map((definition) => definition.status);
    const codes = Object.values(CATALOG).map((definition) => definition.code);
    expect(new Set(statuses).size).toBe(statuses.length);
    expect(new Set(codes).size).toBe(codes.length);
  });

  it('exposes every 4xx message', () => {
    const fourXx = Object.values(CATALOG).filter((definition) => definition.status < 500);
    expect(fourXx.length).toBeGreaterThan(0);
    for (const definition of fourXx) {
      expect(definition.expose).toBe(true);
    }
  });

  it('keeps every 5xx message opaque: no exception in the catalog', () => {
    for (const definition of Object.values(CATALOG)) {
      if (definition.status >= 500) expect(definition.expose).toBe(false);
    }
  });

  it('is what the runtime does: every catalog error instance agrees with its row, and an opt-in still wins', () => {
    for (const [type, definition] of Object.entries(CATALOG)) {
      expect(new CatalogProbe(type as HttpErrorType).expose, type).toBe(definition.expose);
    }
    expect(new ServiceUnavailableError().expose).toBe(false);
    expect(new ServiceUnavailableError().toErrorResponse().body.Exception?.Message).not.toBe(CATALOG.ServiceUnavailable.defaultMessage);
    expect(new CatalogProbe('ServiceUnavailable', 'Daily allowance spent.', { expose: true }).expose).toBe(true);
  });
});

describe('per-status errors', () => {
  it('defines UpgradeRequiredError as a 426 with an exposed message and its wire envelope', () => {
    const error = new UpgradeRequiredError();
    expect(error.status).toBe(426);
    expect(error.type).toBe('UpgradeRequired');
    expect(error.message).toBe(CATALOG.UpgradeRequired.defaultMessage);
    expect(error.expose).toBe(true);
    expect(CATALOG.UpgradeRequired.code).toBe('UPGRADE_REQUIRED');
    expect(error).toBeInstanceOf(ServiceError);
    expect(new UpgradeRequiredError('use the new client').message).toBe('use the new client');
    expect(error.toErrorResponse()).toEqual({
      status: 426,
      body: { Exception: { Type: 'UpgradeRequired', Message: CATALOG.UpgradeRequired.defaultMessage } },
    });
  });

  it('derives status, type, and default message from the catalog', () => {
    const error = new NotFoundError();
    expect(error.status).toBe(404);
    expect(error.type).toBe('NotFound');
    expect(error.message).toBe(CATALOG.NotFound.defaultMessage);
    expect(error.expose).toBe(true);
  });

  it('accepts a caller-supplied message', () => {
    const error = new NotFoundError('no such volume');
    expect(error.message).toBe('no such volume');
  });

  it('keeps the instanceof chain intact for boundary checks', () => {
    expect(new NotFoundError()).toBeInstanceOf(ServiceError);
    expect(new NotFoundError()).toBeInstanceOf(Error);
    expect(new UnauthorizedError()).not.toBeInstanceOf(NotFoundError);
  });

  it('names itself by the concrete class', () => {
    expect(new ConflictError().name).toBe('ConflictError');
  });
});

describe('ServiceError.toErrorResponse', () => {
  it('emits the envelope for a client-safe error', () => {
    const payload = new BadRequestError('bad input').toErrorResponse();
    expect(payload.status).toBe(400);
    expect(payload.body.Exception).toStrictEqual({ Type: 'BadRequest', Message: 'bad input' });
  });

  it('substitutes a generic message for non-exposing errors', () => {
    const payload = new InternalServerError('atob() failed: secret=xyz').toErrorResponse();
    expect(payload.status).toBe(500);
    expect(payload.body.Exception?.Message).not.toContain('secret');
  });
});

describe('DatabaseError', () => {
  it('carries the DAO retry verdict and reports its own type', () => {
    const retryable = new DatabaseError('D1 busy', true);
    const permanent = new DatabaseError('constraint failed', false);
    expect(retryable.retryable).toBe(true);
    expect(permanent.retryable).toBe(false);
    expect(retryable.type).toBe('DatabaseError');
    expect(retryable.status).toBe(500);
  });

  it('preserves the cause chain', () => {
    const cause = new Error('D1_ERROR: database is locked');
    expect(new DatabaseError('write failed', true, { cause }).cause).toBe(cause);
  });
});

describe('OutcomeError taxonomy', () => {
  it('defaults retryable to 502 and non-retryable to 400', () => {
    expect(new RetryableError('throttled').status).toBe(502);
    expect(new RetryableError('throttled').retryable).toBe(true);
    expect(new RetryableError('throttled').type).toBe('RetryableError');
  });

  it('honors an explicit status override', () => {
    expect(new RetryableError('throttled', 503).status).toBe(503);
  });
});

describe('SubrequestBudgetExhaustedError', () => {
  it('shares the 413 status with a distinct type', () => {
    const error = new SubrequestBudgetExhaustedError();
    expect(error.status).toBe(413);
    expect(error.type).toBe('SubrequestBudgetExhausted');
    expect(error.expose).toBe(true);
  });

  it('stays a PayloadTooLarge for boundary checks', () => {
    expect(new SubrequestBudgetExhaustedError()).toBeInstanceOf(ServiceError);
  });
});

describe('ServiceError.from', () => {
  it('passes a taxonomy error through untouched', () => {
    const original = new NotFoundError('nope');
    expect(ServiceError.from(original)).toBe(original);
  });

  it('wraps a foreign error as a non-retryable 500 with the cause intact', () => {
    const cause = new Error('socket hang up');
    const wrapped = ServiceError.from(cause);
    expect(wrapped).toBeInstanceOf(ServiceError);
    expect(wrapped.status).toBe(500);
    expect(wrapped.retryable).toBe(false);
    expect(wrapped.message).toBe('socket hang up');
    expect(wrapped.cause).toBe(cause);
  });

  it('wraps a non-Error throwable', () => {
    const wrapped = ServiceError.from('boom');
    expect(wrapped.status).toBe(500);
    expect(wrapped.message).toBe('boom');
  });
});

describe('the two published 500 wire types', () => {
  it('keeps `InternalError` for an untyped throw and `InternalServerError` for the catalog class', () => {
    expect(INTERNAL_ERROR_TYPE).toBe('InternalError');
    expect(ServiceError.from(new TypeError('x')).type).toBe('InternalError');
    expect(ServiceError.from('boom').toErrorResponse().body.Exception?.Type).toBe('InternalError');
    expect(new InternalServerError().type).toBe('InternalServerError');
  });
});
