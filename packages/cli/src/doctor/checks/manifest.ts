import type { Check } from '../types.ts';

export const manifestChecks: readonly Check[] = [
  {
    id: 'manifest.valid',
    severity: 'error',
    title: '.rexezuge.jsonc is present and valid',
    message: 'The family manifest is missing or invalid.',
    fix: 'Create .rexezuge.jsonc (name, scope, features, layers, quality) and validate it against the tooling schema.',
    autoFixable: false,
    run: (repo) => {
      if (repo.manifestError !== null) return { ok: false, details: [repo.manifestError] };
      return repo.manifest === null ? { ok: false, details: ['.rexezuge.jsonc not found'] } : { ok: true };
    },
  },
];
