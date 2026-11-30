import { inheritsSecrets } from '../../caller-secrets.ts';
import { WORKFLOW_REF } from '../../workflow-callers.ts';
import type { Repo } from '../../repo.ts';
import type { Check, CheckOutcome } from '../types.ts';

const WORKFLOW_FILE = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const SDK_OWNER = WORKFLOW_REF.split('/', 1)[0] ?? '';

/**
 * The caller workflows that still pass `secrets: inherit` to an SDK reusable workflow.
 */
export function inheritingCallers(repo: Repo): string[] {
  return repo.files.filter((file) => WORKFLOW_FILE.test(file) && inheritsSecrets(repo.read(file) ?? ''));
}

/**
 * Whether the repository this runs for (GITHUB_REPOSITORY, set in Actions) belongs to another owner than the SDK:
 * true and false when known, null when unset (a local run) or malformed.
 */
function crossOrg(): boolean | null {
  const owner = process.env['GITHUB_REPOSITORY']?.split('/', 1)[0];
  if (owner === undefined || owner === '') return null;
  return owner.toLowerCase() !== SDK_OWNER.toLowerCase();
}

const outcome = (repo: Repo): CheckOutcome => {
  const files = inheritingCallers(repo);
  return files.length === 0 ? { ok: true } : { ok: false, details: files };
};

/**
 * The ERROR half is for a caller outside the SDK's organization, where `inherit` passes empty secrets without any error.
 * The WARN half is the same finding anywhere else (least privilege). They never both fail, so one caller is one finding.
 */
export const callerSecretsChecks: readonly Check[] = [
  {
    id: 'workflows.caller-secrets-cross-org',
    severity: 'error',
    title: 'No caller outside the SDK organization passes `secrets: inherit`',
    message:
      '`secrets: inherit` passes every secret only within the SDK organization (or its enterprise); this repository is outside it, so the called workflow receives empty secrets.',
    fix: 'Map the secrets by name under the calling job `secrets:` key (rexezuge sync --write does it).',
    autoFixable: true,
    run: (repo) => {
      const cross = crossOrg();
      if (cross === null) return { skipped: 'GITHUB_REPOSITORY is not set, so the repository owner is unknown (a local run)' };
      return cross ? outcome(repo) : { skipped: 'this repository is in the SDK organization, where `secrets: inherit` works' };
    },
  },
  {
    id: 'workflows.caller-secrets-explicit',
    severity: 'warn',
    title: 'Callers map the secrets they pass by name instead of `secrets: inherit`',
    message: '`secrets: inherit` hands the called workflow every secret the caller can see. Naming them is least privilege.',
    fix: 'Map the secrets under the calling job `secrets:` key (rexezuge sync --write does it).',
    autoFixable: true,
    run: (repo) => (crossOrg() === true ? { skipped: 'reported as an error by workflows.caller-secrets-cross-org' } : outcome(repo)),
  },
];
