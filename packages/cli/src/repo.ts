import { existsSync, lstatSync, readdirSync, readFileSync, readlinkSync } from 'node:fs';
import path from 'node:path';
import { loadManifest, ManifestError } from '@rexezuge/tooling/manifest';
import type { FamilyManifest } from '@rexezuge/tooling/manifest';
import { parseWorkspaceYaml } from './workspace-yaml.ts';
import type { WorkspaceYaml } from './workspace-yaml.ts';

const SKIP_DIRS = new Set(['node_modules', '.git', 'dist', 'coverage', '.wrangler', '.turbo', '.next', 'build', 'out']);
const MAX_FILES = 20_000;

/**
 * One `package.json` in the repo, parsed. `json` is `null` when the file is unreadable JSON.
 */
export interface PackageFile {
  readonly path: string;
  readonly json: Record<string, unknown> | null;
}

/**
 * A read-only view of the repository under inspection. Doctor checks and sync fixes see the repo
 * only through this, which is also what lets a test run them against a plain object.
 */
export interface Repo {
  readonly root: string;
  /**
  Repo-relative POSIX paths of every file, minus `node_modules`, `.git`, build output.
  */
  readonly files: readonly string[];
  readonly manifest: FamilyManifest | null;
  readonly manifestError: string | null;
  readonly packages: readonly PackageFile[];
  readonly workspace: WorkspaceYaml | null;
  read(rel: string): string | null;
  exists(rel: string): boolean;
  /**
  The symlink target of `rel`, or null when it is absent or not a symlink.
  */
  linkTarget(rel: string): string | null;
}

export function walkRepo(root: string): string[] {
  const out: string[] = [];
  const visit = (dir: string): void => {
    for (const entry of readdirSync(path.join(root, dir), { withFileTypes: true })) {
      if (out.length >= MAX_FILES) return;
      const rel = dir === '' ? entry.name : `${dir}/${entry.name}`;
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) visit(rel);
      } else {
        out.push(rel);
      }
    }
  };
  visit('');
  return out.sort((a, b) => a.localeCompare(b));
}

function parseJson(text: string | null): Record<string, unknown> | null {
  if (text === null) return null;
  try {
    const value: unknown = JSON.parse(text);
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export function loadRepo(root: string): Repo {
  const absolute = path.resolve(root);
  const read = (rel: string): string | null => {
    try {
      return readFileSync(path.join(absolute, rel), 'utf8');
    } catch {
      return null;
    }
  };
  let manifest: FamilyManifest | null = null;
  let manifestError: string | null = null;
  try {
    manifest = loadManifest(absolute);
  } catch (error: unknown) {
    manifestError = error instanceof ManifestError ? error.errors.join('; ') : String(error);
  }
  const files = walkRepo(absolute);
  const packages = files
    .filter((file) => file === 'package.json' || file.endsWith('/package.json'))
    .map((file) => ({ path: file, json: parseJson(read(file)) }));
  const workspaceText = read('pnpm-workspace.yaml');
  return {
    root: absolute,
    files,
    manifest,
    manifestError,
    packages,
    workspace: workspaceText === null ? null : parseWorkspaceYaml(workspaceText),
    read,
    exists: (rel) => existsSync(path.join(absolute, rel)),
    linkTarget: (rel) => {
      try {
        return lstatSync(path.join(absolute, rel)).isSymbolicLink() ? readlinkSync(path.join(absolute, rel)) : null;
      } catch {
        return null;
      }
    },
  };
}

/**
 * The `@rexezuge/*` dependency specs in one package.json: name to spec, across the dependency fields.
 */
export function kitDependencies(json: Record<string, unknown> | null): Map<string, string> {
  const out = new Map<string, string>();
  for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
    const block = json?.[field];
    if (typeof block !== 'object' || block === null) continue;
    for (const [name, spec] of Object.entries(block as Record<string, unknown>)) {
      if (name.startsWith('@rexezuge/') && typeof spec === 'string') out.set(name, spec);
    }
  }
  return out;
}

/**
 * A specifier that points at local files rather than a registry version (`link:`, `file:`, `workspace:`).
 * pnpm refuses these inside a catalog, and `sync` never rewrites them.
 */
export const isLocalSpec = (spec: string): boolean => /^(?:link|file|workspace):/.test(spec);

/**
 * The one local specifier doctor tolerates (as a warning): a `link:` to a local `@rexezuge/*` checkout in the
 * root `package.json`, used while a fix is unreleased and swapped to `catalog:` after the release.
 */
export const isTempLink = (file: string, name: string, spec: string): boolean =>
  file === 'package.json' && name.startsWith('@rexezuge/') && spec.startsWith('link:');
