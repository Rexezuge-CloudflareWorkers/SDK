/**
 * `@rexezuge/http` — the family's HTTP layer.
 *
 * ## Why this package exists
 *
 * Eight other packages in the kit are framework-free on purpose, and that is
 * what lets a repo adopt `shared` / `errors` / `runtime` without adopting a web
 * framework. The rate limiter, the security headers, the route bases and the
 * Access auth service cannot be framework-free: they are Hono- and
 * chanfana-shaped, and four repos shipped four copies of each while the kit's
 * zero-dependency rule silently prevented the fix.
 *
 * So this is the one package that breaks the rule, deliberately — and only in its
 * `/hono` subpath. It is also the only one a repo can choose to skip: nothing in
 * the other eight imports it.
 *
 * ## What converged here
 *
 * | Module            | From                                                                  |
 * | ----------------- | --------------------------------------------------------------------- |
 * | `rateLimit`       | Edge-Sonic's — the copy that fixed the per-request sweep, the resolver `max`, and the `Retry-After` header |
 * | `securityHeaders` | Four byte-identical copies, with the `no-store` predicate made a **required** argument |
 * | `accessAuth`      | Edge-Sonic's — the copy that replaced a `ctx.access` branch that could never execute |
 * | `ErrorMapper`     | Edge-Sonic's — split by surface, not by convenience                    |
 * | `routeBase`       | All three incompatible shapes, with their shared parts converged       |
 * | `requestGuards`   | HttpHardening ×4, AWS `RequestGuards`, Image-Host's CSRF guard, Pigeongram's origin check |
 * | `openApiErrors`   | AWS-AccessBridge's `exceptionResponses`                                |
 *
 * ## Two entry points
 *
 * This root barrel is **framework-free**: structural context types only, no
 * `hono` or `chanfana` import, so a bare-`Request` dispatcher (a Durable Object,
 * Pigeongram's route table) can take it. Everything that imports `hono` or
 * `chanfana` — `createApiApp`, `FamilyRoute`, the auth and hardening middleware —
 * lives at `@rexezuge/http/hono`, and those two optional peers are required only
 * by a repo that imports that subpath.
 *
 * ## The null rule
 *
 * `null` means absent, `undefined` means not supplied — see the kit's `AGENTS.md`.
 * The middleware in this package takes *structural* context types rather than
 * Hono's `Context<…>`, which keeps a `Request`-dispatching surface and a test
 * double usable without a framework import.
 */

import {
  getRateLimitBucketCountForTests as getRateLimitBucketCountForTestsSeam,
  resetRateLimitForTests as resetRateLimitForTestsSeam,
} from './testing.ts';

export { clientIp, MAX_BUCKETS, rateLimit } from './rateLimit.ts';
export type { RateLimitContext, RateLimitHandler, RateLimitOptions } from './rateLimit.ts';

export { readRequestBody, requestBodyStream } from './requestBody.ts';
export type { ReadRequestBodyOptions, RequestBodyEncoding } from './requestBody.ts';

export { assertCorpPathsAreNotSensitive } from './corp.ts';
export { assertNarrowContentSecurityPolicy, assertPathRulesAreNotSensitive, assertSecurityHeaderPathRules } from './pathHeaders.ts';
export type { NarrowReferrerPolicy, SecurityHeaderPathRule } from './pathHeaders.ts';
export type { CrossOriginResourcePolicyOptions, CrossOriginResourcePolicyValue } from './corp.ts';

export {
  applySecurityHeaders,
  buildContentSecurityPolicy,
  inlineScriptHashes,
  securityHeaders,
  sensitivePaths,
  sensitivePathMatcher,
  pathMatcher,
  CONTENT_SECURITY_POLICY,
  SECURITY_HEADERS,
  STRICT_TRANSPORT_SECURITY,
} from './securityHeaders.ts';
export { ERROR_DOCUMENT_TYPES, ErrorDocument, errorDocument, escapeXml } from './errorDocument.ts';
export type { ErrorDocumentType } from './errorDocument.ts';
export type { HeaderContext, PathMatcher, SecurityHeadersOptions, SensitivePath } from './securityHeaders.ts';

export { AccessAuthError, authenticateAccess, identityFromBinding, verifyAccessJwt } from './accessAuth.ts';
export type { AccessAuthOptions, AccessBinding, AccessIdentity, AccessJwtVerifier } from './accessAuth.ts';

export {
  errorBody,
  errorResponseFromUnknown,
  mapError,
  toErrorResponse,
  toServiceError,
  DAILY_LIMIT_MESSAGE_MAX,
  INTERNAL_SERVER_MESSAGE,
} from './ErrorMapper.ts';
export type { DailyLimitDetector, ErrorMapperOptions, MappedError } from './ErrorMapper.ts';

export { errorResponses, exceptionResponse } from './openApiErrors.ts';
export type { ExceptionResponse, ExceptionSchema, ExceptionSchemaOptions } from './openApiErrors.ts';

export {
  MethodGuardError,
  checkContentLength,
  checkContentType,
  checkMethod,
  checkOrigin,
  isMutatingMethod,
  isWebSocketUpgrade,
  requestOrigin,
  DEFAULT_ALLOWED_METHODS,
  DEFAULT_MAX_BODY_BYTES,
} from './requestGuards.ts';
export type { OriginGuardOptions } from './requestGuards.ts';

export { BaseRoute, createRouteHandler } from './routeBase.ts';
export type { RouteContext, RouteHandler, RouteHandlerOptions } from './routeBase.ts';

// Test seams, re-exported from the root barrel only for compatibility. Bound as
// consts rather than re-export specifiers so the @deprecated tag reaches callers.

/**
 * @deprecated Import from '@rexezuge/http/testing'. Removed in 2.0.
 */
export const resetRateLimitForTests: typeof resetRateLimitForTestsSeam = resetRateLimitForTestsSeam;
/**
 * @deprecated Import from '@rexezuge/http/testing'. Removed in 2.0.
 */
export const getRateLimitBucketCountForTests: typeof getRateLimitBucketCountForTestsSeam = getRateLimitBucketCountForTestsSeam;
