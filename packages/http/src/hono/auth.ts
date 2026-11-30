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
 *   identity-keyed rate limiter) never asks which surface it is on. A key that
 *   stands for no user (a path key) returns a key principal instead and
 *   publishes `AuthenticatedKeyId` only.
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
What an API credential authenticates as when it stands for a **person**: an account id and an address.
*/
interface ApiPrincipal {
  userId: string;
  email: string;
}

/**
 * What an API credential authenticates as when it stands for a **key or an application**, with no user behind it
 * (a path key in a webhook URL, a service token). Publishes `AuthenticatedKeyId` (and `AuthenticatedApplicationId`)
 * and deliberately **not** `AuthenticatedUserId` / `AuthenticatedUserEmailAddress`: inventing a user for a key is how
 * a key's actions end up attributed to someone who never acted.
 */
interface ApiKeyPrincipal {
  /**
  A stable, non-secret identifier of the verified key (its id or a digest prefix, never the key itself).
  */
  keyId: string;
  /**
  The application the key belongs to, when the key has one.
  */
  applicationId?: string;
}

/**
 * The longest key / application id the kit publishes. An id is a lookup handle; anything longer is a verifier bug
 * or the secret itself, and the identity rate limiter keys a bucket on it.
 */
const MAX_PRINCIPAL_ID_LENGTH = 256;

interface ApiKeyAuthOptions<E extends object, V extends object> {
  /**
   * Verify the request's credential (PAT header, HMAC signature, path key).
   * `null` means "no valid credential" and answers 401; a thrown `ServiceError`
   * (403, 429) answers itself. Return an {@link ApiPrincipal} for a key that stands for a person, or an
   * {@link ApiKeyPrincipal} for a key with no user (the principal-less mode): only `AuthenticatedKeyId` is
   * published then. A blank or oversized id is a 401, never an anonymous pass.
   */
  verify(c: Context<FamilyEnv<E, V>>): Promise<ApiPrincipal | ApiKeyPrincipal | null>;
  /**
  The 401 message. Defaults to a fixed sentence that says nothing about why.
  */
  message?: string;
}

function isIdentifier(value: unknown): value is string {
  return typeof value === 'string' && value.trim() !== '' && value.length <= MAX_PRINCIPAL_ID_LENGTH;
}

/**
 * Fail closed: the handler runs only after `verify` produced a well-formed principal. `null`, a principal with a
 * blank id, or an object that is neither shape all answer 401 and publish nothing.
 */
function apiKeyAuth<E extends object, V extends object = object>(options: ApiKeyAuthOptions<E, V>): MiddlewareHandler<FamilyEnv<E, V>> {
  return async (c, next): Promise<void> => {
    const principal = await options.verify(c);
    const rejection = new UnauthorizedError(options.message ?? 'A valid API credential is required.');
    if (principal === null || typeof principal !== 'object') throw rejection;
    if ('keyId' in principal) {
      if (!isIdentifier(principal.keyId) || (principal.applicationId !== undefined && !isIdentifier(principal.applicationId)))
        throw rejection;
      const loose = c as unknown as Context<FamilyEnv<object, object>>;
      loose.set('AuthenticatedKeyId', principal.keyId);
      if (principal.applicationId !== undefined) loose.set('AuthenticatedApplicationId', principal.applicationId);
    } else {
      if (!isIdentifier(principal.userId)) throw rejection;
      publish(c as unknown as Context<FamilyEnv<object, object>>, { id: principal.userId, email: principal.email }, principal.email);
    }
    await next();
  };
}

/**
 * The verified key id of the request, or `null` when the surface was not a key surface (or authenticated a person).
 * Read it in a handler instead of casting `c.get`.
 */
function authenticatedKeyId<E extends object, V extends object>(c: Context<FamilyEnv<E, V>>): string | null {
  return (c as unknown as Context<FamilyEnv<object, object>>).get('AuthenticatedKeyId') ?? null;
}

export { accessAuth, apiKeyAuth, authenticatedKeyId, MAX_PRINCIPAL_ID_LENGTH };
export type { AccessAuthMiddlewareOptions, ApiKeyAuthOptions, ApiKeyPrincipal, ApiPrincipal, ResolvedUser };
