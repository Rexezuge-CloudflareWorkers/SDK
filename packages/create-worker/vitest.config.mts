import { defineConfig } from 'vitest/config';

/**
 * The kit's own test gate; see `packages/runtime/vitest.config.mts` for why this
 * is hand-rolled rather than `defineUnitVitestConfig()`.
 */
export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    // Measured only under `test:coverage`; plain `test` never collects it.
    // Thresholds are the measured coverage, rounded down: a floor, not a target.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts', 'src/bin.ts'],
      reporter: ['text-summary'],
      thresholds: { statements: 95, branches: 96, functions: 94, lines: 98 },
    },
  },
});
