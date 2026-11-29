/**
 * The first middleware: a correlation id and a request-scoped logger.
 *
 * The id is minted here rather than read from the client: an incoming
 * `X-Request-Id` is caller-controlled, and a log line keyed on it lets a caller
 * splice their requests into someone else's trace. A repo that sits behind a
 * proxy it trusts supplies `requestId` and reads the header itself.
 */
import type { Context, MiddlewareHandler } from 'hono';
import type { FamilyEnv, HttpLogger } from './types.ts';

const REQUEST_ID_HEADER = 'X-Request-Id';

interface RequestContextOptions<E extends object> {
  /**
  Mint this request's id. Defaults to `crypto.randomUUID()`.
  */
  requestId?: (request: Request) => string;
  /**
   * Build the request-scoped logger. Pass `@rexezuge/runtime`'s `createLogger`:
   * `logger: (env) => createLogger('api', 'Owner/Repo', env)`. Defaults to a
   * console logger prefixed with the request id.
   */
  logger?: (env: E, requestId: string) => HttpLogger;
}

function consoleLogger(requestId: string): HttpLogger {
  const prefix = `[${requestId}]`;
  return {
    debug: (...args: unknown[]): void => console.debug(prefix, ...args),
    info: (...args: unknown[]): void => console.info(prefix, ...args),
    warn: (...args: unknown[]): void => console.warn(prefix, ...args),
    error: (...args: unknown[]): void => console.error(prefix, ...args),
  };
}

function requestContext<E extends object, V extends object>(options: RequestContextOptions<E> = {}): MiddlewareHandler<FamilyEnv<E, V>> {
  return async (context, next): Promise<void> => {
    // Narrowed to the kit's own variables: the caller's `V` cannot redeclare them.
    const c = context as unknown as Context<FamilyEnv<E>>;
    const id = options.requestId?.(c.req.raw) ?? crypto.randomUUID();
    c.set('requestId', id);
    c.set('logger', options.logger?.(c.env, id) ?? consoleLogger(id));
    await next();
    try {
      c.res.headers.set(REQUEST_ID_HEADER, id);
    } catch {
      // An immutable response (a pass-through `fetch`) keeps its own headers.
    }
  };
}

export { consoleLogger, requestContext, REQUEST_ID_HEADER };
export type { RequestContextOptions };
