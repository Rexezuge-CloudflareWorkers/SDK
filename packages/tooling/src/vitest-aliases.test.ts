import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEFAULT_CLOUDFLARE_MOCKS, DEFAULT_WORKSPACE_PACKAGES, KIT_NO_EXTERNAL, workspaceAliases } from './vitest-aliases.ts';

const ROOT = new URL('.', import.meta.url).href;

function finds(aliases: ReturnType<typeof workspaceAliases>): string[] {
  return aliases.map((alias) => String(alias.find));
}

describe('workspaceAliases', () => {
  it('generates one alias per workspace package under the caller scope', () => {
    const aliases = workspaceAliases({ scope: '@fixture', root: ROOT });
    for (const name of ['shared', 'backend-data', 'backend-services', 'provider-clients', 'webdav', 'background']) {
      expect(finds(aliases)).toContain(`@fixture/${name}`);
    }
    // Another repo's scope never leaks in.
    expect(finds(aliases).some((find) => find.startsWith('@durable-dav/'))).toBe(false);
  });

  it('resolves background under apps/ and packages under packages/', () => {
    const aliases = workspaceAliases({ scope: '@fixture', root: ROOT });
    const byFind = new Map(aliases.map((alias) => [String(alias.find), alias.replacement]));
    expect(byFind.get('@fixture/background')).toContain('apps/background/src');
    expect(byFind.get('@fixture/shared')).toContain('packages/shared/src');
  });

  it('aliases the cloudflare runtime mocks plus the @/ and ~/ prefixes', () => {
    const aliases = workspaceAliases({ scope: '@fixture', root: ROOT });
    expect(finds(aliases)).toContain('cloudflare:workers');
    expect(aliases.some((alias) => alias.find instanceof RegExp && alias.find.source === String.raw`^@\/`)).toBe(true);
    expect(aliases.some((alias) => alias.find instanceof RegExp && alias.find.source === String.raw`^~\/`)).toBe(true);
  });

  it('falls back to the kit mock when the repo has none, and prefers the repo copy when it has one', () => {
    const replacement = (root: string): string | undefined =>
      workspaceAliases({ scope: '@fixture', root, packages: [], mocks: ['workers', 'sockets'] }).find(
        (alias) => alias.find === 'cloudflare:workers',
      )?.replacement;
    const bare = mkdtempSync(path.join(tmpdir(), 'aliases-bare-'));
    expect(replacement(pathToFileURL(`${bare}/`).href)).toMatch(/testing[/\\]dist[/\\]cloudflare-workers\.js$/);
    rmSync(bare, { recursive: true, force: true });
    const dir = mkdtempSync(path.join(tmpdir(), 'aliases-'));
    mkdirSync(path.join(dir, 'test/mocks'), { recursive: true });
    writeFileSync(path.join(dir, 'test/mocks/cloudflare-workers.ts'), 'export {};');
    expect(replacement(pathToFileURL(`${dir}/`).href)).toBe(path.join(dir, 'test/mocks/cloudflare-workers.ts'));
    rmSync(dir, { recursive: true, force: true });
    const sockets = workspaceAliases({ scope: '@fixture', root: ROOT, packages: [], mocks: ['sockets'] }).find(
      (alias) => alias.find === 'cloudflare:sockets',
    );
    expect(sockets?.replacement).toMatch(/test[/\\]mocks[/\\]cloudflare-sockets\.ts$/);
  });

  it('includes the shared contracts package by default', () => {
    expect(DEFAULT_WORKSPACE_PACKAGES).toContain('contracts');
    expect(finds(workspaceAliases({ scope: '@fixture', root: ROOT }))).toContain('@fixture/contracts');
  });

  it('derives the aliases from the manifest layers when there is one, and lets explicit packages win', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'aliases-manifest-'));
    const root = pathToFileURL(`${dir}/`).href;
    writeFileSync(
      path.join(dir, '.rexezuge.jsonc'),
      JSON.stringify({
        name: 'demo',
        scope: '@fixture',
        layers: [
          { name: 'contracts', dir: 'packages/contracts', mayImport: [] },
          { name: 'core', dir: 'packages/backend-core', package: 'core', mayImport: [] },
          { name: 'web', dir: 'apps/web', mayImport: [] },
        ],
      }),
    );
    const byFind = new Map(
      workspaceAliases({ scope: '@fixture', root, mocks: [] }).map((alias) => [String(alias.find), alias.replacement]),
    );
    expect(byFind.get('@fixture/contracts')).toBe(path.join(dir, 'packages/contracts/src'));
    expect(byFind.get('@fixture/core')).toBe(path.join(dir, 'packages/backend-core/src'));
    expect(byFind.has('@fixture/web')).toBe(false); // apps/web/src has no index file: see the next test
    expect(byFind.has('@fixture/shared')).toBe(false); // not a layer of this repo
    expect(finds(workspaceAliases({ scope: '@fixture', root, packages: ['shared'], mocks: [] }))).toContain('@fixture/shared');
    writeFileSync(path.join(dir, '.rexezuge.jsonc'), '{ "name": 1 }');
    expect(finds(workspaceAliases({ scope: '@fixture', root, mocks: [] }))).toContain('@fixture/shared'); // invalid manifest: family list
    rmSync(dir, { recursive: true, force: true });
  });

  it('aliases a web layer only when its src has an index file, so an SPA never shadows a built workspace package', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'aliases-web-'));
    const root = pathToFileURL(`${dir}/`).href;
    writeFileSync(
      path.join(dir, '.rexezuge.jsonc'),
      JSON.stringify({
        name: 'demo',
        scope: '@fixture',
        layers: [
          { name: 'contracts', dir: 'packages/contracts', mayImport: [] },
          { name: 'web', dir: 'apps/web', mayImport: [] },
        ],
      }),
    );
    const resolve = (): string[] => finds(workspaceAliases({ scope: '@fixture', root, mocks: [] }));
    expect(resolve()).toContain('@fixture/contracts'); // other layers are aliased as declared, even with no src
    expect(resolve()).not.toContain('@fixture/web'); // no apps/web/src at all
    mkdirSync(path.join(dir, 'apps/web/src'), { recursive: true });
    writeFileSync(path.join(dir, 'apps/web/src/main.tsx'), 'export {};');
    expect(resolve()).not.toContain('@fixture/web'); // an entry point is not an index
    writeFileSync(path.join(dir, 'apps/web/src/index.ts'), 'export {};');
    expect(resolve()).toContain('@fixture/web');
    rmSync(dir, { recursive: true, force: true });
  });

  it('lets a repo narrow the package and mock sets', () => {
    const aliases = workspaceAliases({ scope: '@fixture', root: ROOT, packages: ['shared'], mocks: ['workers'] });
    expect(finds(aliases)).toContain('@fixture/shared');
    expect(finds(aliases)).not.toContain('@fixture/webdav');
    expect(finds(aliases)).toContain('cloudflare:workers');
    expect(finds(aliases)).not.toContain('cloudflare:sockets');
  });

  it('defaults to the family superset of packages and mocks', () => {
    expect(DEFAULT_WORKSPACE_PACKAGES).toContain('provider-clients');
    expect(DEFAULT_WORKSPACE_PACKAGES).toContain('webdav');
    expect(DEFAULT_WORKSPACE_PACKAGES).toContain('git-protocol');
    expect(DEFAULT_CLOUDFLARE_MOCKS).toEqual(['workers', 'sockets', 'workflows']);
  });

  it('keeps the kit inside Vite via KIT_NO_EXTERNAL', () => {
    expect(KIT_NO_EXTERNAL.some((pattern) => pattern.test('@rexezuge/d1'))).toBe(true);
    expect(KIT_NO_EXTERNAL.some((pattern) => pattern.test('vitest'))).toBe(false);
  });
});
