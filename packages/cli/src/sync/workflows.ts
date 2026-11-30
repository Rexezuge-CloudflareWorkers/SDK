import { mapCallerSecrets } from '../caller-secrets.ts';
import { inheritingCallers } from '../doctor/checks/caller-secrets.ts';
import { WORKFLOW_REF } from '../workflow-callers.ts';
import { callerFile, callerKindForFile, renderCaller } from '../workflow-callers.ts';
import type { Repo } from '../repo.ts';
import type { Plan } from './plan.ts';

const isCaller = (content: string): boolean => content.includes(`uses: ${WORKFLOW_REF}/`);

/**
 * Replace every non-caller workflow whose name the family knows with its caller. The file keeps its
 * name when it already has the family's, and is renamed to it otherwise (one caller per kind).
 */
export function workflowFixes(repo: Repo, plan: Plan): void {
  const claimed = new Set<string>();
  const workflows = repo.files.filter((entry) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(entry));
  for (const file of workflows) {
    if (isCaller(repo.read(file) ?? '')) continue;
    const kind = callerKindForFile(file);
    if (kind === null || claimed.has(kind)) continue;
    claimed.add(kind);
    const target = `.github/workflows/${callerFile(kind)}`;
    if (target !== file) plan.delete(file, `replaced by ${callerFile(kind)}`);
    plan.write(target, renderCaller(kind), `caller of ${kind}`);
  }
}

/**
 * Create the `backup-main.yml` caller when no workflow calls the reusable one. Never replaces a file: an existing
 * `backup-main.yml` that is not a caller is converted by {@link workflowFixes}, and one that already is stays.
 */
export function backupMainFix(_repo: Repo, plan: Plan): void {
  const target = `.github/workflows/${callerFile('backup-main')}`;
  if (plan.read(target) !== null) return;
  plan.write(target, renderCaller('backup-main'), 'caller of backup-main (secrets-gated)');
}

/**
 * Convert every caller that passes `secrets: inherit` to an explicit mapping, editing only the secrets lines so the
 * caller's own `with:` inputs and comments survive (unlike {@link workflowFixes}, which replaces a non-caller outright).
 */
export function callerSecretsFix(repo: Repo, plan: Plan): void {
  for (const file of inheritingCallers(repo)) {
    const text = plan.read(file);
    if (text !== null) plan.write(file, mapCallerSecrets(text), 'map secrets explicitly instead of `secrets: inherit`');
  }
}
