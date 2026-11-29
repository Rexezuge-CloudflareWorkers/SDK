/**
 * `@rexezuge/runtime/testing` — test seams, kept off the production barrel.
 *
 * The log level and the KV circuit breaker are module-global, so a suite that
 * touches either resets it between cases. Nothing here belongs in a request path.
 */

export { resetBreakerForTests } from './kv/index.ts';
export { resetLogLevelForTests } from './logger.ts';
