/**
 * Template coverage: the materialized config must declare everything the template declares.
 *
 * Provenance: Mail-Bee's and Mail-Otter's `scripts/deploy/check-wrangler-coverage.ts` (`ensureConfigCoversTemplate`),
 * generalised so a repo no longer lists its own binding kinds.
 *
 * A `WRANGLER_JSONC` override outlives the template it was copied from: a fork that gained a binding can carry a
 * config that never did, and nothing injects a missing binding at deploy time. The worker deploys, and the path that
 * needed the queue, workflow, Durable Object or secret is silently dead.
 *
 * "Coverage" means: for every resource the template declares, the config declares one with the same identity.
 * Identity is the binding (or Durable Object `name`, Durable Object migration class, var name, required secret
 * name), never the value: a deployment supplies its own ids, domains and audiences. Only presence is compared, so a
 * config may declare more than the template (that is what the patches are for). The comparison is generic. Every
 * top-level array of objects keyed by `binding` or `name` (`d1_databases`, `r2_buckets`, `send_email`, `services`,
 * `vectorize`, `hyperdrive`, `analytics_engine_datasets`, ...) and every top-level object carrying a `binding`
 * (`ai`, `browser`, `images`, ...) is covered without the kit knowing the kind, so a binding Cloudflare adds later
 * cannot slip past it. The nested kinds are listed explicitly.
 */
import { readFileSync } from 'node:fs';
import { parse } from 'jsonc-parser';

/**
One field of the config the template declares, and the identities the config is missing for it.
*/
export interface CoverageGap {
  field: string;
  missing: string[];
}

type Json = Record<string, unknown>;

/**
Top-level keys that hold settings, not resources. They are never compared.
*/
const NOT_RESOURCES = new Set([
  '$schema',
  '$version',
  '$minimumVersion',
  'name',
  'main',
  'account_id',
  'compatibility_date',
  'compatibility_flags',
  'workers_dev',
  'preview_urls',
  'routes',
  'route',
  'observability',
  'upload_source_maps',
  'minify',
  'keep_vars',
  'placement',
  'limits',
  'logpush',
  'assets',
  'triggers',
  'build',
  'env',
  'dev',
  'tail_consumers',
]);

function isObject(value: unknown): value is Json {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function strings(values: Iterable<unknown>): string[] {
  return [...values].filter((value): value is string => typeof value === 'string');
}

function identity(entry: unknown): string | undefined {
  if (!isObject(entry)) return undefined;
  const key = entry['binding'] ?? entry['name'];
  return typeof key === 'string' ? key : undefined;
}

/**
 * Every identity a config declares, by field. Nested kinds are named; everything else is discovered.
 */
function collect(config: unknown): Map<string, string[]> {
  const fields = new Map<string, string[]>();
  if (!isObject(config)) return fields;
  const put = (field: string, keys: string[]): void => {
    if (keys.length > 0) fields.set(field, keys);
  };

  for (const [key, value] of Object.entries(config)) {
    if (
      NOT_RESOURCES.has(key) ||
      key === 'vars' ||
      key === 'secrets' ||
      key === 'durable_objects' ||
      key === 'queues' ||
      key === 'migrations'
    )
      continue;
    if (Array.isArray(value)) {
      put(`${key}[]`, strings((value as unknown[]).map(identity)));
    } else if (isObject(value) && typeof value['binding'] === 'string') {
      put(`${key}.binding`, [value['binding']]);
    }
  }

  const durable = isObject(config['durable_objects']) ? config['durable_objects']['bindings'] : undefined;
  if (Array.isArray(durable)) put('durable_objects.bindings[].name', strings((durable as unknown[]).map(identity)));

  const queues = isObject(config['queues']) ? config['queues'] : {};
  if (Array.isArray(queues['producers'])) {
    put('queues.producers[].binding', strings((queues['producers'] as unknown[]).map(identity)));
  }
  if (Array.isArray(queues['consumers'])) {
    put('queues.consumers[].queue', strings((queues['consumers'] as unknown[]).map((c) => (isObject(c) ? c['queue'] : undefined))));
  }

  // A Durable Object bound without its migrated class breaks exactly like a missing binding.
  if (Array.isArray(config['migrations'])) {
    const classes = (config['migrations'] as unknown[]).flatMap((migration) =>
      isObject(migration)
        ? ['new_classes', 'new_sqlite_classes'].flatMap((list) =>
            Array.isArray(migration[list]) ? strings(migration[list] as unknown[]) : [],
          )
        : [],
    );
    put('migrations[].new_classes', classes);
  }

  // A cron trigger the config lost is a scheduled path that silently never fires.
  const crons = isObject(config['triggers']) ? config['triggers']['crons'] : undefined;
  if (Array.isArray(crons)) put('triggers.crons', strings(crons as unknown[]));

  if (isObject(config['vars'])) put('vars', Object.keys(config['vars']));
  const secrets = isObject(config['secrets']) ? config['secrets']['required'] : undefined;
  if (Array.isArray(secrets)) put('secrets.required', strings(secrets as unknown[]));
  return fields;
}

/**
 * Every binding, class, var or required secret the template declares and the config does not, all at once so
 * one run names the whole resync.
 */
export function findCoverageGaps(template: unknown, config: unknown): CoverageGap[] {
  const present = collect(config);
  return [...collect(template)].flatMap(([field, keys]) => {
    const carried = new Set(present.get(field));
    const missing = keys.filter((key) => !carried.has(key));
    return missing.length > 0 ? [{ field, missing }] : [];
  });
}

/**
 * Throw when the config at `configFile` does not cover the template at `templateFile`. The message names the
 * fields, never a value from either file.
 */
export function ensureConfigCoversTemplate(templateFile: string, configFile: string, displayTemplate: string = templateFile): void {
  const gaps = findCoverageGaps(parse(readFileSync(templateFile, 'utf8')), parse(readFileSync(configFile, 'utf8')));
  if (gaps.length === 0) return;
  const detail = gaps.map((gap) => `  - ${gap.field}: ${gap.missing.join(', ')}`).join('\n');
  const varHint = gaps.some((gap) => gap.field === 'vars')
    ? ' Vars can also be supplied without replacing the whole file, via WRANGLER_VARS_PATCH_JSON.'
    : '';
  throw new Error(
    `wrangler config is missing bindings, vars or secrets that ${displayTemplate} declares:\n${detail}\nRegenerate it from ${displayTemplate}.${varHint}`,
  );
}
