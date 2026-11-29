/**
 * `@rexezuge/http/testing` — test seams, kept off the production barrel.
 *
 * The limiter state these reach is module-global, so a suite that exercises
 * `rateLimit` resets it between cases. Nothing here belongs in a request path.
 */

export { getRateLimitBucketCountForTests, resetRateLimitForTests } from './rateLimit.ts';
