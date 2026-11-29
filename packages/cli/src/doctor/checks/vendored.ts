import type { Repo } from '../../repo.ts';
import type { Check } from '../types.ts';

/**
 * A known vendored copy: which files to look at, and when a file is the repo's own domain code instead.
 * Heuristics rather than hashes (a copy drifts the moment it is vendored): a path pattern, plus a content test.
 */
interface VendoredRule {
  readonly key: string;
  readonly title: string;
  readonly hint: string;
  readonly autoFixable: boolean;
  readonly path: RegExp;
  /**
  True when the file at a matching path already delegates to the kit. Default: it mentions `@rexezuge/`.
  */
  readonly delegates?: (content: string) => boolean;
}

const mentionsKit = (content: string): boolean => content.includes('@rexezuge/');

export const VENDORED_RULES: readonly VendoredRule[] = [
  {
    key: 'wrangler-config',
    title: 'No vendored scripts/lib/wrangler-config',
    hint: 'Delete it and call `rexezuge prepare-wrangler` / `rexezuge init-secrets`.',
    autoFixable: false,
    path: /(^|\/)scripts\/(?:.+\/)?wrangler-config\/[^/]+\.(?:ts|mts|mjs|js)$/,
  },
  {
    key: 'backup',
    title: 'No vendored scripts/backup helpers',
    hint: 'Import d1-target, destination-config, naming and encrypt-backup from @rexezuge/tooling.',
    autoFixable: false,
    path: /(^|\/)scripts\/(?:.+\/)?backup\/(?:d1-target|destination-config|naming|encrypt-backup)\.(?:ts|mts|mjs|js)$/,
  },
  {
    key: 'verify-migrations',
    title: 'No vendored migrations verifier',
    hint: 'Delete it and run `rexezuge migrations verify|lock`.',
    autoFixable: false,
    path: /(^|\/)scripts\/(?:.+\/)?(?:verify-migrations|migrations-lock)\.(?:ts|mts|mjs|js)$/,
  },
  {
    key: 'god-files',
    title: 'No vendored check-god-files',
    hint: 'Delete it and run `rexezuge god-files`.',
    autoFixable: false,
    path: /(^|\/)check-god-files\.[a-z]+$/,
  },
  {
    key: 'init-secrets',
    title: 'No vendored init-secrets',
    hint: 'Delete it and run `rexezuge init-secrets`.',
    autoFixable: false,
    path: /(^|\/)scripts\/(?:.+\/)?init-secrets\.(?:ts|mts|mjs|js)$/,
  },
  {
    key: 'prepare-wrangler',
    title: 'No vendored prepare-wrangler-config',
    hint: 'Delete it and run `rexezuge prepare-wrangler`.',
    autoFixable: false,
    path: /(^|\/)prepare-wrangler-config\.(?:ts|mts|mjs|js)$/,
  },
  {
    key: 'cloudflare-workers-mock',
    title: 'test/mocks/cloudflare-workers.ts is not a vendored copy',
    hint: "Replace it with `export * from '@rexezuge/testing/cloudflare-workers';` or delete it.",
    autoFixable: true,
    path: /(^|\/)test\/mocks\/cloudflare-workers\.ts$/,
  },
  {
    key: 'pages-function',
    title: 'functions/[[path]].ts delegates to the tooling pages proxy',
    hint: "Make it `export { onRequest } from '@rexezuge/tooling/pages-proxy';`.",
    autoFixable: true,
    path: /(^|\/)functions\/\[\[path\]\]\.ts$/,
    delegates: (content) => /@rexezuge\/tooling\/(?:functions\/)?pages-proxy/.test(content),
  },
  {
    key: 'use-current-user',
    title: 'No local useCurrentUser hook',
    hint: "Use `useCurrentUser` from '@rexezuge/web'.",
    autoFixable: false,
    path: /(^|\/)apps\/web\/src\/hooks\/useCurrentUser\.tsx?$/,
  },
  {
    key: 'use-spa-language',
    title: 'No local useSpaLanguage hook',
    hint: "Use `useSpaLanguage` from '@rexezuge/web'.",
    autoFixable: false,
    path: /(^|\/)apps\/web\/src\/hooks\/useSpaLanguage\.tsx?$/,
  },
  {
    key: 'spa-i18n',
    title: 'apps/web/src/i18n.ts is built on createSpaI18n',
    hint: "Build it with `createSpaI18n` from '@rexezuge/web/i18n'.",
    autoFixable: false,
    path: /(^|\/)apps\/web\/src\/i18n\.tsx?$/,
    delegates: (content) => content.includes('@rexezuge/web/i18n'),
  },
  {
    key: 'base-route',
    title: 'No local IBaseRoute',
    hint: 'Extend `FamilyRoute` from @rexezuge/http/hono.',
    autoFixable: false,
    path: /(^|\/)IBaseRoute\.ts$/,
  },
  {
    key: 'cron-worker',
    title: 'CronTasksWorker extends CronTasksDurableObject',
    hint: 'Extend `CronTasksDurableObject` from @rexezuge/runtime and keep only createRegistry.',
    autoFixable: false,
    path: /(^|\/)CronTasksWorker\.ts$/,
    delegates: (content) => /extends\s+CronTasksDurableObject\b/.test(content),
  },
  {
    key: 'pruning-task',
    title: 'No local AbstractPruningTask',
    hint: "Extend `AbstractPruningTask` from '@rexezuge/runtime'.",
    autoFixable: false,
    path: /(^|\/)AbstractPruningTask\.ts$/,
  },
  {
    key: 'logger',
    title: 'No local Logger',
    hint: "Use `createLogger` from '@rexezuge/runtime'.",
    autoFixable: false,
    path: /(^|\/)Logger\.ts$/,
  },
  {
    key: 'http-hardening',
    title: 'No local HttpHardening',
    hint: "Use `createApiApp({ hardening })` from '@rexezuge/http/hono'.",
    autoFixable: false,
    path: /(^|\/)HttpHardening\.ts$/,
  },
];

/**
 * The repo-relative paths a rule flags: files at a matching path that do not delegate to the kit.
 */
export function vendoredFiles(repo: Repo, rule: VendoredRule): string[] {
  return repo.files.filter((file) => {
    if (!rule.path.test(file)) return false;
    return !(rule.delegates ?? mentionsKit)(repo.read(file) ?? '');
  });
}

export const vendoredChecks: readonly Check[] = VENDORED_RULES.map((rule) => ({
  id: `vendored.${rule.key}`,
  severity: 'error' as const,
  title: rule.title,
  message: 'A copy of kit code lives in the repo instead of an import.',
  fix: rule.hint,
  autoFixable: rule.autoFixable,
  run: (repo: Repo) => {
    const files = vendoredFiles(repo, rule);
    return files.length === 0 ? { ok: true as const } : { ok: false as const, details: files };
  },
}));
