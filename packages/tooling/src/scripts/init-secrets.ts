/**
 * Create the Secrets Store entries declared in `wrangler.jsonc`, generating a fresh
 * value for each one that does not exist yet.
 *
 * Provenance: Edge-Sonic's `scripts/deploy/init-secrets.ts` and Durable-DAV's
 * `scripts/init-secrets.ts`, converged. Both record the same two defects that hid
 * a broken deploy for a whole release, and both fixes are carried over.
 *
 * ### Why this script exists at all
 *
 * A `secrets_store_secrets` binding fails the deploy unless the named secret
 * already exists inside the named store. Nothing creates it: Cloudflare will not
 * generate a value, and the template cannot carry one. So this script is the only
 * thing standing between a fresh account and a deploy that cannot succeed.
 *
 * ### The two defects that hid a broken deploy
 *
 * **The generator list was stale.** Durable-DAV's copy carried an allowlist of
 * exact names from the repository it was inherited from, all deleted when the repo
 * was renamed, so the very first iteration threw `Unknown secret` and never created
 * anything. So the rule here is the secret's **name shape**, not a list of names:
 * `*-encryption-key` gets a generated AES-GCM key and `*-signing-secret` gets 32
 * random bytes. Adding a secret to the template is then a one-line change needing
 * no matching edit here, which is the property the exact-name list did not have.
 *
 * **The throw was swallowed.** The original ended in `main().catch(console.error)`.
 * `console.error` returns `undefined` and never sets an exit status, so the process
 * exited **0** and CI marked the step green — the failure only surfaced one step
 * later, as an unexplainable `wrangler deploy` failure. Hence: the whole plan is
 * validated **before** any Cloudflare call, and a rejection reaches the runner as
 * a non-zero exit with a workflow annotation.
 *
 * ### Create-if-absent is a correctness property, not laziness
 *
 * An existing secret is left untouched. A replication encryption key seals every
 * remote target's credential; regenerating it on a redeploy would strand them all
 * as undecryptable. Rotation has to be a deliberate act with a re-encrypt path,
 * not a side effect of deploying.
 *
 * Requires a materialized `wrangler.jsonc` — run
 * `scripts/prepare-wrangler-config.ts` first. Fails rather than skipping when the
 * config is missing, because a step reporting "Secret initialization complete"
 * having created nothing is worse than a named error.
 *
 * ### Secrets the operator supplies
 *
 * Some secrets have no generator because the value exists outside the account (a Telegram bot token). The manifest
 * declares them: `features.secrets: { "telegram-bot-token": { "source": "external", "env": "TG_BOT_TOKEN" } }`. When
 * the store lacks the secret, its value is read from that environment variable and created like any other; when the
 * variable is unset or empty the step fails naming the **variable** (never its value). In CD the value comes from
 * the `EXTERNAL_SECRETS_JSON` map (variable name to value) that `worker-cd.yml` hands to this step only: only the
 * declared names are ever read from it, nothing in it is exported into the environment, and neither it nor the declared
 * variables reach the `wrangler` child processes. The value travels on stdin and is never printed, logged or put in an
 * error message (a malformed map is reported without quoting it). An existing secret is untouched, so the variable is
 * only needed on the first deploy.
 *
 * A config that declares **no** `secrets_store_secrets` entries is a different
 * case: the repo simply has no Secrets Store bindings, which is normal — a fresh
 * `create-worker` scaffold is one. CD runs this step unconditionally, so treating
 * "none declared" as a failure would make every such repo undeployable. It is a
 * named no-op instead; a missing or malformed config, a binding without a store or
 * secret name, and an unknown generator still fail.
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { parse } from 'jsonc-parser';
import { isEntrypoint } from './lib/entrypoint.ts';
import { fail } from './lib/github-actions.ts';
import { isEmptySecretsStoreListing, parseWranglerNames } from './lib/wrangler-table.ts';
import { loadManifest } from '../manifest.ts';
import type { ManifestSecret } from '../manifest.ts';
import { configPath, withWranglerPaths, type WranglerConfig } from './wrangler-config/types.ts';

/**
 * The secret names the AES-GCM key generator produces, matched by **shape**.
 *
 * Keyed on the suffix because the alternative is the exact-name map that went
 * stale. See the header: a template naming `*-encryption-key` is then a one-line
 * change with no matching edit here, and a new secret breaks the deploy loudly
 * instead of silently.
 */
const ENCRYPTION_KEY_SUFFIX = '-encryption-key';

/**
The secret names the random signing secret generator produces.
*/
const SIGNING_SECRET_SUFFIX = '-signing-secret';

/**
A 256-bit AES-GCM key, base64-encoded — the shape the worker's crypto layer accepts.
*/
async function generateAESGCMKey(): Promise<string> {
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const exported = await crypto.subtle.exportKey('raw', key);
  // Chunked rather than spread: `String.fromCharCode(...bytes)` passes 32 arguments,
  // which is fine today and is a stack overflow the day the key is longer.
  let binary = '';
  for (const byte of new Uint8Array(exported)) {
    binary += String.fromCodePoint(byte);
  }
  return btoa(binary);
}

/**
A 256-bit random signing secret for internal self-calls, hex-encoded.
*/
function generateSigningSecret(): Promise<string> {
  let hex = '';
  for (const byte of crypto.getRandomValues(new Uint8Array(32))) {
    hex += byte.toString(16).padStart(2, '0');
  }
  return Promise.resolve(hex);
}

/**
 * The generator for a secret name, chosen by the name's shape.
 *
 * A name matching neither is still refused rather than given a guess: the generator
 * is not the only thing that has to be right, and an unusable value that looks
 * provisioned is worse than a failure.
 */
function generatorFor(secretName: string): () => Promise<string> {
  if (secretName.endsWith(ENCRYPTION_KEY_SUFFIX)) return generateAESGCMKey;
  if (secretName.endsWith(SIGNING_SECRET_SUFFIX)) return generateSigningSecret;
  throw new Error(
    `Unknown secret: ${secretName}. Name it '*-encryption-key' for a generated 32-byte AES-GCM key, ` +
      `or '*-signing-secret' for 32 random bytes, and teach this script the shape if neither fits.`,
  );
}

/**
Whether this script can produce a value for `secretName`.
*/
function canProvisionSecret(secretName: string): boolean {
  try {
    generatorFor(secretName);
    return true;
  } catch {
    return false;
  }
}

/**
The pass-through of externally supplied values: a JSON map from environment variable name to value.
*/
const EXTERNAL_SECRETS_ENV = 'EXTERNAL_SECRETS_JSON';

/**
 * The environment the `wrangler` children get: ours, minus the external-secret carriers, so a value meant for this
 * script cannot leak into a subprocess that never needs it.
 */
function childEnvironment(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  delete env[EXTERNAL_SECRETS_ENV];
  for (const secret of Object.values(declaredSecrets)) delete env[secret.env];
  return env;
}

/**
The manifest's external secrets for the run in progress (read once by `main`).
*/
let declaredSecrets: Readonly<Record<string, ManifestSecret>> = {};

/**
 * Read the `EXTERNAL_SECRETS_JSON` map. Absent or empty is "none supplied"; anything that is not a JSON object of
 * strings fails with a static message, because the parser's own message quotes the input.
 */
function readExternalMap(raw: string | undefined): Readonly<Record<string, string>> {
  if (raw === undefined || raw.trim() === '') return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`${EXTERNAL_SECRETS_ENV} is not valid JSON; expected an object mapping variable names to values.`);
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error(`${EXTERNAL_SECRETS_ENV} must be a JSON object mapping variable names to values.`);
  }
  return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
}

/**
 * The value of an external secret: its declared variable in the environment, else its entry in the
 * `EXTERNAL_SECRETS_JSON` map. Throws, naming the variable only, when neither holds a non-empty value.
 */
function externalValue(secretName: string, secret: ManifestSecret, map: Readonly<Record<string, string>>): string {
  const direct = process.env[secret.env];
  if (direct !== undefined && direct !== '') return direct;
  const mapped = Object.hasOwn(map, secret.env) ? map[secret.env] : undefined;
  if (mapped !== undefined && mapped !== '') return mapped;
  throw new Error(
    `External secret "${secretName}" is not in the Secrets Store and ${secret.env} is not set or is empty. ` +
      `Set ${secret.env} (in CD: add "${secret.env}" to the ${EXTERNAL_SECRETS_ENV} repository secret) for the first deploy.`,
  );
}

/**
 * Runs a wrangler subcommand, optionally feeding `input` on stdin.
 *
 * Arguments are passed as an argv array rather than interpolated into a shell
 * string, so a value containing shell metacharacters cannot alter the command.
 */
function wrangler(args: readonly string[], input?: string): string {
  try {
    // eslint-disable-next-line sonarjs/no-os-command-from-path
    return execFileSync('pnpm', ['exec', 'wrangler', ...args], {
      env: childEnvironment(),
      encoding: 'utf8',
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
      ...(input !== undefined && { input }),
    });
  } catch (error: unknown) {
    const maybeProcessError = error as { stdout?: string | Buffer; stderr?: string | Buffer; message?: string };
    const stdout: string = maybeProcessError.stdout ? maybeProcessError.stdout.toString() : '';
    const stderr: string = maybeProcessError.stderr ? maybeProcessError.stderr.toString() : '';
    throw new Error(`Command failed: pnpm exec wrangler ${args.join(' ')}\n${stdout}${stderr || maybeProcessError.message || ''}`);
  }
}

function parseWranglerConfig(): WranglerConfig {
  if (!existsSync(configPath())) {
    throw new Error(
      `${configPath()} not found. Run scripts/prepare-wrangler-config.ts first — it is what creates the file this script reads.`,
    );
  }
  // `parse` is error-tolerant and returns a partial object, so an empty result means
  // malformed JSON rather than "no secrets declared". Treating that as an empty list
  // would report success having created nothing.
  const config = parse(readFileSync(configPath(), 'utf8')) as WranglerConfig;
  if (config.secrets_store_secrets === undefined && Object.keys(config).length === 0) {
    throw new Error(`${configPath()} is empty or not valid JSONC. Run scripts/prepare-wrangler-config.ts to regenerate it.`);
  }
  return config;
}

/**
One secret to create, as the plan names it.
*/
interface PlannedSecret {
  storeId: string;
  secretName: string;
  /**
  Present for an operator-supplied secret: where its value comes from.
  */
  external?: ManifestSecret;
}

/**
 * Turn the config's bindings into a validated work list.
 *
 * Every entry is checked *before* the first Cloudflare call, so an
 * unprovisionable secret fails the step in milliseconds instead of after some other
 * secret has already been created.
 */
function planSecrets(config: WranglerConfig): PlannedSecret[] {
  const plan: PlannedSecret[] = [];
  for (const [index, secret] of (config.secrets_store_secrets ?? []).entries()) {
    const label = secret.binding ?? `index ${index}`;
    const storeId = secret.store_id;
    const secretName = secret.secret_name;
    if (storeId === undefined || storeId === '' || secretName === undefined || secretName === '') {
      throw new Error(
        `secrets_store_secrets[${index}] ("${label}") needs both store_id and secret_name; ` +
          'store_id is normally filled in by scripts/prepare-wrangler-config.ts.',
      );
    }
    const external = Object.hasOwn(declaredSecrets, secretName) ? declaredSecrets[secretName] : undefined;
    if (external === undefined && !canProvisionSecret(secretName)) {
      throw new Error(
        `No generator for secret "${secretName}" (binding "${label}"). If the operator supplies its value, declare it ` +
          `in the manifest: features.secrets.${secretName} = { "source": "external", "env": "<VARIABLE>" }.`,
      );
    }
    plan.push({ storeId, secretName, ...(external !== undefined && { external }) });
  }
  return plan;
}

/**
 * List the secret names present in a store.
 *
 * Returns `undefined` when the listing itself failed, which is deliberately
 * distinct from an empty set: a transient CLI failure must not be read as "the
 * secret is missing" and cause a duplicate insert over a live value. An empty store
 * *is* a confirmed absence, so it maps to an empty set rather than `undefined`.
 *
 * The name is taken exactly. `output.includes(secretName)` is not a membership test:
 * `my-replication-encryption-key-2` satisfies a search for
 * `my-replication-encryption-key`, so a store holding only the suffixed entry would
 * report the unsuffixed one as already present and it would never be created.
 */
function listSecretNames(storeId: string): Set<string> | undefined {
  let output: string;
  try {
    output = wrangler(['secrets-store', 'secret', 'list', storeId, '--remote']);
  } catch (error: unknown) {
    if (isEmptySecretsStoreListing(error)) {
      console.log(`Secrets Store ${storeId} is empty`);
      return new Set();
    }
    console.warn(`Unable to list secrets in store ${storeId}:`, error instanceof Error ? error.message : 'unknown error');
    return undefined;
  }
  return parseWranglerNames(output);
}

function createSecret(storeId: string, secretName: string, secretValue: string): void {
  console.log(`Creating secret: ${secretName}`);
  // The value goes in on stdin, never as an argv entry: an argv is visible to every
  // process on the runner through `ps`, and the previous
  // `echo "${value}" | wrangler … ${name}` also broke on `"`, `$`, backticks and
  // newlines.
  wrangler(['secrets-store', 'secret', 'create', storeId, '--name', secretName, '--scopes', 'workers', '--remote'], secretValue);
}

export async function main(): Promise<void> {
  console.log('Initializing Cloudflare secrets...');
  // One pass per manifest worker (`features.workers`), or the one default config.
  const features = loadManifest(process.cwd())?.features;
  declaredSecrets = features?.secrets ?? {};
  const workers = features?.workers ?? [{}];
  let planned = 0;
  for (const worker of workers) planned += await withWranglerPaths(worker, initializeOne);
  if (planned === 0) {
    // A repo without Secrets Store bindings is normal, not broken. Say what happened
    // rather than claiming "complete": the notice names the reason, and CD still
    // runs the step unconditionally.
    console.log('No secrets_store_secrets entries declared; nothing to initialize.');
    return;
  }
  console.log('Secret initialization complete');
}

/**
 * Initialize the secrets one config declares; returns how many it declares.
 */
async function initializeOne(): Promise<number> {
  const config = parseWranglerConfig();
  const plan = planSecrets(config);

  const listedByStore = new Map<string, Set<string> | undefined>();
  const externalMap = plan.some((entry) => entry.external !== undefined) ? readExternalMap(process.env[EXTERNAL_SECRETS_ENV]) : {};

  for (const { storeId, secretName, external } of plan) {
    if (!listedByStore.has(storeId)) {
      listedByStore.set(storeId, listSecretNames(storeId));
    }
    const existing = listedByStore.get(storeId);
    if (existing === undefined) {
      // Refuse to guess: creating a secret we could not read back risks overwriting
      // a live value with a freshly generated one.
      throw new Error(`Could not list secrets in store ${storeId}; refusing to create ${secretName} without confirming it is absent.`);
    }
    if (existing.has(secretName)) {
      console.log(`Secret ${secretName} already exists; leaving it untouched.`);
      continue;
    }
    createSecret(
      storeId,
      secretName,
      external === undefined ? await generatorFor(secretName)() : externalValue(secretName, external, externalMap),
    );
    existing.add(secretName);
  }
  return plan.length;
}

// Top-level await rather than `.catch(console.error)`, so a rejected `main` surfaces
// as a stack trace with its cause intact and the process exits non-zero. Either way
// the exit status has to be right: this runs in the deploy pipeline, and swallowing
// the rejection reported a failed key bootstrap as a green step.
if (isEntrypoint(import.meta.url)) {
  try {
    await main();
  } catch (error: unknown) {
    fail(error instanceof Error ? `Secret initialization failed: ${error.message}` : String(error));
  }
}
