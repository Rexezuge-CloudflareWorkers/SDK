import type { Check } from '../types.ts';
import { rootScripts } from '../../repo-json.ts';

/**
 * The script names every family repo defines, so `pnpm run checks` means the same thing everywhere.
 */
export const CANONICAL_SCRIPTS = [
  'checks',
  'typecheck',
  'lint',
  'lint:check',
  'format',
  'format:check',
  'test',
  'test:coverage',
  'typegen',
] as const;

export const WORKFLOW_PREFIX = 'Rexezuge-CloudflareWorkers/SDK/.github/workflows/';

export const fileChecks: readonly Check[] = [
  {
    id: 'workflows.callers',
    severity: 'error',
    title: '.github/workflows/*.yml are thin callers of the SDK reusable workflows',
    message: 'A workflow is a full pipeline instead of a caller.',
    fix: `Replace it with a caller: \`uses: ${WORKFLOW_PREFIX}<name>.yml@v1\` (rexezuge sync --write).`,
    autoFixable: true,
    run: (repo) => {
      const files = repo.files.filter((file) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(file));
      if (files.length === 0) return { ok: false, details: ['.github/workflows has no workflow'] };
      const bad = files.filter(
        (file) => !new RegExp(String.raw`uses:\s*${WORKFLOW_PREFIX.replaceAll('.', String.raw`\.`)}`).test(repo.read(file) ?? ''),
      );
      return bad.length === 0 ? { ok: true } : { ok: false, details: bad.map((file) => `${file} does not call ${WORKFLOW_PREFIX}*`) };
    },
  },
  {
    id: 'workflows.backup-main',
    severity: 'warn',
    title: 'A workflow calls the backup-main reusable workflow',
    message: 'The repo does not mirror main: there is no caller of backup-main.yml.',
    fix: `Add a caller of \`${WORKFLOW_PREFIX}backup-main.yml@v1\` (rexezuge sync --write). It is secrets-gated: with none of the BACKUP_REPO_* secrets set it skips.`,
    autoFixable: true,
    run: (repo) => {
      const calls = new RegExp(String.raw`uses:\s*${WORKFLOW_PREFIX.replaceAll('.', String.raw`\.`)}backup-main\.yml`);
      const files = repo.files.filter((file) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(file));
      return files.some((file) => calls.test(repo.read(file) ?? ''))
        ? { ok: true }
        : { ok: false, details: ['no workflow calls backup-main.yml'] };
    },
  },
  {
    id: 'files.license',
    severity: 'error',
    title: 'LICENSE exists',
    message: 'The repo has no LICENSE file.',
    fix: 'Add the family LICENSE (MIT).',
    autoFixable: false,
    run: (repo) => (repo.exists('LICENSE') || repo.exists('LICENSE.md') ? { ok: true } : { ok: false, details: ['LICENSE'] }),
  },
  {
    id: 'files.editorconfig',
    severity: 'warn',
    title: '.editorconfig exists',
    message: 'The repo has no .editorconfig.',
    fix: 'Copy the family .editorconfig.',
    autoFixable: false,
    run: (repo) => (repo.exists('.editorconfig') ? { ok: true } : { ok: false, details: ['.editorconfig'] }),
  },
  {
    id: 'files.agents',
    severity: 'error',
    title: 'AGENTS.md exists',
    message: 'The repo has no AGENTS.md.',
    fix: 'Add AGENTS.md linking the SDK conventions (docs/conventions.md).',
    autoFixable: false,
    run: (repo) => (repo.exists('AGENTS.md') ? { ok: true } : { ok: false, details: ['AGENTS.md'] }),
  },
  {
    id: 'files.claude-symlink',
    severity: 'error',
    title: 'CLAUDE.md is a symlink to AGENTS.md',
    message: 'CLAUDE.md is missing or is not a symlink to AGENTS.md.',
    fix: 'ln -sf AGENTS.md CLAUDE.md (rexezuge sync --write).',
    autoFixable: true,
    run: (repo) => {
      const target = repo.linkTarget('CLAUDE.md');
      return target === 'AGENTS.md' || target === './AGENTS.md'
        ? { ok: true }
        : { ok: false, details: [target === null ? 'CLAUDE.md is absent or a regular file' : `CLAUDE.md points at ${target}`] };
    },
  },
  {
    id: 'files.node-version',
    severity: 'warn',
    title: '.nvmrc is 24 or package.json engines.node is set',
    message: 'The Node version is not pinned.',
    fix: 'Write 24 to .nvmrc (rexezuge sync --write).',
    autoFixable: true,
    run: (repo) => {
      const nvmrc = repo.read('.nvmrc')?.trim();
      if (nvmrc !== undefined && /^v?24(?:\.|$)/.test(nvmrc)) return { ok: true };
      const engines = (
        repo.packages.find((pkg) => pkg.path === 'package.json')?.json as { engines?: { node?: unknown } } | null | undefined
      )?.engines?.node;
      if (typeof engines === 'string' && engines !== '') return { ok: true };
      return { ok: false, details: [nvmrc === undefined ? '.nvmrc not found' : `.nvmrc is ${nvmrc}, expected 24`] };
    },
  },
  {
    id: 'files.migrations-lock',
    severity: 'error',
    title: 'migrations.lock.json exists when the repo uses D1',
    message: 'The D1 migrations have no lock.',
    fix: 'Run `rexezuge migrations lock`.',
    autoFixable: false,
    run: (repo) => {
      const d1 = repo.manifest?.features?.d1;
      if (d1 === undefined) return { skipped: 'feature d1 is off' };
      const lock = `${d1.migrationsDir ?? 'migrations'}/migrations.lock.json`;
      return repo.exists(lock) ? { ok: true } : { ok: false, details: [lock] };
    },
  },
  {
    id: 'scripts.canonical',
    severity: 'warn',
    title: 'package.json defines the canonical scripts',
    message: 'Some canonical scripts are missing from the root package.json.',
    fix: 'Add the missing scripts (rexezuge sync --write).',
    autoFixable: true,
    run: (repo) => {
      const scripts = rootScripts(repo);
      const missing = CANONICAL_SCRIPTS.filter((name) => scripts[name] === undefined);
      return missing.length === 0 ? { ok: true } : { ok: false, details: missing.map((name) => `scripts.${name}`) };
    },
  },
];
