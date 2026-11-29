import { defineConfig } from 'vitest/config';

/**
 * The kit's own test gate — see `packages/runtime/vitest.config.mts` for why
 * this is hand-rolled rather than `defineUnitVitestConfig()`.
 *
 * Node, not workerd: the pieces worth testing here are the bucket store, the
 * client-IP derivation, the Retry-After arithmetic, and the header table — all
 * plain functions, and the `/hono` kernel is exercised through real Hono apps
 * via `app.request()` (hono and chanfana are devDependencies), which run in Node
 * as well — the Workers pool would buy nothing here.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // Measured only under `test:coverage`; plain `test` never collects it.
    // Thresholds are the coverage this package had when the gate landed,
    // rounded down — a floor that stops regressions, not a target.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts'],
      reporter: ['text-summary'],
      thresholds: { statements: 94, branches: 91, functions: 96, lines: 95 },
    },
  },
});
