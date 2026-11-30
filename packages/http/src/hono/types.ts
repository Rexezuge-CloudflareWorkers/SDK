/**
 * The typed Hono context every family API shares.
 *
 * Converged from the `Variables` blocks the workers redeclare — 40-odd
 * `Hono<{ Bindings: Env; Variables: { AuthenticatedUserEmailAddress: string } }>`
 * aliases across Edge-Git, Durable-DAV, Mail-Bee, Mail-Meow, Mail-Otter,
 * AWS-AccessBridge and Image-Host, half of which also carry `AuthenticatedUserId`
 * (some as `?:`, which made every read a narrowing).
 */
import type { Context, MiddlewareHandler } from 'hono';

/**
 * The logger port. `@rexezuge/runtime`'s `Logger` (from `createLogger`)
 * satisfies it structurally; `http` does not import `runtime`.
 *
 * Kit middleware only ever passes it **static** messages and plain fields
 * (`type`, `status`, `requestId`), never a caught value — log redaction is an
 * invariant, not an option.
 */
interface HttpLogger {
  debug(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

/**
 * What the kit's middleware publishes on the context.
 *
 * `AuthenticatedUserEmailAddress` and `AuthenticatedUserId` are set by
 * `accessAuth` / `apiKeyAuth` on the surfaces they guard and are **only
 * meaningful there**: declared non-optional so an authenticated handler reads
 * them without narrowing, exactly as every consumer declared them. A public
 * route never reads them.
 */
interface FamilyVariables {
  /**
  The sign-in address, lowercased. Display, logging and the rate-limit key.
  */
  AuthenticatedUserEmailAddress: string;
  /**
  The stable account key — the only value that should identify a user.
  */
  AuthenticatedUserId: string;
  /**
  This request's correlation id, also sent back as `X-Request-Id`.
  */
  requestId: string;
  /**
  The request-scoped logger.
  */
  logger: HttpLogger;
  /**
   * The verified key's id, set by `apiKeyAuth` when `verify` returned a key principal (no user behind the key).
   * Absent on a user surface. Never the key itself.
   */
  AuthenticatedKeyId?: string;
  /**
  The application the verified key belongs to, when the verifier named one.
  */
  AuthenticatedApplicationId?: string;
  /**
  The per-request CSP script nonce, present only when `securityHeaders.scriptNonce` is on.
  */
  cspNonce?: string;
}

/**
 * The Hono `Env` of a family app: your bindings, the kit's variables, and any
 * variables your own middleware adds.
 */
type FamilyEnv<E extends object = object, V extends object = object> = {
  Bindings: E;
  Variables: FamilyVariables & V;
};

type FamilyContext<E extends object = object, V extends object = object> = Context<FamilyEnv<E, V>>;

type FamilyMiddleware<E extends object = object, V extends object = object> = MiddlewareHandler<FamilyEnv<E, V>>;

/**
A value fixed at construction, or resolved from the request's bindings.
*/
type FromEnv<E, T> = T | ((env: E) => T);

function resolveFromEnv<E, T>(value: FromEnv<E, T>, env: E): T {
  return typeof value === 'function' ? (value as (env: E) => T)(env) : value;
}

export { resolveFromEnv };
export type { FamilyContext, FamilyEnv, FamilyMiddleware, FamilyVariables, FromEnv, HttpLogger };
