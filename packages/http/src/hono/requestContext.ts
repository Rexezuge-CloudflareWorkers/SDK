/**
 * The first middleware: a correlation id and a request-scoped logger.
 *
 * The id is minted here rather than read from the client: an incoming
 * `X-Request-Id` is caller-controlled, and a log line keyed on it lets a caller
 * splice their requests into someone else's trace. A repo that sits behind a
 * proxy it trusts supplies `requestId` and reads the header itself.
 */
import type { Context, MiddlewareHandler } from 'hono';
import { createLogRedactor } from '@rexezuge/shared';
import type { LogRedactorOptions } from '@rexezuge/shared';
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
   * redacting console logger prefixed with the request id.
   */
  logger?: ((env: E, requestId: string) => HttpLogger) | DefaultLoggerOptions;
}

/**
 * Options for the default console logger, in place of a `logger` factory. `redaction` adds key names and patterns, or
 * selects `{ mode: 'strict' }`, the allowlist for an API that relays user content: every object argument becomes
 * `[redacted object]` and an `Error` becomes `[Name]`. The redaction itself is never optional.
 */
interface DefaultLoggerOptions {
  redaction?: LogRedactorOptions;
}

/**
 * The shared log redactor (`@rexezuge/shared`): the same key and value-pattern rules as `@rexezuge/runtime`'s
 * `redactingSink`, so the default logger cannot put a token, cookie or credential in the log tail either.
 */
const defaultRedactor = createLogRedactor();

type Level = 'debug' | 'info' | 'warn' | 'error';

const LEVEL_RANK: Record<Level, number> = { debug: 0, info: 1, warn: 2, error: 3 };

/**
 * The floor for the default logger, resolved exactly as `@rexezuge/runtime`'s `createLogger` does (minus its process-wide
 * `setLogLevel`, which this package cannot see): `env.LOG_LEVEL`, then `process.env.LOG_LEVEL`, then `info`; an unknown
 * value is `info`. Read per request because the app is built once, with no `env`; the request's `env` is what carries it.
 */
function resolveFloor(env: unknown): number {
  const injected = env !== null && typeof env === 'object' ? (env as Record<string, unknown>)['LOG_LEVEL'] : undefined;
  const fromProcess = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.LOG_LEVEL;
  const level = injected ?? fromProcess ?? 'info';
  return typeof level === 'string' && Object.hasOwn(LEVEL_RANK, level) ? LEVEL_RANK[level as Level] : LEVEL_RANK.info;
}

/**
 * The default request logger: console, prefixed with the request id, every argument redacted, floored at `LOG_LEVEL`
 * from `env` (default `info`). There is no raw mode
 * here; an app that wants its own sink passes `logger` (`createLogger(...)` from `@rexezuge/runtime` is the usual one).
 */
function consoleLogger(requestId: string, options: DefaultLoggerOptions = {}, env?: unknown): HttpLogger {
  const redactor = options.redaction === undefined ? defaultRedactor : createLogRedactor(options.redaction);
  const prefix = `[${requestId}]`;
  // Re-read per emit, like `createLogger`, so a level installed after construction still applies.
  const emit =
    (level: Level, write: (...args: unknown[]) => void) =>
    (...args: unknown[]): void => {
      if (LEVEL_RANK[level] >= resolveFloor(env)) write(prefix, ...redactor.redactArgs(args));
    };
  return {
    debug: emit('debug', (...a) => console.debug(...a)),
    info: emit('info', (...a) => console.info(...a)),
    warn: emit('warn', (...a) => console.warn(...a)),
    error: emit('error', (...a) => console.error(...a)),
  };
}

function requestContext<E extends object, V extends object>(options: RequestContextOptions<E> = {}): MiddlewareHandler<FamilyEnv<E, V>> {
  const factory = typeof options.logger === 'function' ? options.logger : undefined;
  // Built once: the options are validated at construction (a bad strict combination throws here, not per request).
  const redaction = typeof options.logger === 'object' ? options.logger.redaction : undefined;
  if (redaction !== undefined) createLogRedactor(redaction);
  return async (context, next): Promise<void> => {
    // Narrowed to the kit's own variables: the caller's `V` cannot redeclare them.
    const c = context as unknown as Context<FamilyEnv<E>>;
    const id = options.requestId?.(c.req.raw) ?? crypto.randomUUID();
    c.set('requestId', id);
    c.set('logger', factory?.(c.env, id) ?? consoleLogger(id, redaction === undefined ? {} : { redaction }, c.env));
    await next();
    try {
      c.res.headers.set(REQUEST_ID_HEADER, id);
    } catch {
      // An immutable response (a pass-through `fetch`) keeps its own headers.
    }
  };
}

export { consoleLogger, requestContext, REQUEST_ID_HEADER };
export type { DefaultLoggerOptions, RequestContextOptions };
