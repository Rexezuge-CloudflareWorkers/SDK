import { resetRateLimitForTests } from '@rexezuge/http/testing';
import { resetBreakerForTests, resetLogLevelForTests } from '@rexezuge/runtime/testing';

/**
 * Reset every module-level singleton the kit keeps: the rate limiter's buckets,
 * the KV circuit breaker and the cached log level. Call from `beforeEach` in a
 * suite that drives `createApiApp`, `KvCache` or the logger.
 */
export function resetAllForTests(): void {
  resetRateLimitForTests();
  resetBreakerForTests();
  resetLogLevelForTests();
}
