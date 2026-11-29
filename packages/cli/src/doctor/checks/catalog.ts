import { isTempLink, kitDependencies } from '../../repo.ts';
import type { Repo } from '../../repo.ts';
import { atLeastMinor, CLI_VERSION, parseVersion } from '../../version.ts';
import type { Check } from '../types.ts';

/**
 * Every `@rexezuge/*` dependency edge in the repo: package.json path, dependency name, spec.
 */
export function kitEdges(repo: Repo): Array<{ file: string; name: string; spec: string }> {
  return repo.packages.flatMap((pkg) => [...kitDependencies(pkg.json)].map(([name, spec]) => ({ file: pkg.path, name, spec })));
}

const isTempLinkEdge = (edge: { file: string; name: string; spec: string }): boolean => isTempLink(edge.file, edge.name, edge.spec);

function catalogNames(repo: Repo): Set<string> {
  const names = new Set(repo.workspace?.catalog.keys());
  for (const named of repo.workspace?.namedCatalogs.values() ?? []) for (const name of named.keys()) names.add(name);
  return names;
}

const isKit = (name: string): boolean => name.startsWith('@rexezuge/');

function overridePins(repo: Repo): string[] {
  const pins = [...(repo.workspace?.overrides.keys() ?? [])].filter(isKit).map((key) => `pnpm-workspace.yaml: overrides ${key}`);
  for (const pkg of repo.packages) {
    const nested = (pkg.json?.['pnpm'] as { overrides?: Record<string, unknown> } | undefined)?.overrides;
    const flat = pkg.json?.['overrides'] as Record<string, unknown> | undefined;
    for (const block of [nested, flat]) {
      for (const key of Object.keys(block ?? {})) if (isKit(key)) pins.push(`${pkg.path}: overrides ${key}`);
    }
  }
  return pins;
}

/**
 * The single version the lockfile resolves each kit package to, from the `packages:` section keys.
 */
export function lockfileVersions(lockfile: string): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  for (const match of lockfile.matchAll(/^ {2}'?(@rexezuge\/[a-z0-9-]+)@(\d[^':(\s]*)'?:/gm)) {
    const [, name = '', version = ''] = match;
    found.set(name, (found.get(name) ?? new Set()).add(version));
  }
  return found;
}

export const catalogChecks: readonly Check[] = [
  {
    id: 'catalog.present',
    severity: 'error',
    title: 'pnpm-workspace.yaml has a catalog entry for every @rexezuge/* package',
    message: 'The pnpm catalog does not name every @rexezuge/* dependency, so versions are not held in one place.',
    fix: 'Add the packages under `catalog:` in pnpm-workspace.yaml (rexezuge sync --write).',
    autoFixable: true,
    run: (repo) => {
      const used = new Set(
        kitEdges(repo)
          .filter((edge) => !edge.spec.startsWith('workspace:') && !isTempLinkEdge(edge))
          .map((edge) => edge.name),
      );
      if (used.size === 0) return { skipped: 'no @rexezuge/* dependencies' };
      if (repo.workspace === null) return { ok: false, details: ['pnpm-workspace.yaml not found'] };
      const have = catalogNames(repo);
      const missing = [...used].filter((name) => !have.has(name)).sort((a, b) => a.localeCompare(b));
      return missing.length === 0 ? { ok: true } : { ok: false, details: missing.map((name) => `${name} is not in the catalog`) };
    },
  },
  {
    id: 'catalog.temp-link',
    severity: 'warn',
    title: 'No @rexezuge/* dependency is a temporary local link',
    message: 'The root package.json links a @rexezuge/* package to a local checkout (pnpm rejects `link:` inside a catalog).',
    fix: 'Temporary local link; swap to `catalog:` after release.',
    autoFixable: false,
    run: (repo) => {
      const links = kitEdges(repo).filter(isTempLinkEdge);
      return links.length === 0
        ? { ok: true }
        : { ok: false, details: links.map((edge) => `${edge.file}: ${edge.name} is "${edge.spec}"`) };
    },
  },
  {
    id: 'catalog.no-overrides',
    severity: 'error',
    title: 'Nothing pins @rexezuge/* through overrides',
    message: 'An overrides pin hides the real dependency graph and drifts from the catalog.',
    fix: 'Delete the @rexezuge/* entries from `overrides` (pnpm-workspace.yaml, package.json pnpm.overrides).',
    autoFixable: true,
    run: (repo) => {
      const pins = overridePins(repo);
      return pins.length === 0 ? { ok: true } : { ok: false, details: pins };
    },
  },
  {
    id: 'catalog.protocol',
    severity: 'error',
    title: 'Every package.json uses `catalog:` for @rexezuge/*',
    message: 'Some @rexezuge/* dependencies carry their own version range.',
    fix: 'Replace the range with `catalog:` (rexezuge sync --write).',
    autoFixable: true,
    run: (repo) => {
      const bad = kitEdges(repo).filter(
        (edge) => !edge.spec.startsWith('catalog:') && !edge.spec.startsWith('workspace:') && !isTempLinkEdge(edge),
      );
      return bad.length === 0 ? { ok: true } : { ok: false, details: bad.map((edge) => `${edge.file}: ${edge.name} is "${edge.spec}"`) };
    },
  },
  {
    id: 'lockfile.single-version',
    severity: 'error',
    title: 'The lockfile resolves each @rexezuge/* package to a single version',
    message: 'The lockfile holds more than one version of a kit package, or the packages are not in lockstep.',
    fix: 'Align the catalog, then reinstall (pnpm install) so the lockfile collapses to one version.',
    autoFixable: false,
    run: (repo) => {
      const lockfile = repo.read('pnpm-lock.yaml');
      if (lockfile === null) return { skipped: 'no pnpm-lock.yaml' };
      const versions = lockfileVersions(lockfile);
      if (versions.size === 0) return { skipped: 'no @rexezuge/* in the lockfile' };
      const details = [...versions]
        .filter(([, set]) => set.size > 1)
        .map(([name, set]) => `${name}: ${[...set].sort((a, b) => a.localeCompare(b)).join(', ')}`);
      const all = new Set([...versions.values()].flatMap((set) => [...set]));
      if (details.length === 0 && all.size > 1)
        details.push(`packages are not in lockstep: ${[...all].sort((a, b) => a.localeCompare(b)).join(', ')}`);
      return details.length === 0 ? { ok: true } : { ok: false, details };
    },
  },
  {
    id: 'sdk.current',
    severity: 'warn',
    title: 'The SDK version is at least the minor this CLI knows',
    message: `The catalog pins an SDK older than ${CLI_VERSION}.`,
    fix: 'Bump the @rexezuge/* catalog entries and run the codemods (pnpm exec rexezuge sync --write).',
    autoFixable: false,
    run: (repo) => {
      const specs = [...(repo.workspace?.catalog ?? [])].filter(([name]) => isKit(name)).map(([name, spec]) => ({ name, spec }));
      const known = parseVersion(CLI_VERSION);
      if (specs.length === 0 || known === null) return { skipped: 'no catalog versions' };
      const old = specs.filter(({ spec }) => {
        const version = parseVersion(spec);
        return version !== null && !atLeastMinor(version, known);
      });
      return old.length === 0 ? { ok: true } : { ok: false, details: old.map(({ name, spec }) => `${name} ${spec} < ${CLI_VERSION}`) };
    },
  },
];
