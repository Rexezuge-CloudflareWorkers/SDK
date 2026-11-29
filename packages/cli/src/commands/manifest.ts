import { parseCommand } from '../args.ts';
import { UsageError } from '../io.ts';
import type { Io } from '../io.ts';
import { planFor } from '../manifest-plan.ts';
import { loadRepo } from '../repo.ts';

/**
 * `rexezuge manifest [--json]`: the validated `.rexezuge.jsonc` and the plan the reusable workflows derive from it
 * (which jobs run, the D1 binding, the SPA filter). Exit 1 when the manifest is missing or invalid, because a workflow
 * that cannot read its plan must fail instead of guessing.
 */
export function manifestCommand(args: readonly string[], io: Io): number {
  const { cwd, json, positionals } = parseCommand(args, {} as const);
  if (positionals.length > 0) throw new UsageError(`manifest takes no arguments, got: ${positionals.join(' ')}`);
  const repo = loadRepo(cwd);
  if (repo.manifestError !== null) {
    io.err(`manifest is invalid: ${repo.manifestError}`);
    return 1;
  }
  if (repo.manifest === null) {
    io.err('no .rexezuge.jsonc found; the reusable workflows read it (rexezuge sync --write, or create-worker, writes one).');
    return 1;
  }
  const plan = planFor(repo.manifest, repo);
  if (json) {
    io.out(JSON.stringify({ manifest: repo.manifest, plan }, null, 2));
    return 0;
  }
  io.out(`${repo.manifest.name} (${repo.manifest.scope})`);
  const features = Object.entries({
    d1: plan.d1 ? `${plan.d1Binding} (${plan.d1Database})` : false,
    web: plan.web ? (plan.pages ? 'pages' : 'worker') : false,
    spaShell: plan.spaShell,
    background: plan.background,
    backupD1: plan.backupD1,
    locales: plan.locales,
    integration: plan.integration,
    webTests: plan.webTests,
  });
  for (const [key, value] of features) io.out(`  ${key}: ${value === false ? 'off' : value === true ? 'on' : value}`);
  io.out(`ci jobs: ${plan.jobs.join(', ')}`);
  return 0;
}
