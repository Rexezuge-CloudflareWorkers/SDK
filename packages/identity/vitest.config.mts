import { defineConfig } from 'vitest/config';

/**
 * The kit's own test gate — globals on, so describe/it/expect/vi are ambient
 * exactly as they are under each consumer repo's vitest.config.mts. See the
 * identical file in @rexezuge/runtime and @rexezuge/tooling for the reasoning.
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
      thresholds: { statements: 81, branches: 71, functions: 85, lines: 84 },
    },
  },
});
