---
'@rexezuge/http': minor
'@rexezuge/shared': minor
---

HTTP app kernel (RFC 0001, Phase 2): the Hono + chanfana stack every family API worker hand-assembled.

**`@rexezuge/http/hono`** (new subpath; requires the optional peers `hono` and `chanfana`)

- `createApiApp<Env, Vars>(options)`: a chanfana `fromHono` app with a closed slot order — request id + logger, security headers, CORS (option), hardening, D1 bookmarks (structural port matched by `@rexezuge/d1`), `ip` rate limits, `beforeAuth` hooks, auth surfaces, identity rate limits (native `ratelimits` binding with the in-isolate limiter as fallback), `afterAuth` hooks, routes — plus `onError` / `notFound` in the `{Exception:{Type,Message}}` envelope and `/docs` (option).
- `FamilyVariables`: `AuthenticatedUserEmailAddress`, `AuthenticatedUserId`, `requestId`, `logger`.
- `FamilyRoute`: the converged chanfana route base. `handle()` is `@final` (refused at registration) and validates through the route's own schema; subclasses implement `handleRequest(input, c)`.
- `accessAuth({ teamDomain, policyAud, devBypass?, demo?, resolveUserId })` on top of `authenticateAccess` (`email_verified` always enforced) and `apiKeyAuth({ verify })`.
- `originGuard`, `contentTypeGuard`, `bodyLimitGuard`, `methodGuard`, `d1Bookmarks`, `rateLimitRule`, `createErrorHandler`.

**`@rexezuge/http`** (root barrel, still framework-free)

- `errorResponseFromUnknown` is the canonical name of the free mapper. `toErrorResponse` is a `@deprecated` alias, removed in 2.0 (codemod row included).
- `mapError(error, options)`: the framework-free decision table. The mapper now also covers zod / chanfana validation (400 naming the first issue), Hono `HTTPException`, raw `D1_` errors (masked `DatabaseError`), a retryable `DatabaseError` (503, previously 500) and a spent D1 daily allowance via the `dailyLimit` port (503 + `Retry-After`).
- `errorResponses` / `exceptionResponse`: OpenAPI schemas of the envelope for chanfana `responses:`.
- `checkOrigin`, `checkContentType`, `checkContentLength`, `checkMethod`, `requestOrigin`: request guards as `ServiceError | null`.

**`@rexezuge/shared`**

- `assertFinalMembers`, for `@final` bases outside `runtime` (runtime keeps its own copy: it is a zero-dependency layer).
