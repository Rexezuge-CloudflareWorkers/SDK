import { parse } from 'jsonc-parser';
import type { Repo } from '../../repo.ts';
import type { Check, CheckOutcome } from '../types.ts';

const ROOT_FILE = (name: string, extensions: readonly string[]) => (file: string) =>
  extensions.some((extension) => file === `${name}.${extension}`);

/**
 * Whether a tsconfig's `extends` names a tooling preset (a string, or any element of an array).
 */
export function extendsPreset(text: string | null): boolean {
  const extended = (parse(text ?? '{}') as { extends?: unknown } | null)?.extends;
  const list = Array.isArray(extended) ? extended : [extended];
  return list.some((entry) => typeof entry === 'string' && entry.startsWith('@rexezuge/tooling/tsconfig/'));
}

function configChecked(repo: Repo, match: (file: string) => boolean, accepts: RegExp, what: string): CheckOutcome {
  const files = repo.files.filter(match);
  if (files.length === 0) return { ok: false, details: [`no ${what} found`] };
  const bad = files.filter((file) => !accepts.test(repo.read(file) ?? ''));
  return bad.length === 0 ? { ok: true } : { ok: false, details: bad.map((file) => `${file} is hand-written, not a preset call`) };
}

export const presetChecks: readonly Check[] = [
  {
    id: 'presets.eslint',
    severity: 'error',
    title: 'eslint.config.* is defineRepoLintConfig',
    message: 'The ESLint config is hand-written instead of the tooling preset.',
    fix: "export default defineRepoLintConfig({ scope }) from '@rexezuge/tooling/eslint'.",
    autoFixable: false,
    run: (repo) =>
      configChecked(repo, ROOT_FILE('eslint.config', ['mjs', 'js', 'mts', 'ts', 'cjs']), /defineRepoLintConfig/, 'eslint.config.*'),
  },
  {
    id: 'presets.vitest',
    severity: 'error',
    title: 'vitest configs use the tooling factories',
    message: 'A Vitest config is hand-written instead of a tooling factory.',
    fix: 'Use defineUnitVitestConfig / defineWebVitestConfig / defineRepoVitestConfig from @rexezuge/tooling.',
    autoFixable: false,
    run: (repo) =>
      configChecked(
        repo,
        (file) => /^vitest(?:\.[a-z]+)?\.config\.(?:mts|ts|mjs|js)$/.test(file),
        /define(?:Unit|Web|Repo|Integration)VitestConfig/,
        'root vitest config',
      ),
  },
  {
    id: 'presets.vite',
    severity: 'warn',
    title: 'The SPA vite config uses defineWebViteConfig',
    message: 'A Vite config is hand-written instead of the tooling factory.',
    fix: "Use defineWebViteConfig from '@rexezuge/tooling/vite'.",
    autoFixable: false,
    run: (repo) => {
      const files = repo.files.filter((file) => /(?:^|\/)vite\.config\.(?:mts|ts|mjs|js)$/.test(file));
      if (files.length === 0) return { skipped: 'no vite config' };
      const bad = files.filter((file) => !(repo.read(file) ?? '').includes('defineWebViteConfig'));
      return bad.length === 0 ? { ok: true } : { ok: false, details: bad };
    },
  },
  {
    id: 'presets.tsconfig',
    severity: 'error',
    title: 'Root and app tsconfig.json extend @rexezuge/tooling/tsconfig/*',
    message: 'A tsconfig repeats compiler options instead of extending the preset.',
    fix: 'Set "extends": "@rexezuge/tooling/tsconfig/base.json" (worker.json for apps/api and apps/background, web.json for apps/web).',
    autoFixable: true,
    run: (repo) => {
      const files = repo.files.filter((file) => file === 'tsconfig.json' || /^apps\/[^/]+\/tsconfig\.json$/.test(file));
      if (!files.includes('tsconfig.json')) return { ok: false, details: ['tsconfig.json not found'] };
      const bad = files.filter((file) => !extendsPreset(repo.read(file)));
      return bad.length === 0 ? { ok: true } : { ok: false, details: bad.map((file) => `${file} does not extend a tooling preset`) };
    },
  },
  {
    id: 'presets.prettier',
    severity: 'error',
    title: 'Prettier is the tooling preset',
    message: 'Prettier is configured by hand.',
    fix: 'Set "prettier": "@rexezuge/tooling/prettier" in package.json and delete .prettierrc*.',
    autoFixable: true,
    run: (repo) => {
      const rcFiles = repo.files.filter((file) => /^\.prettierrc(?:\.[a-z]+)?$/.test(file));
      const field = (repo.packages.find((pkg) => pkg.path === 'package.json')?.json as { prettier?: unknown } | null | undefined)?.prettier;
      const scripted = repo.files.some(
        (file) => /^prettier\.config\.[a-z]+$/.test(file) && (repo.read(file) ?? '').includes('@rexezuge/tooling/prettier'),
      );
      const details = rcFiles.map((file) => `${file} should be deleted`);
      if (field !== '@rexezuge/tooling/prettier' && !scripted) details.push('package.json "prettier" is not @rexezuge/tooling/prettier');
      return details.length === 0 ? { ok: true } : { ok: false, details };
    },
  },
];
