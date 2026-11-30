/**
 * Rate-limit rules: the native `ratelimits` binding where configured, the kit's
 * in-isolate limiter as the fallback (RFC 0001, backend conventions).
 *
 * Converged from the per-surface limiters in the four `HttpHardening.ts` copies
 * and AWS-AccessBridge's `rateLimitHandler` (native binding, IP-keyed, before
 * auth). The two disagreed about *when* a limiter runs, and both were right for
 * their surface — so a rule declares its key and the key decides the slot:
 *
 * - `key: 'ip'` runs **before** auth. It protects the auth step itself (a PAT
 *   lookup per request is a D1 spend an anonymous caller controls).
 * - `key: 'identity'` (the default) runs **after** auth, keyed on
 *   `AuthenticatedUserEmailAddress` (or, on a principal-less key surface,
 *   `AuthenticatedKeyId`). Installed before auth it would see no
 *   identity and put every operator behind one NAT in a shared bucket.
 */
import type { Context, MiddlewareHandler } from 'hono';
import { RateLimitedError } from '@rexezuge/errors';
import { clientIp, rateLimit } from '../rateLimit.ts';
import { sensitivePathMatcher } from '../securityHeaders.ts';
import type { PathMatcher } from '../securityHeaders.ts';
import type { RateLimitContext } from '../rateLimit.ts';
import { answerRejection } from './errorHandler.ts';

/**
The native `ratelimits` binding, structurally (Cloudflare's `RateLimit`).
*/
interface NativeRateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

interface RateLimitRule<E> {
  /**
  The Hono path pattern the rule guards (`'/user/*'`).
  */
  path: string;
  /**
   * Paths inside `path` this rule does not charge (a reserved namespace another rule owns). Same matcher
   * semantics as `sensitivePaths`; the other rules and the guards still apply to them.
   */
  exclude?: readonly PathMatcher[];
  /**
  The bucket namespace; two rules never share one.
  */
  keyPrefix: string;
  /**
  The in-isolate window. Mirror the binding's `period` when one is configured.
  */
  windowMs: number;
  /**
  The in-isolate budget, or a per-request resolver (`env` is not known at construction).
  */
  max: number | ((c: RateLimitContext) => number);
  /**
  What the bucket is keyed on, and therefore which slot the rule runs in.
  */
  key?: 'identity' | 'ip';
  /**
  The native binding, when configured. Absent → the in-isolate limiter answers.
  */
  binding?: (env: E) => NativeRateLimiter | undefined;
}

/**
 * The 429, answered through the error boundary like every other rejection, so the app's per-path error shapes
 * and header hook apply to it. The wording and `Retry-After` are unchanged.
 */
function throttledResponse(c: Context, retryAfter: number): Response {
  const response = answerRejection(c, new RateLimitedError(`Too many requests. Retry after ${retryAfter}s.`));
  response.headers.set('Retry-After', String(retryAfter));
  return response;
}

/**
 * One rule's middleware. A native limiter that throws **fails open**, like the
 * in-isolate limiter: a broken limiter must not become an outage.
 */
function rateLimitRule<E extends object>(rule: RateLimitRule<E>): MiddlewareHandler<{ Bindings: E }> {
  const fallback = rateLimit({
    windowMs: rule.windowMs,
    max: rule.max,
    keyPrefix: rule.keyPrefix,
    onThrottled: (retryAfter, c) => throttledResponse(c as unknown as Context, retryAfter),
  });
  const retryAfter = Math.max(1, Math.ceil(rule.windowMs / 1000));
  const excluded = rule.exclude === undefined || rule.exclude.length === 0 ? null : sensitivePathMatcher(...rule.exclude);
  return async (c, next): Promise<Response | void> => {
    if (excluded?.(c.req.path)) return next();
    const native = rule.binding?.(c.env);
    if (!native) return fallback(c, next);

    // A user's address, else a verified key's id (a principal-less key surface), else the client address.
    const keyId = c.get('AuthenticatedKeyId' as never) as string | undefined;
    const identity =
      rule.key === 'ip'
        ? undefined
        : ((c.get('AuthenticatedUserEmailAddress' as never) as string | undefined) ?? (keyId === undefined ? undefined : `key:${keyId}`));
    const key = `${rule.keyPrefix}:${identity ?? `ip:${clientIp((name) => c.req.header(name))}`}`;
    let allowed = true;
    try {
      allowed = (await native.limit({ key })).success;
    } catch {
      allowed = true;
    }
    if (!allowed) return throttledResponse(c, retryAfter);
    await next();
  };
}

export { rateLimitRule };
export type { NativeRateLimiter, RateLimitRule };
