import { applyEdits, modify } from 'jsonc-parser';
import { vendoredFiles, VENDORED_RULES } from '../doctor/checks/vendored.ts';
import type { Repo } from '../repo.ts';
import type { Plan } from './plan.ts';

const SCRIPT_SOURCE = /\.(?:[cm]?ts|tsx)$/;

/**
 * Remove the orphaned script tooling a vendored-script removal leaves behind: `scripts/tsconfig.json` and the
 * `typecheck:scripts` script. Only when no TypeScript file remains under `scripts/` once the plan is applied; a
 * repo that still has its own script keeps the tsconfig that typechecks it.
 */
function pruneScriptsTooling(repo: Repo, plan: Plan): void {
  const remaining = repo.files.filter((file) => file.startsWith('scripts/') && SCRIPT_SOURCE.test(file) && plan.read(file) !== null);
  if (remaining.length > 0) return;
  if (plan.read('scripts/tsconfig.json') !== null) plan.delete('scripts/tsconfig.json', 'orphaned: scripts/ has no TypeScript left');
  const text = plan.read('package.json');
  const scripts = repo.packages.find((pkg) => pkg.path === 'package.json')?.json?.['scripts'] as Record<string, unknown> | undefined;
  if (text === null || scripts?.['typecheck:scripts'] === undefined) return;
  const edits = modify(text, ['scripts', 'typecheck:scripts'], undefined, {
    formattingOptions: { insertSpaces: true, tabSize: 2, eol: '\n' },
  });
  plan.write('package.json', applyEdits(text, edits), 'remove the typecheck:scripts script (scripts/ is empty of TypeScript)');
  const chained = Object.entries(scripts).filter(
    ([name, value]) => name !== 'typecheck:scripts' && String(value).includes('typecheck:scripts'),
  );
  for (const [name] of chained) plan.note(`package.json script "${name}" still runs typecheck:scripts; remove that call`);
}

/**
 * Delete the vendored copies of `prepare-wrangler-config` / `init-secrets` (the kit's `rexezuge prepare-wrangler` /
 * `init-secrets` replace them), then the tooling they leave orphaned.
 */
export function vendoredScriptFixes(keys: readonly string[]): (repo: Repo, plan: Plan) => void {
  return (repo, plan) => {
    for (const rule of VENDORED_RULES) {
      if (!keys.includes(rule.key)) continue;
      for (const file of vendoredFiles(repo, rule)) plan.delete(file, `vendored ${rule.key}: replaced by the rexezuge command`);
    }
    pruneScriptsTooling(repo, plan);
  };
}
