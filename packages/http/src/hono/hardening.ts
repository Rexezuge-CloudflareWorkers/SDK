/**
 * The request-hardening middleware: the Hono form of `../requestGuards.ts`.
 *
 * Converged from `apps/api/src/middleware/HttpHardening.ts` (Mail-Bee, Mail-Meow,
 * Mail-Otter, Pigeongram), AWS-AccessBridge's `RequestGuards.ts`, Image-Host's
 * `csrfProtectionHandler` and Pigeongram's `session/origin.ts`. Each guard
 * **throws** its `ServiceError` rather than answering, so the rejection reaches
 * `app.onError` and leaves in the same envelope (and with the same security
 * headers and request id) as every other failure.
 */
import { bodyLimit } from 'hono/body-limit';
import type { MiddlewareHandler } from 'hono';
import { PayloadTooLargeError } from '@rexezuge/errors';
import {
  checkContentLength,
  checkContentType,
  checkMethod,
  checkOrigin,
  DEFAULT_ALLOWED_METHODS,
  DEFAULT_MAX_BODY_BYTES,
} from '../requestGuards.ts';
import { resolveFromEnv } from './types.ts';
import type { FromEnv } from './types.ts';

interface OriginPolicy<E> {
  /**
  The cookie-authenticated surfaces to guard. Defaults to `['/user/*']`.
  */
  paths?: readonly string[];
  /**
  Origins trusted besides the request's own (a Pages origin, a custom domain).
  */
  allowedOrigins?: FromEnv<E, readonly string[]>;
  /**
  Admit a mutation carrying neither `Origin` nor `Referer`. Off by default.
  */
  allowMissingOrigin?: boolean;
}

interface ContentTypePolicy {
  /**
  Where JSON mutations are enforced. Defaults to `['/user/*', '/api/*']`.
  */
  paths?: readonly string[];
  /**
  The accepted media types. Defaults to `['application/json']`; add `multipart/form-data` for uploads.
  */
  allowed?: readonly string[];
}

interface HardeningOptions<E> {
  /**
  The methods the app answers. Defaults to {@link DEFAULT_ALLOWED_METHODS}.
  */
  methods?: readonly string[];
  /**
  The request body ceiling in bytes, declared or streamed. Defaults to 1 MiB.
  */
  maxBodyBytes?: number;
  contentType?: ContentTypePolicy;
  origin?: OriginPolicy<E>;
}

function methodGuard(methods: readonly string[] = DEFAULT_ALLOWED_METHODS): MiddlewareHandler {
  return async (c, next): Promise<void> => {
    const rejection = checkMethod(c.req.method, methods);
    if (rejection) throw rejection;
    await next();
  };
}

/**
 * The declared-length check first (cheap, no read), then Hono's streaming cap
 * for a chunked body that declares nothing.
 */
function bodyLimitGuard(maxBytes: number = DEFAULT_MAX_BODY_BYTES): MiddlewareHandler {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0) {
    throw new Error(`Invalid maxBodyBytes: ${String(maxBytes)} (must be a positive integer)`);
  }
  const streamed = bodyLimit({
    maxSize: maxBytes,
    onError: (): never => {
      throw new PayloadTooLargeError();
    },
  });
  return async (c, next): Promise<Response | void> => {
    const rejection = checkContentLength(c.req.raw, maxBytes);
    if (rejection) throw rejection;
    return streamed(c, next);
  };
}

function contentTypeGuard(allowed?: readonly string[]): MiddlewareHandler {
  return async (c, next): Promise<void> => {
    const rejection = checkContentType(c.req.raw, allowed);
    if (rejection) throw rejection;
    await next();
  };
}

function originGuard<E extends object>(policy: OriginPolicy<E> = {}): MiddlewareHandler<{ Bindings: E }> {
  return async (c, next): Promise<void> => {
    const allowedOrigins = policy.allowedOrigins === undefined ? [] : resolveFromEnv(policy.allowedOrigins, c.env);
    const rejection = checkOrigin(c.req.raw, { allowedOrigins, allowMissingOrigin: policy.allowMissingOrigin });
    if (rejection) throw rejection;
    await next();
  };
}

export { bodyLimitGuard, contentTypeGuard, methodGuard, originGuard };
export type { ContentTypePolicy, HardeningOptions, OriginPolicy };
