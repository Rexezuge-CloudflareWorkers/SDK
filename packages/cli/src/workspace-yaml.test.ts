import { describe, expect, it } from 'vitest';
import { parseWorkspaceYaml, removeOverrides, setCatalogEntries } from './workspace-yaml.ts';

const SAMPLE = `packages:
  - 'apps/*'

catalog:
  '@rexezuge/http': ^1.9.0 # kit
  hono: "4.13.19"

catalogs:
  legacy:
    zod: 3.0.0

overrides:
  '@rexezuge/errors': 1.9.0
  lodash: 4.17.21

allowBuilds:
  esbuild: true
`;

describe('pnpm-workspace.yaml reader', () => {
  it('reads catalog, named catalogs and overrides, unquoting keys and values', () => {
    const parsed = parseWorkspaceYaml(SAMPLE);
    expect(Object.fromEntries(parsed.catalog)).toEqual({ '@rexezuge/http': '^1.9.0', hono: '4.13.19' });
    expect(Object.fromEntries(parsed.namedCatalogs.get('legacy') ?? [])).toEqual({ zod: '3.0.0' });
    expect(Object.fromEntries(parsed.overrides)).toEqual({ '@rexezuge/errors': '1.9.0', lodash: '4.17.21' });
  });

  it('reads an empty or catalog-less file as empty maps', () => {
    const parsed = parseWorkspaceYaml('packages:\n  - a\n');
    expect(parsed.catalog.size).toBe(0);
    expect(parsed.overrides.size).toBe(0);
  });

  it('rewrites existing catalog entries and appends new ones inside the section', () => {
    const next = setCatalogEntries(
      SAMPLE,
      new Map([
        ['@rexezuge/http', '^1.11.0'],
        ['@rexezuge/errors', '^1.11.0'],
      ]),
    );
    const parsed = parseWorkspaceYaml(next);
    expect(Object.fromEntries(parsed.catalog)).toEqual({ '@rexezuge/http': '^1.11.0', hono: '4.13.19', '@rexezuge/errors': '^1.11.0' });
    expect(next).toContain('overrides:'); // other sections untouched
    expect(next.indexOf("'@rexezuge/errors': ^1.11.0")).toBeLessThan(next.indexOf('catalogs:'));
  });

  it('creates the catalog section when absent, in a file with or without a trailing newline', () => {
    expect(setCatalogEntries('packages:\n  - a', new Map([['@rexezuge/http', '^1']]))).toBe(
      "packages:\n  - a\n\ncatalog:\n  '@rexezuge/http': ^1\n",
    );
    expect(setCatalogEntries('', new Map([['@rexezuge/http', '^1']]))).toBe("catalog:\n  '@rexezuge/http': ^1\n");
  });

  it('removes matching overrides and drops the header when the section empties', () => {
    const partial = removeOverrides(SAMPLE, (key) => key.startsWith('@rexezuge/'));
    expect(Object.fromEntries(parseWorkspaceYaml(partial).overrides)).toEqual({ lodash: '4.17.21' });
    const empty = removeOverrides("overrides:\n  '@rexezuge/errors': 1\n\nallowBuilds:\n  esbuild: true\n", (key) =>
      key.startsWith('@rexezuge/'),
    );
    expect(empty).not.toContain('overrides:');
    expect(empty).toContain('allowBuilds:');
    expect(removeOverrides('packages: []\n', () => true)).toBe('packages: []\n');
  });
});
