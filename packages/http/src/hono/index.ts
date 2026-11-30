/**
 * `@rexezuge/http/hono` — the Hono + chanfana app kernel.
 *
 * Everything in `@rexezuge/http` that imports `hono` or `chanfana` lives here,
 * so the root barrel stays framework-free. `hono` and `chanfana` are optional
 * peers of the package and **required** by a repo that imports this subpath.
 *
 * | Export                          | Replaces                                                                 |
 * | ------------------------------- | ------------------------------------------------------------------------ |
 * | `createApiApp`                  | each API worker's hand-assembled constructor stack                       |
 * | `FamilyRoute`                   | the seven `endpoints/IBaseRoute.ts` copies                               |
 * | `accessAuth` / `apiKeyAuth`     | `MiddlewareHandlers.userAuthentication()` and the PAT/API-key middleware |
 * | `originGuard`, `contentTypeGuard`, `bodyLimitGuard`, `methodGuard` | `HttpHardening.ts` ×4, `RequestGuards.ts`, Image-Host's CSRF guard |
 * | `d1Bookmarks`                   | the `onRequest` D1-session blocks                                        |
 * | `createErrorHandler`            | the hand-built `{Exception}` envelopes and Hono's text 500               |
 * | `registerContract`, `routeFromEndpoint` | a route class + hand-copied `apps/web/src/types.ts` per endpoint  |
 */
export { createApiApp } from './createApiApp.ts';
export type { ApiApp, ApiAppOptions, AppHook, CorsOptions, DocsOptions, RawRoutes } from './createApiApp.ts';

export { DOCS_CONTENT_SECURITY_POLICY } from './docs.ts';

export { FamilyRoute } from './FamilyRoute.ts';
export type { MaybePromise, RouteResult } from './FamilyRoute.ts';

export { registerContract, routeFromEndpoint, schemaFromEndpoint } from './contracts.ts';
export type { ContractHandlers, EndpointHandler, EndpointRoute } from './contracts.ts';

export { DEFAULT_SECURITY_SCHEMES } from './securitySchemes.ts';
export type { DocsSecurity, SecurityScheme, SurfaceSchemes } from './securitySchemes.ts';

export { accessAuth, apiKeyAuth, authenticatedKeyId } from './auth.ts';
export type { AccessAuthMiddlewareOptions, ApiKeyAuthOptions, ApiKeyPrincipal, ApiPrincipal, ResolvedUser } from './auth.ts';

export { bodyLimitGuard, contentTypeGuard, methodGuard, originGuard } from './hardening.ts';
export type { BodyLimitPolicy, ContentTypePolicy, HardeningOptions, OriginPolicy } from './hardening.ts';
export { ANY_CONTENT_TYPE } from './contentTypePaths.ts';
export type { ContentTypePathRule } from './contentTypePaths.ts';

export { d1Bookmarks } from './bookmarks.ts';
export type { BookmarkPort, BookmarkSession, BookmarkSource, D1BookmarkOptions } from './bookmarks.ts';

export { rateLimitRule } from './rateLimits.ts';
export type { NativeRateLimiter, RateLimitRule } from './rateLimits.ts';

export { createErrorHandler, createNotFoundHandler, respondWithError } from './errorHandler.ts';
export type { ErrorRequestContext } from './errorContext.ts';
export type { ErrorBoundaryOptions, ErrorShape, ShapedError, UnhandledContext } from './errorHandler.ts';

export { consoleLogger, requestContext, REQUEST_ID_HEADER } from './requestContext.ts';
export type { DefaultLoggerOptions, RequestContextOptions } from './requestContext.ts';

export type { FamilyContext, FamilyEnv, FamilyMiddleware, FamilyVariables, FromEnv, HttpLogger } from './types.ts';
