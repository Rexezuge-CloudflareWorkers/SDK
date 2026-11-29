import type { FamilyManifest } from '@rexezuge/tooling/manifest';
import { rootScripts } from './repo-json.ts';
import type { Repo } from './repo.ts';

/**
 * What the reusable workflows switch on, derived from the manifest and the repo's own files. Booleans and strings only,
 * except `jobs`: the workflow's `plan` job publishes every non-array field as a step output.
 */
export interface ManifestPlan {
  readonly name: string;
  readonly scope: string;
  readonly d1: boolean;
  readonly d1Binding: string;
  readonly d1Database: string;
  readonly migrationsDir: string;
  readonly web: boolean;
  readonly pages: boolean;
  readonly spaShell: boolean;
  readonly background: boolean;
  readonly backupD1: boolean;
  readonly email: boolean;
  /**
  The repo has locale bundles (`apps/web/src/locales`).
  */
  readonly locales: boolean;
  /**
  The root package.json defines `test:integration`.
  */
  readonly integration: boolean;
  /**
  The root package.json defines `test:web`.
  */
  readonly webTests: boolean;
  /**
  pnpm filter of the SPA package: `<scope>/web`.
  */
  readonly webFilter: string;
  /**
  The Cloudflare Pages project the manifest names (`features.web.pagesProject`), or `''`.
  */
  readonly pagesProject: string;
  /**
  The Pages project when neither the manifest nor the `CLOUDFLARE_PAGES_PROJECT_NAME` variable names one: `<name>-web`.
  */
  readonly pagesProjectDefault: string;
  /**
  The root package.json script that builds the SPA (`features.web.buildScript`), or `''` for `pnpm --filter <web> run build`.
  */
  readonly webBuildScript: string;
  /**
  The CI gates that will run, in order.
  */
  readonly jobs: readonly string[];
}

export const LOCALES_DIR = 'apps/web/src/locales';

/**
 * The strict gates run for every repo; the others follow the manifest and the repo's scripts.
 */
export function planFor(manifest: FamilyManifest, repo: Repo): ManifestPlan {
  const features = manifest.features;
  const scripts = rootScripts(repo);
  const d1 = features?.d1 !== undefined;
  const web = features?.web !== undefined;
  const spaShell = features?.web?.spaShell === true;
  const locales = web && repo.files.some((file) => file.startsWith(`${LOCALES_DIR}/`));
  const integration = scripts['test:integration'] !== undefined;
  const webTests = scripts['test:web'] !== undefined;
  const jobs = [
    'format',
    'lint',
    'typecheck',
    'test',
    ...(integration ? ['integration'] : []),
    ...(webTests ? ['web-tests'] : []),
    'god-files',
    ...(d1 ? ['migrations'] : []),
    ...(locales ? ['locales'] : []),
    ...(web ? [spaShell ? 'spa-shell' : 'build-web'] : []),
    'doctor',
  ];
  return {
    name: manifest.name,
    scope: manifest.scope,
    d1,
    d1Binding: features?.d1?.binding ?? '',
    d1Database: features?.d1?.database ?? '',
    migrationsDir: features?.d1?.migrationsDir ?? 'migrations',
    web,
    pages: features?.web?.pages === true,
    spaShell,
    background: features?.background === true,
    backupD1: features?.backupD1 === true,
    email: features?.email === true,
    locales,
    integration,
    webTests,
    webFilter: `${manifest.scope}/web`,
    pagesProject: features?.web?.pagesProject ?? '',
    pagesProjectDefault: `${manifest.name}-web`,
    webBuildScript: features?.web?.buildScript ?? '',
    jobs,
  };
}
