/**
 * The deterministic ports, re-exported so a test imports every double from one
 * place. They live in `@rexezuge/shared` because production code takes the same
 * `Clock` / `IdGenerator` ports.
 */
export { FixedClock, FixedIdGenerator } from '@rexezuge/shared';
