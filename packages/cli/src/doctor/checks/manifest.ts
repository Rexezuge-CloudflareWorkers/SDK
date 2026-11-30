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
  {
    id: 'manifest.legacy-bindings',
    severity: 'warn',
    title: 'every binding name in .rexezuge.jsonc is UPPER_SNAKE',
    message: 'The manifest keeps one or more legacy (non-UPPER_SNAKE) binding names. Each is a written exception, not the rule.',
    fix: 'Rename the binding when a deploy-affecting change is acceptable, or accept the exception in writing with extensions.doctor.disable [{ id: "manifest.legacy-bindings", reason }].',
    autoFixable: false,
    run: (repo) => {
      const features = repo.manifest?.features;
      if (features === undefined) return { skipped: 'the manifest declares no features' };
      const details: string[] = [];
      if (features.d1?.legacyName === true) details.push(`features.d1.binding ${features.d1.binding}: ${features.d1.reason ?? ''}`);
      for (const [binding, reason] of Object.entries(features.kv?.legacyBindings ?? {})) {
        details.push(`features.kv.bindings ${binding}: ${reason}`);
      }
      return details.length === 0 ? { ok: true } : { ok: false, details };
    },
  },
];
