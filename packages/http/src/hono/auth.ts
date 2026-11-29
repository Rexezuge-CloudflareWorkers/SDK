/**
 * The two authenticated surfaces, as Hono middleware.
 *
 * - `accessAuth` for `/user/*`: Cloudflare Access, through the kit's
 *   `authenticateAccess` — resolution order, the single 401 message and the
 *   `email_verified` refusal are the kit's and not options. Replaces the
 *   `MiddlewareHandlers.userAuthentication()` copies (Mail-Bee, Mail-Meow,
 *   Mail-Otter, Durable-DAV, Edge-Git, Image-Host, AWS-AccessBridge).
 * - `apiKeyAuth` for `/api/*`: PATs, HMAC signatures and path keys are
 *   app-specific, so verification is a **port**. The kit owns what happens
 *   around it: an absent principal is a 401, and the principal lands on the
 *   same two variables `accessAuth` sets, so downstream code (and the
 *   identity-keyed rate limiter) never asks which surface it is on.
 *
 * Both **throw** on failure, so the rejection leaves through `app.onError` in
 * the family envelope with the security headers and request id attached.
 */
import type { Context, MiddlewareHandler } from 'hono';
import { UnauthorizedError } from '@rexezuge/errors';
import { authenticateAccess } from '../accessAuth.ts';
import type { AccessBinding, AccessJwtVerifier } from '../accessAuth.ts';
import { resolveFromEnv } from './types.ts';
import type { FamilyEnv, FromEnv } from './types.ts';

/**
 * The account an address resolved to. A bare string is the id; an object may
 * also carry the account's **current** address, which wins over the sign-in one
 * (identity convergence: an account outlives the address it was created with).
 */
type ResolvedUser = string | { id: string; email?: string };

interface AccessAuthMiddlewareOptions<E extends object, V extends object> {
  /**
  `https://<team>.cloudflareaccess.com`. Usually `(env) => env.TEAM_DOMAIN`.
  */
  teamDomain: FromEnv<E, string | undefined>;
  /**
  The Access application's audience tag. Usually `(env) => env.POLICY_AUD`.
  */
  policyAud: FromEnv<E, string | undefined>;
  /**
  The `ACCESS` binding. Defaults to `env.ACCESS`; its absence is a 401, never an open door.
  */
  binding?: (env: E) => AccessBinding | undefined;
  /**
   * The development bypass. `allowed` is an **allow-list** decision (derive it
   * from an explicit var, never from `environment !== 'production'`); it also
   * gates `demo`.
   */
  devBypass?: FromEnv<E, { allowed: boolean; email?: string }>;
  /**
  The demo user, honoured only while `devBypass.allowed`.
  */
  demo?: FromEnv<E, { enabled: boolean; email?: string }>;
  /**
  Map the verified address to the account (`UserIdentityService.resolveAccountId`, an upsert, …).
  */
  resolveUserId(email: string, c: Context<FamilyEnv<E, V>>): Promise<ResolvedUser>;
  /**
  JWT verification seam for tests. The default (`jose`) refuses `email_verified: false`.
  */
  verifier?: AccessJwtVerifier;
}

function publish(c: Context<FamilyEnv<object, object>>, resolved: ResolvedUser, signInEmail: string): void {
  const id = typeof resolved === 'string' ? resolved : resolved.id;
  if (id.trim() === '') throw new UnauthorizedError('Cloudflare Access authentication failed.');
  const email = typeof resolved === 'string' ? signInEmail : (resolved.email ?? signInEmail);
  c.set('AuthenticatedUserId', id);
  c.set('AuthenticatedUserEmailAddress', email.trim().toLowerCase());
}

function accessAuth<E extends object, V extends object = object>(
  options: AccessAuthMiddlewareOptions<E, V>,
): MiddlewareHandler<FamilyEnv<E, V>> {
  return async (c, next): Promise<void> => {
    const bypass = options.devBypass === undefined ? undefined : resolveFromEnv(options.devBypass, c.env);
    const demo = options.demo === undefined ? undefined : resolveFromEnv(options.demo, c.env);
    const binding = options.binding ? options.binding(c.env) : (c.env as { ACCESS?: AccessBinding }).ACCESS;
    const email = await authenticateAccess(c.req.raw, binding, {
      bypassAllowed: bypass?.allowed === true,
      devAuthEmail: bypass?.email ?? null,
      isDemoMode: demo?.enabled === true,
      demoUserEmail: demo?.email ?? null,
      teamDomain: resolveFromEnv(options.teamDomain, c.env) ?? null,
      policyAud: resolveFromEnv(options.policyAud, c.env) ?? null,
      verifier: options.verifier,
    });
    publish(c as unknown as Context<FamilyEnv<object, object>>, await options.resolveUserId(email, c), email);
    await next();
  };
}

/**
What an API credential authenticates as.
*/
interface ApiPrincipal {
  userId: string;
  email: string;
}

interface ApiKeyAuthOptions<E extends object, V extends object> {
  /**
   * Verify the request's credential (PAT header, HMAC signature, path key).
   * `null` means "no valid credential" and answers 401; a thrown `ServiceError`
   * (403, 429) answers itself.
   */
  verify(c: Context<FamilyEnv<E, V>>): Promise<ApiPrincipal | null>;
  /**
  The 401 message. Defaults to a fixed sentence that says nothing about why.
  */
  message?: string;
}

function apiKeyAuth<E extends object, V extends object = object>(options: ApiKeyAuthOptions<E, V>): MiddlewareHandler<FamilyEnv<E, V>> {
  return async (c, next): Promise<void> => {
    const principal = await options.verify(c);
    if (principal === null) throw new UnauthorizedError(options.message ?? 'A valid API credential is required.');
    publish(c as unknown as Context<FamilyEnv<object, object>>, { id: principal.userId, email: principal.email }, principal.email);
    await next();
  };
}

export { accessAuth, apiKeyAuth };
export type { AccessAuthMiddlewareOptions, ApiKeyAuthOptions, ApiPrincipal, ResolvedUser };
