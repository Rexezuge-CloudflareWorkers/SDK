import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { callersFor, planIdentity, runDoctor } from '@rexezuge/cli';
import type { DoctorReport } from '@rexezuge/cli';
import { parseManifest } from '@rexezuge/tooling/manifest';
import { verifyMigrations } from '@rexezuge/tooling/scripts/verify-migrations';
import {
  apiPackage,
  backgroundPackage,
  libraryPackage,
  jsonText,
  manifestText,
  rootPackage,
  tsconfigText,
  webPackage,
  workspaceYaml,
  wranglerTemplate,
} from './configs.ts';
import { render } from './render.ts';
import type { FeatureFlags, TemplateVars } from './render.ts';

export interface ScaffoldOptions {
  /**
  Directory to create; it must not exist or must be empty.
  */
  readonly dir: string;
  /**
  npm-style name: lower-case letters, digits, hyphens. Also the default scope.
  */
  readonly name: string;
  readonly features: FeatureFlags;
  /**
  npm scope with its `@`. Defaults to `@<name>`.
  */
  readonly scope?: string;
  /**
  Copyright holder for the LICENSE. Defaults to `The <Title> Authors`.
  */
  readonly author?: string;
  readonly year?: string;
}

export interface ScaffoldResult {
  readonly dir: string;
  readonly files: readonly string[];
}

const TEMPLATES = fileURLToPath(new URL('../templates', import.meta.url));
const NAME = /^[a-z][a-z0-9-]*$/;

function titleOf(name: string): string {
  return name
    .split('-')
    .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
    .join(' ');
}

function templateFiles(dir: string, prefix = ''): string[] {
  return readdirSync(path.join(dir, prefix), { withFileTypes: true }).flatMap((entry) => {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    return entry.isDirectory() ? templateFiles(dir, rel) : [rel];
  });
}

const json = (value: unknown): string => `${jsonText(value)}\n`;

/**
 * Write the canonical repo (RFC 0001, "Canonical consumer repo") for the chosen features into `options.dir`.
 * Nothing is installed; the caller runs `pnpm install`.
 */
export function scaffold(options: ScaffoldOptions): ScaffoldResult {
  const { name, features: flags } = options;
  if (!NAME.test(name)) throw new Error(`invalid name "${name}": use lower-case letters, digits and hyphens, starting with a letter`);
  const scope = options.scope ?? `@${name}`;
  if (!/^@[a-z][a-z0-9-]*$/.test(scope)) throw new Error(`invalid scope "${scope}": expected @lower-case-name`);
  const dir = path.resolve(options.dir);
  if (existsSync(dir) && readdirSync(dir).length > 0) throw new Error(`${dir} is not empty`);

  const title = titleOf(name);
  const vars: TemplateVars = {
    name,
    scope,
    Title: title,
    year: options.year ?? String(new Date().getFullYear()),
    author: options.author ?? `The ${title} Authors`,
  };
  const out = new Map<string, string>();

  const groups = ['base', ...(flags.web ? ['web'] : []), ...(flags.background ? ['background'] : [])];
  for (const group of groups) {
    const root = path.join(TEMPLATES, group);
    for (const file of templateFiles(root)) {
      out.set(file.replace(/\.tpl$/, ''), render(readFileSync(path.join(root, file), 'utf8'), vars, flags));
    }
  }

  const manifest = manifestText(name, scope, flags);
  parseManifest(manifest); // the scaffold must never write a manifest its own tooling refuses
  out.set('.rexezuge.jsonc', manifest);

  const packages = {
    root: rootPackage(name, scope, flags),
    api: apiPackage(scope, flags),
    contracts: libraryPackage(scope, 'contracts'),
    domain: libraryPackage(scope, 'domain'),
    ...(flags.background && { background: backgroundPackage(scope) }),
    ...(flags.web && { web: webPackage(scope) }),
  };
  out.set('package.json', json(packages.root));
  out.set('apps/api/package.json', json(packages.api));
  out.set('packages/contracts/package.json', json(packages.contracts));
  out.set('packages/domain/package.json', json(packages.domain));
  if (flags.background) out.set('apps/background/package.json', json(packages.background));
  if (flags.web) out.set('apps/web/package.json', json(packages.web));
  out.set('pnpm-workspace.yaml', workspaceYaml(Object.values(packages)));

  const workersTypes = ['@cloudflare/workers-types'];
  out.set('apps/api/tsconfig.json', tsconfigText('worker', ['src/**/*.ts'], workersTypes));
  out.set('packages/contracts/tsconfig.json', tsconfigText('worker', ['src/**/*.ts'], workersTypes));
  out.set('packages/domain/tsconfig.json', tsconfigText('worker', ['src/**/*.ts'], workersTypes));
  if (flags.background)
    out.set('apps/background/tsconfig.json', tsconfigText('worker', ['src/**/*.ts', '../api/src/env.d.ts'], workersTypes));
  if (flags.web) out.set('apps/web/tsconfig.json', tsconfigText('web', ['src/**/*.ts', 'src/**/*.tsx', 'vite.config.ts']));
  out.set('apps/api/wrangler.template.jsonc', wranglerTemplate(name, flags));
  for (const caller of callersFor(parseManifest(manifest))) out.set(caller.path, caller.content);

  for (const [rel, content] of out) {
    const target = path.join(dir, rel);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  symlinkSync('AGENTS.md', path.join(dir, 'CLAUDE.md'));

  const files = [...out.keys(), 'CLAUDE.md'];
  if (flags.d1) files.push(...writeMigrations(dir));
  files.sort((a, b) => a.localeCompare(b));
  return { dir, files };
}

/**
 * The identity migration (the same SQL `rexezuge migrations add-identity` writes) and its lock.
 */
function writeMigrations(dir: string): string[] {
  const migrations = path.join(dir, 'migrations');
  const plan = planIdentity(migrations);
  if (plan.action !== 'write') throw new Error(`cannot scaffold migrations: ${plan.reason}`);
  mkdirSync(migrations, { recursive: true });
  writeFileSync(path.join(migrations, plan.file), plan.sql);
  const report = verifyMigrations(migrations, { write: true });
  if (report.problems.length > 0) throw new Error(`migrations lock failed: ${report.problems.map((p) => p.problem).join('; ')}`);
  return [`migrations/${plan.file}`, 'migrations/migrations.lock.json'];
}

/**
 * Run `rexezuge doctor` against a scaffolded directory (no install needed).
 */
export function doctorOf(dir: string): Promise<DoctorReport> {
  return runDoctor(dir);
}
