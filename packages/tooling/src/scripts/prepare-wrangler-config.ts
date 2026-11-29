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
 * Templates come from the manifest's `features.workers` (`template`, and `config` to write; default
 * `apps/api/wrangler.template.jsonc` to `wrangler.jsonc`). KV bindings come from the manifest's `features.kv` (none declared: none added).
 */
import { loadManifest } from '../manifest.ts';
import type { FamilyManifest } from '../manifest.ts';
import { setOutput } from './lib/github-actions.ts';
import { applyTopLevelPatch, applyVarsPatch, ensureMinimumConfigVersion, prepareConfigFile } from './wrangler-config/patches.ts';
import { withWranglerPaths } from './wrangler-config/types.ts';
import { provisionWranglerResources } from './wrangler-config/resources.ts';
import { isEntrypoint } from './lib/entrypoint.ts';

/**
 * Materialize and provision. Reads `process.env` and `process.cwd()` (the config paths
 * resolve when `wrangler-config/types.ts` is first imported, so a caller changing
 * directory must do so before importing this module). Returns the created resources.
 */
export function main(): string[] {
  // Manifest-driven: each `features.workers` entry is prepared in turn; none declared is the one default worker.
  const manifest = loadManifest(process.cwd());
  const workers = manifest?.features?.workers ?? [{}];
  if (workers.length > 1 && process.env['WRANGLER_JSONC']?.trim()) {
    throw new Error('WRANGLER_JSONC holds one config, but features.workers declares several; use WRANGLER_PATCH_JSON instead.');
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

function prepareOne(manifest: FamilyManifest | null): string[] {
  prepareConfigFile();
  ensureMinimumConfigVersion();
  applyTopLevelPatch();
  applyVarsPatch();
  // KV is manifest-driven: a repo that declares no `features.kv` gets no KV binding and no namespace (no phantom CACHE).
  const kv = manifest?.features?.kv;
  return provisionWranglerResources({
    namespaceNames: { ...kv?.namespaceNames },
    requiredKvBindings: kv?.bindings ?? [],
  });
}

if (isEntrypoint(import.meta.url)) {
  main();
}
