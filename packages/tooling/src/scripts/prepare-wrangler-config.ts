/**
 * Materialize `wrangler.jsonc` and provision what it refers to.
 *
 * Provenance: Durable-DAV's `scripts/prepare-wrangler-config.ts` and Edge-Sonic's
 * `scripts/deploy/prepare-wrangler-config.ts`, converged. The five ordered calls
 * live in `wrangler-config/`: read or copy the config, refuse one older than the
 * template requires, apply the caller's patches, then create whatever resources it
 * names and write their real ids over the placeholders. This file is only the
 * order; it has nothing else to do.
 *
 * Run by the deploy job before `wrangler deploy`, and by the backup workflow
 * before `wrangler d1 export` — so the database a backup covers is resolved from
 * the same config the deploy targets, with no second `D1_DATABASE_ID` secret to
 * keep in sync.
 *
 * The one thing it does beyond calling is publish what
 * `provisionWranglerResources` created, which the backup workflow reads to refuse
 * exporting a database that did not exist until this run.
 *
 * Usage, from the repo root:
 *
 * ```bash
 * pnpm exec tsx scripts/prepare-wrangler-config.ts
 * ```
 *
 * Environment:
 *
 * - `WRANGLER_JSONC` — the whole config, as a repository variable. When set it is
 *   written verbatim instead of copying the template.
 * - `WRANGLER_PATCH_JSON` — top-level keys merged into the config.
 * - `WRANGLER_VARS_PATCH_JSON` — `vars` entries merged into the config.
 *
 * Template coverage is always checked: after the patches, the config must declare every binding, Durable Object
 * class, cron, var and required secret the template declares (presence only, never values), or the run fails before
 * anything is provisioned. `main({ check: true })` (`rexezuge prepare-wrangler --check`) does only that, against the
 * `wrangler.jsonc` already on disk: it writes nothing, provisions nothing and needs no network, so it is safe in a
 * `pre-deploy` step or locally.
 *
 * Template and config paths are relative to the repo root (the working directory), not to the file that names them.
 * Templates come from the manifest's `features.workers` (`template`, and `config` to write; default
 * `apps/api/wrangler.template.jsonc` to `wrangler.jsonc`). KV bindings come from the manifest's `features.kv` (none declared: none added).
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { loadManifest } from '../manifest.ts';
import type { FamilyManifest } from '../manifest.ts';
import { setOutput } from './lib/github-actions.ts';
import { applyTopLevelPatch, applyVarsPatch, ensureMinimumConfigVersion, prepareConfigFile } from './wrangler-config/patches.ts';
import { configPath, templatePath, withWranglerPaths } from './wrangler-config/types.ts';
import { ensureConfigCoversTemplate } from './wrangler-config/coverage.ts';
import { provisionWranglerResources } from './wrangler-config/resources.ts';
import { isEntrypoint } from './lib/entrypoint.ts';

/**
 * Materialize and provision. Reads `process.env` and `process.cwd()` (the config paths
 * resolve when `wrangler-config/types.ts` is first imported, so a caller changing
 * directory must do so before importing this module). Returns the created resources.
 */
export function main(options: { check?: boolean } = {}): string[] {
  // Manifest-driven: each `features.workers` entry is prepared in turn; none declared is the one default worker.
  const manifest = loadManifest(process.cwd());
  const workers = manifest?.features?.workers ?? [{}];
  if (workers.length > 1 && process.env['WRANGLER_JSONC']?.trim()) {
    throw new Error('WRANGLER_JSONC holds one config, but features.workers declares several; use WRANGLER_PATCH_JSON instead.');
  }
  if (options.check === true) {
    for (const worker of workers) withWranglerPaths(worker, checkOne);
    console.log('Wrangler configuration covers its template.');
    return [];
  }
  const created = workers.flatMap((worker) => withWranglerPaths(worker, () => prepareOne(manifest)));

  // Published as a step output rather than only printed. The backup workflow needs
  // to know whether the D1 database *existed* or was created moments ago: a fresh one
  // holds no user data, and uploading that empty dump every night is a false sense
  // of safety. The alternative — re-reading the placeholder id out of
  // `wrangler.jsonc` — is unreachable, because `provisionWranglerResources` patches
  // the placeholder away before the reader ever runs.
  setOutput('created', [...new Set(created)].join(','));
  console.log('Wrangler configuration is ready.');
  return created;
}

/**
 * The template must exist where the manifest says, resolved from the repo root. Checked up front so a template path
 * written relative to the wrangler file (the common mistake) names itself instead of failing as an opaque ENOENT.
 */
function requireTemplate(): void {
  if (!existsSync(templatePath())) {
    throw new Error(
      `wrangler template not found at ${path.relative(process.cwd(), templatePath())}. Template and config paths are relative to the repo root (${process.cwd()}), not to the file that names them.`,
    );
  }
}

function checkOne(): void {
  requireTemplate();
  if (!existsSync(configPath())) {
    throw new Error(`${path.relative(process.cwd(), configPath())} does not exist; run \`rexezuge prepare-wrangler\` first.`);
  }
  ensureConfigCoversTemplate(templatePath(), configPath(), path.relative(process.cwd(), templatePath()));
}

function prepareOne(manifest: FamilyManifest | null): string[] {
  requireTemplate();
  prepareConfigFile();
  ensureMinimumConfigVersion();
  applyTopLevelPatch();
  applyVarsPatch();
  ensureConfigCoversTemplate(templatePath(), configPath(), path.relative(process.cwd(), templatePath()));
  // KV is manifest-driven: a repo that declares no `features.kv` gets no KV binding and no namespace (no phantom CACHE).
  const kv = manifest?.features?.kv;
  return provisionWranglerResources({
    namespaceNames: { ...kv?.namespaceNames },
    requiredKvBindings: kv?.bindings ?? [],
  });
}

if (isEntrypoint(import.meta.url)) {
  main({ check: process.argv.includes('--check') });
}
