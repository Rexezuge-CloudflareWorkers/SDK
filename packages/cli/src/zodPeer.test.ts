import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

interface PackageJson {
  dependencies?: Record<string, string>;
  peerDependencies?: Record<string, string>;
  peerDependenciesMeta?: Record<string, { optional?: boolean }>;
  devDependencies?: Record<string, string>;
}

function read(pkg: string): PackageJson {
  return JSON.parse(readFileSync(new URL(`../../${pkg}/package.json`, import.meta.url), 'utf8')) as PackageJson;
}

// A second copy of zod is duplicate module state (instanceof, registries): the app's copy must be the only one.
describe.each(['contracts', 'http', 'web'])('@rexezuge/%s declares zod as a peer', (pkg) => {
  it('peers on a range, never depends on it, and keeps it as a devDependency for its own tests', () => {
    const manifest = read(pkg);
    expect(manifest.dependencies?.['zod']).toBeUndefined();
    expect(manifest.peerDependencies?.['zod']).toMatch(/^\^4\./);
    expect(manifest.peerDependenciesMeta?.['zod']?.optional).toBe(true);
    expect(manifest.devDependencies?.['zod']).toMatch(/^\^4\./);
  });
});
