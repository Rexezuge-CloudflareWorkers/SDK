import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * The kit's own test gate; see `packages/runtime/vitest.config.mts` for why this
 * is hand-rolled rather than `defineUnitVitestConfig()`.
 */
export default defineConfig({
  resolve: {
    // `@rexezuge/runtime`'s barrel extends the platform base classes; the package's own mock stands in.
    alias: { 'cloudflare:workers': fileURLToPath(new URL('src/cloudflare-workers.ts', import.meta.url)) },
  },
  test: {
    globals: true,
    environment: 'node',
    // Measured only under `test:coverage`; plain `test` never collects it.
    // Thresholds are the coverage this package had when the gate landed,
    // rounded down.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.test.ts'],
      reporter: ['text-summary'],
      thresholds: { statements: 100, branches: 98, functions: 98, lines: 100 },
    },
  },
});
