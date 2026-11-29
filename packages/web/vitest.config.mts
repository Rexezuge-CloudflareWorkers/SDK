import { defineConfig } from 'vitest/config';

/**
 * The kit's own test gate — see `packages/runtime/vitest.config.mts` for why
 * this is hand-rolled rather than `defineUnitVitestConfig()`: globals on, so
 * describe/it/expect/vi are ambient exactly as they are under each consumer
 * repo's vitest.config.mts.
 *
 * The environment stays `node`: the suites that render a component opt into
 * jsdom per file with a `// @vitest-environment jsdom` pragma, so the pure
 * modules (api, theme, utils) never pay for a DOM they do not touch.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // jsdom suites on a loaded 1 GB runner can exceed the 5 s default; a slow pass must not read as a failure.
    testTimeout: 15_000,
    // Measured only under `test:coverage`; plain `test` never collects it.
    // Thresholds are the coverage this package had when the gate landed,
    // rounded down — a floor that stops regressions, not a target.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}'],
      reporter: ['text-summary'],
      thresholds: { statements: 97, branches: 93, functions: 96, lines: 97 },
    },
  },
});
