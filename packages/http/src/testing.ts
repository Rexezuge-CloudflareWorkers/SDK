/**
 * `@rexezuge/http/testing` — test seams, kept off the production barrel.
 *
 * Each limiter owns its own buckets (per app instance); these reach every limiter
 * through a module-global registry, so a suite that exercises `rateLimit` resets
 * them between cases. Nothing here belongs in a request path.
 */

export { getRateLimitBucketCountForTests, resetRateLimitForTests } from './rateLimit.ts';
