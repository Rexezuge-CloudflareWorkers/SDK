import { defineConfig } from 'vitest/config';

/**
 * The kit's own test gate — see `packages/runtime/vitest.config.mts` for why
 * this is hand-rolled rather than `defineUnitVitestConfig()`.
 *
 * Node, not workerd: the pieces worth testing here are the bucket store, the
 * client-IP derivation, the Retry-After arithmetic, and the header table — all
 * plain functions. The Hono context is a structural type this package accepts
 * rather than constructs, so a `Context` double is enough and the Workers pool
 * would buy nothing here.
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
      thresholds: { statements: 87, branches: 82, functions: 89, lines: 87 },
    },
  },
});
