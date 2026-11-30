import { applyEdits, modify } from 'jsonc-parser';
import { isLocalSpec, kitDependencies } from '../repo.ts';
import type { Repo } from '../repo.ts';
import { removeOverrides, setCatalogEntries } from '../workspace-yaml.ts';
import { CLI_VERSION, KIT_PACKAGES } from '../version.ts';
import { CANONICAL_SCRIPTS } from '../doctor/checks/files.ts';
import { extendsPreset } from '../doctor/checks/presets.ts';
import { vendoredFiles, VENDORED_RULES } from '../doctor/checks/vendored.ts';
import { applyPreset } from './tsconfig.ts';
import { staleActions } from '../doctor/checks/actions.ts';
import { backupMainFix, callerSecretsFix, workflowFixes } from './workflows.ts';
import { vendoredScriptFixes } from './scripts.ts';
import type { Plan } from './plan.ts';

/**
 * A repair for one failing, auto-fixable check. It edits the plan, never the disk; whatever it cannot do
 * safely it leaves alone, and the check keeps failing in the report that follows.
 */
export type Fix = (repo: Repo, plan: Plan) => void;

const isKit = (name: string): boolean => name.startsWith('@rexezuge/');

function editJson(text: string, path: Array<string | number>, value: unknown): string {
  return applyEdits(text, modify(text, path, value, { formattingOptions: { insertSpaces: true, tabSize: 2, eol: '\n' } }));
}

const catalogPresent: Fix = (repo, plan) => {
  const wanted = new Map<string, string>();
  for (const pkg of repo.packages) {
    for (const [name, spec] of kitDependencies(pkg.json)) {
      if (isLocalSpec(spec)) continue; // a link/file/workspace specifier never goes through the catalog
      if (KIT_PACKAGES.has(name))
        wanted.set(name, CLI_VERSION); // exact, not a range: the packages release in lockstep
      else plan.note(`${name}: not a package this SDK publishes, so no catalog entry was written for it`);
    }
  }
  const have = new Set(repo.workspace?.catalog.keys());
  const missing = new Map([...wanted].filter(([name]) => !have.has(name)));
  if (missing.size === 0) return;
  const text = plan.read('pnpm-workspace.yaml') ?? '';
  plan.write('pnpm-workspace.yaml', setCatalogEntries(text, missing), `catalog: ${[...missing.keys()].join(', ')}`);
};

const noOverrides: Fix = (repo, plan) => {
  const yaml = plan.read('pnpm-workspace.yaml');
  if (yaml !== null && repo.workspace !== null)
    plan.write('pnpm-workspace.yaml', removeOverrides(yaml, isKit), 'remove @rexezuge/* overrides');
  for (const pkg of repo.packages) {
    const text = plan.read(pkg.path);
    const nested = (pkg.json?.['pnpm'] as { overrides?: Record<string, unknown> } | undefined)?.overrides;
    if (text === null || nested === undefined) continue;
    let next = text;
    const pinned = Object.keys(nested).filter(isKit);
    for (const key of pinned) next = editJson(next, ['pnpm', 'overrides', key], undefined);
    if (next !== text) plan.write(pkg.path, next, 'remove @rexezuge/* pnpm.overrides');
  }
};

const catalogProtocol: Fix = (repo, plan) => {
  for (const pkg of repo.packages) {
    let text = plan.read(pkg.path);
    if (text === null) continue;
    const before = text;
    for (const field of ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) {
      const block = pkg.json?.[field] as Record<string, unknown> | undefined;
      for (const [name, spec] of Object.entries(block ?? {})) {
        if (isKit(name) && typeof spec === 'string' && !spec.startsWith('catalog:') && !isLocalSpec(spec)) {
          text = editJson(text, [field, name], 'catalog:');
        }
      }
    }
    if (text !== before) plan.write(pkg.path, text, '@rexezuge/* to catalog:');
  }
};

const tsconfigPreset: Fix = (repo, plan) => {
  const files = repo.files.filter((file) => file === 'tsconfig.json' || /^apps\/[^/]+\/tsconfig\.json$/.test(file));
  for (const file of files.length === 0 ? ['tsconfig.json'] : files) {
    const text = plan.read(file) ?? '{}\n';
    if (extendsPreset(text)) continue;
    const preset = file === 'tsconfig.json' ? 'base' : /apps\/web\//.test(file) ? 'web' : 'worker';
    plan.write(file, applyPreset(text, preset), `extends the ${preset} preset`);
  }
};

const PRETTIER_PRESET = { printWidth: 140, singleQuote: true, semi: true, useTabs: false } as const;

const prettierPreset: Fix = (repo, plan) => {
  const rc = repo.files.filter((file) => /^\.prettierrc(?:\.json)?$/.test(file));
  // Delete a hand-written rc only when it says nothing the preset does not (a custom option would be lost).
  const redundant = (text: string | null): boolean => {
    try {
      const parsed = JSON.parse(text ?? '') as Record<string, unknown>;
      return Object.entries(parsed).every(([key, value]) => (PRETTIER_PRESET as Record<string, unknown>)[key] === value);
    } catch {
      return false;
    }
  };
  const blocking = rc.some((file) => !redundant(repo.read(file)));
  if (blocking) return;
  for (const file of rc) plan.delete(file, 'redundant with the preset');
  const text = plan.read('package.json');
  if (text !== null) plan.write('package.json', editJson(text, ['prettier'], '@rexezuge/tooling/prettier'), 'prettier preset');
};

const claudeSymlink: Fix = (repo, plan) => {
  if (!repo.exists('AGENTS.md')) return;
  const existing = repo.read('CLAUDE.md');
  if (existing !== null && existing !== repo.read('AGENTS.md')) return; // a distinct regular file is the repo's own text
  plan.symlink('CLAUDE.md', 'AGENTS.md', 'symlink to AGENTS.md');
};

const nodeVersion: Fix = (_repo, plan) => plan.write('.nvmrc', '24\n', 'Node 24');

const DEFAULT_SCRIPTS: Record<(typeof CANONICAL_SCRIPTS)[number], string> = {
  checks: 'pnpm run typecheck && pnpm run lint:check && pnpm run test && pnpm run format:check',
  typecheck: 'tsc --noEmit',
  lint: 'eslint --fix --quiet .',
  'lint:check': 'eslint --quiet .',
  format: 'prettier --write .',
  'format:check': 'prettier --check .',
  test: 'vitest run',
  'test:coverage': 'vitest run --coverage',
  typegen: 'wrangler types',
};

const canonicalScripts: Fix = (repo, plan) => {
  const text = plan.read('package.json');
  const json = repo.packages.find((pkg) => pkg.path === 'package.json')?.json;
  if (text === null || json === null || json === undefined) return;
  const scripts = (json['scripts'] ?? {}) as Record<string, unknown>;
  let next = text;
  const added: string[] = [];
  for (const name of CANONICAL_SCRIPTS) {
    if (scripts[name] !== undefined) continue;
    next = editJson(next, ['scripts', name], DEFAULT_SCRIPTS[name]);
    added.push(name);
  }
  if (added.length > 0) plan.write('package.json', next, `scripts: ${added.join(', ')}`);
};

/**
 * `functions/[[path]].ts` becomes the one-line re-export, but only for a file that is the proxy
 * (it names `API_WORKER`); any other function in that path is the repo's code and stays.
 */
const pagesFunction: Fix = (repo, plan) => {
  const rule = VENDORED_RULES.find((entry) => entry.key === 'pages-function');
  if (rule === undefined) return;
  for (const file of vendoredFiles(repo, rule)) {
    if ((repo.read(file) ?? '').includes('API_WORKER')) {
      plan.write(file, "export { onRequest } from '@rexezuge/tooling/pages-proxy';\n", 'one-line pages-proxy re-export');
    }
  }
};

/**
 * The `cloudflare:workers` mock becomes a pure re-export of the kit's superset. Rewritten, not deleted:
 * suites import it by path.
 */
const workersMock: Fix = (repo, plan) => {
  const rule = VENDORED_RULES.find((entry) => entry.key === 'cloudflare-workers-mock');
  if (rule === undefined) return;
  for (const file of vendoredFiles(repo, rule)) {
    plan.write(file, "export * from '@rexezuge/testing/cloudflare-workers';\n", 're-export of @rexezuge/testing');
  }
};

/**
 * Removes the family's deleted composite actions (`setup-env`, `retry-step`) when nothing references them; no other action.
 */
const staleActionsFix: Fix = (repo, plan) => {
  for (const { name, files } of staleActions(repo)) {
    for (const file of files) plan.delete(file, `unreferenced family action ${name}`);
  }
};

/**
 * Auto-fixes by check id. Ids absent here are reported by doctor and left to a human.
 */
export const FIXES: Readonly<Record<string, Fix>> = {
  'catalog.present': catalogPresent,
  'catalog.no-overrides': noOverrides,
  'catalog.protocol': catalogProtocol,
  'presets.tsconfig': tsconfigPreset,
  'presets.prettier': prettierPreset,
  'files.claude-symlink': claudeSymlink,
  'files.node-version': nodeVersion,
  'scripts.canonical': canonicalScripts,
  'vendored.pages-function': pagesFunction,
  'vendored.cloudflare-workers-mock': workersMock,
  'vendored.prepare-wrangler': vendoredScriptFixes(['prepare-wrangler']),
  'vendored.init-secrets': vendoredScriptFixes(['init-secrets']),
  'workflows.callers': workflowFixes,
  'workflows.backup-main': backupMainFix,
  'workflows.stale-actions': staleActionsFix,
  'workflows.caller-secrets-cross-org': callerSecretsFix,
  'workflows.caller-secrets-explicit': callerSecretsFix,
};
