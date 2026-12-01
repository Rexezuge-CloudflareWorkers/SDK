/**
 * The family manifest: `.rexezuge.jsonc` at a repo root.
 *
 * One declarative file states what a repo *is* (its scope, the platform features
 * it uses, its dependency layers) and how strict it holds itself (coverage
 * floors, god-file limits). The tooling factories read it instead of each
 * encoding consumer directory names, so the kit stays free of repo layouts and a
 * repo's layout stays out of its lint config.
 *
 * The charter applies to the file itself. The **closed** side is the schema:
 * unknown keys are refused (a typo is an error, not a silent no-op), and
 * `quality.godFiles` may only be lowered below the family default, never raised.
 * The **open** side is `extensions`: a free-form object, namespaced by the key
 * that owns it, that the kit never reads.
 *
 * `manifest.schema.json` (shipped beside this module) describes the same shape
 * for editor completion via `$schema`; a test keeps the two in step.
 */

import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseJsonc, printParseErrorCode } from 'jsonc-parser';
import type { ParseError } from 'jsonc-parser';
import { validateManifest } from './manifest-validate.ts';

export { FAMILY_GOD_FILE_LIMITS, validateManifest } from './manifest-validate.ts';
export { GENERATED_WORKFLOW_FILES, isGeneratedWorkflowFile } from './manifest-workflow-files.ts';

/**
The file name, resolved against a repo root.
*/
export const MANIFEST_FILENAME = '.rexezuge.jsonc';

export interface ManifestD1 {
  readonly binding: string;
  readonly database: string;
  readonly migrationsDir?: string;
  /**
   * The binding predates the UPPER_SNAKE rule and renaming it is a deploy-affecting change (the name is baked into
   * the deployed Worker's code and bindings). Requires `reason`. `rexezuge doctor` reports it as a WARN.
   */
  readonly legacyName?: true;
  /**
  Why the legacy name stays. Required with `legacyName`, rejected without it.
  */
  readonly reason?: string;
}

export interface ManifestKv {
  /**
  KV binding names the deployment needs (UPPER_SNAKE). `prepare-wrangler` adds any a hand-written config lacks and provisions
  their namespaces; a repo that declares none gets no KV binding and no namespace.
  */
  readonly bindings: readonly string[];
  /**
  Binding to namespace name, for a namespace that predates the kit's `<worker>-<binding>` convention. Keys must be listed in `bindings`.
  */
  readonly namespaceNames?: Readonly<Record<string, string>>;
  /**
   * Binding to the written reason a non-UPPER_SNAKE name stays (see {@link ManifestD1.legacyName}). Keys must be listed in
   * `bindings`; a binding named here may keep its legacy case, any other must be UPPER_SNAKE.
   */
  readonly legacyBindings?: Readonly<Record<string, string>>;
}

export interface ManifestWeb {
  /**
  The SPA is served by Cloudflare Pages.
  */
  readonly pages: boolean;
  /**
  The SPA shell is embedded into the worker (`spa-shell` scripts).
  */
  readonly spaShell: boolean;
  /**
  A **root** `package.json` script that builds the SPA, for a repo whose build has wrappers (`verify:tailwind && build`).
  CI and CD run `pnpm run <script>` instead of `pnpm --filter <scope>/web run build`.
  */
  readonly buildScript?: string;
  /**
  The Cloudflare Pages project, when it is not `<name>-web`. Wins over the `CLOUDFLARE_PAGES_PROJECT_NAME` variable.
  */
  readonly pagesProject?: string;
}

/**
 * One worker `prepare-wrangler` materializes: the committed template and the config it writes. Declared as
 * `features.workers`; absent means one worker (`apps/api/wrangler.template.jsonc` to `wrangler.jsonc`). List every
 * entry's `config` in `worker-cd.yml`'s `worker-configs` input as well, so each one is also deployed.
 */
export interface ManifestWorker {
  /**
  Repo-relative path of the committed template.
  */
  readonly template: string;
  /**
  Repo-relative path of the config written from it. Defaults to `wrangler.jsonc`; unique across `workers`.
  */
  readonly config?: string;
}

/**
 * A Secrets Store secret whose value cannot be generated: the operator supplies it (a Telegram bot token, a vendor
 * API key). `rexezuge init-secrets` creates it from the named environment variable when the store lacks it, and fails,
 * naming the variable, when that variable is unset or empty. An existing secret is never replaced.
 */
export interface ManifestSecret {
  readonly source: 'external';
  /**
   * The environment variable the value comes from: UPPER_SNAKE, and not a name the runner or the toolchain owns
   * (`CLOUDFLARE_*`, `GITHUB_*`, `NODE_*`, `PATH`, ...). In CD it is read from the `EXTERNAL_SECRETS_JSON` map
   * (this name to its value), which the workflow exposes to the `init-secrets` step only.
   */
  readonly env: string;
}

export interface ManifestFeatures {
  readonly d1?: ManifestD1;
  /**
  Secrets Store secrets by `secret_name`, for the ones `init-secrets` must not generate.
  */
  readonly secrets?: Readonly<Record<string, ManifestSecret>>;
  readonly kv?: ManifestKv;
  readonly workers?: readonly ManifestWorker[];
  readonly web?: ManifestWeb;
  readonly background?: boolean;
  readonly backupD1?: boolean;
  /**
  Durable Object class names.
  */
  readonly durableObjects?: readonly string[];
  /**
  Queue names.
  */
  readonly queues?: readonly string[];
  /**
  Workflow class names.
  */
  readonly workflows?: readonly string[];
  readonly email?: boolean;
  readonly android?: boolean;
}

/**
 * One dependency layer: a directory, and the other layers it may import.
 *
 * Everything not named in `mayImport` / `typeOnly` is banned, by package name
 * (`<scope>/<basename of dir>`, or `package`). `mayImport: []` isolates the layer
 * from the whole scope (`<scope>/*`).
 */
export interface ManifestLayer {
  readonly name: string;
  /**
  Repo-relative directory, no globs: `packages/backend-data`.
  */
  readonly dir: string;
  /**
  Package suffix when it is not the directory's basename.
  */
  readonly package?: string;
  /**
  Names of layers this layer may import.
  */
  readonly mayImport: readonly string[];
  /**
  Names of layers importable as `import type` only.
  */
  readonly typeOnly?: readonly string[];
  /**
  Extra external specifiers this layer may not import, e.g. `aws4fetch`.
  */
  readonly forbid?: readonly string[];
  /**
  Message for `forbid`; defaults to a generic one.
  */
  readonly forbidMessage?: string;
  /**
  May import `hono`/`chanfana` (and hand-build error envelopes).
  */
  readonly http?: boolean;
  /**
  Browser code: may use `console`, and lints with browser globals.
  */
  readonly browser?: boolean;
}

export interface ManifestCoverage {
  readonly lines: number;
  readonly branches: number;
  readonly functions: number;
  readonly statements: number;
}

export interface ManifestQuality {
  readonly coverage?: ManifestCoverage;
  readonly godFiles?: { readonly soft: number; readonly hard: number };
}

/**
 * A workflow file the repo owns and `rexezuge doctor` therefore does not require to be a thin caller of an SDK reusable
 * workflow (an Android build, a store upload). It is exempt from that one check only. The CI/CD callers and every other
 * file `rexezuge sync` generates can never be declared: see {@link GENERATED_WORKFLOW_FILES}.
 */
export interface ManifestRepoOwnedWorkflow {
  /**
  The file name under `.github/workflows/`, e.g. `android-build.yml` (no directory).
  */
  readonly file: string;
  /**
  Why this pipeline cannot be a caller. Required and non-empty: it is shown in the doctor report.
  */
  readonly reason: string;
}

export interface ManifestWorkflows {
  readonly repoOwned?: readonly ManifestRepoOwnedWorkflow[];
}

export interface FamilyManifest {
  readonly $schema?: string;
  readonly name: string;
  /**
  npm scope with the `@`, e.g. `@mail-meow`.
  */
  readonly scope: string;
  readonly features?: ManifestFeatures;
  readonly layers?: readonly ManifestLayer[];
  readonly quality?: ManifestQuality;
  /**
  Workflow files the repo owns (exempt from the `workflows.callers` doctor check, and nothing else).
  */
  readonly workflows?: ManifestWorkflows;
  /**
  Repo-specific settings, namespaced by key. Never read by the kit.
  */
  readonly extensions?: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

export type ManifestValidation =
  { readonly ok: true; readonly manifest: FamilyManifest } | { readonly ok: false; readonly errors: string[] };

/**
Thrown by {@link loadManifest} and {@link parseManifest}; `errors` has one line per problem.
*/
export class ManifestError extends Error {
  readonly errors: readonly string[];
  constructor(source: string, errors: readonly string[]) {
    super(`${source} is not a valid family manifest:\n${errors.map((line) => `  - ${line}`).join('\n')}`);
    this.name = 'ManifestError';
    this.errors = errors;
  }
}

/**
Parse JSONC text and validate it. Throws {@link ManifestError}.
*/
export function parseManifest(text: string, source: string = MANIFEST_FILENAME): FamilyManifest {
  const syntax: ParseError[] = [];
  const value: unknown = parseJsonc(text, syntax, { allowTrailingComma: true });
  if (syntax.length > 0) {
    throw new ManifestError(
      source,
      syntax.map((error) => `syntax error at offset ${error.offset}: ${printParseErrorCode(error.error)}`),
    );
  }
  const result = validateManifest(value);
  if (!result.ok) throw new ManifestError(source, result.errors);
  return result.manifest;
}

/**
 * Load `<root>/.rexezuge.jsonc`. Returns `null` when the file is absent (the
 * repo has not adopted a manifest) and throws {@link ManifestError} when it is
 * present but invalid: a broken manifest must fail the gate, not fall back.
 */
export function loadManifest(root: string): FamilyManifest | null {
  const file = path.join(root, MANIFEST_FILENAME);
  if (!existsSync(file)) return null;
  return parseManifest(readFileSync(file, 'utf8'), file);
}

/**
 * The manifest's coverage floor for a vitest config, or `undefined` when the
 * repo has no manifest or declares none. `root` is what the factories take: a
 * directory path or a `file:` URL (`new URL('.', import.meta.url).href`).
 */
export function manifestCoverageThresholds(root: string): ManifestCoverage | undefined {
  const dir = root.startsWith('file:') ? fileURLToPath(root) : root;
  return loadManifest(dir)?.quality?.coverage;
}
