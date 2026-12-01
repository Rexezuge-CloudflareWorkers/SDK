/**
 * The workflow files `rexezuge sync` writes as thin callers of the SDK's reusable workflows. They are never repo-owned:
 * a repo cannot declare its CI/CD, version bump, backups or upstream sync away from the family pipeline. Compared in
 * lower case.
 */
export const GENERATED_WORKFLOW_FILES: readonly string[] = [
  'continuous-integration.yml',
  'continuous-deployment.yml',
  'scheduled-version-update.yml',
  'backup-d1.yml',
  'backup-main.yml',
  'upstream-sync.yml',
];

/**
 * The base names `rexezuge sync` recognises as one of its callers and replaces (the canonical files above and the
 * historical names a repo used for the same pipeline: `ci.yml`, `deploy.yml`, ...). A repo-owned declaration of any of
 * them would be overwritten by `sync --write`, so none can be declared.
 */
const GENERATED_WORKFLOW_BASENAMES: ReadonlySet<string> = new Set([
  'continuous-integration',
  'ci',
  'worker-ci',
  'continuous-deployment',
  'cd',
  'deploy',
  'worker-cd',
  'scheduled-version-update',
  'version-update',
  'backup-d1',
  'backup-main',
  'upstream-sync',
]);

/**
 * Whether `file` (a name under `.github/workflows`) is one `rexezuge sync` generates or replaces. Case-insensitive,
 * `.yml` and `.yaml` alike.
 */
export function isGeneratedWorkflowFile(file: string): boolean {
  return GENERATED_WORKFLOW_BASENAMES.has(file.toLowerCase().replace(/\.ya?ml$/, ''));
}
