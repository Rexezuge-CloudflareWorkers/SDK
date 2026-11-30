import type { FamilyManifest } from '@rexezuge/tooling/manifest';

/**
 * The SDK's reusable workflows, which a consumer calls instead of copying (RFC 0001, "Repo workflows").
 * They live in the SDK's `.github/workflows` and the owner moves the `v1` tag after each release.
 */
export const WORKFLOW_REF = 'Rexezuge-CloudflareWorkers/SDK/.github/workflows';
export const WORKFLOW_TAG = 'v1';

export type CallerKind = 'ci' | 'cd' | 'version-update' | 'backup-d1' | 'backup-main' | 'upstream-sync';

interface CallerSpec {
  readonly file: string;
  readonly workflow: string;
  readonly name: string;
  readonly on: string;
  /**
  What the called workflow's jobs need. A reusable workflow can only narrow the caller's token, never widen it.
  */
  readonly permissions: readonly string[];
  /**
  The secrets the called workflow declares under `on.workflow_call.secrets`, mapped by name. Empty for a workflow that reads only the automatic `GITHUB_TOKEN`.
  */
  readonly secrets: readonly string[];
}

const CLOUDFLARE_SECRETS = ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID'] as const;

const SPECS: Record<CallerKind, CallerSpec> = {
  ci: {
    file: 'continuous-integration.yml',
    workflow: 'worker-ci',
    name: 'Continuous Integration',
    on: 'on:\n  push:\n    branches: [main]\n  pull_request:\n  repository_dispatch:\n    types: [upstream-sync]\n  workflow_dispatch:\n',
    // contents + pull-requests write: the Dependabot auto-merge job; contents write: the upstream-sync deploy dispatch.
    permissions: ['contents: write', 'pull-requests: write'],
    secrets: [],
  },
  cd: {
    file: 'continuous-deployment.yml',
    workflow: 'worker-cd',
    name: 'Continuous Deployment',
    on: "on:\n  workflow_run:\n    workflows: ['Continuous Integration']\n    types: [completed]\n    branches: [main]\n  repository_dispatch:\n    types: [upstream-sync]\n  workflow_dispatch:\n",
    permissions: ['contents: read'],
    // EXTERNAL_SECRETS_JSON: the operator-supplied values `init-secrets` creates a first-deploy secret from; empty when unused.
    secrets: [...CLOUDFLARE_SECRETS, 'EXTERNAL_SECRETS_JSON'],
  },
  'version-update': {
    file: 'scheduled-version-update.yml',
    workflow: 'version-update',
    name: 'Scheduled Version Update',
    on: "on:\n  schedule:\n    - cron: '0 0 1,15 * *'\n  workflow_dispatch:\n",
    permissions: ['contents: write'],
    secrets: [],
  },
  'backup-d1': {
    file: 'backup-d1.yml',
    workflow: 'backup-d1',
    name: 'Backup D1',
    on: "on:\n  schedule:\n    - cron: '15 4 * * *'\n  workflow_dispatch:\n",
    permissions: ['contents: read'],
    secrets: [
      ...CLOUDFLARE_SECRETS,
      'BACKUP_ENCRYPTION_KEY',
      'S3_ACCESS_KEY_ID',
      'S3_SECRET_ACCESS_KEY',
      'S3_BUCKET',
      'S3_ENDPOINT',
      'S3_REGION',
      'WEBDAV_URL',
      'WEBDAV_USER',
      'WEBDAV_PASSWORD',
      'WEBDAV_VENDOR',
      'WEBDAV_BASE_PATH',
      'BACKUP_RETENTION_DAYS',
    ],
  },
  'backup-main': {
    file: 'backup-main.yml',
    workflow: 'backup-main',
    name: 'Backup Main',
    on: "on:\n  push:\n    branches: [main]\n  schedule:\n    - cron: '0 0 5 * *'\n",
    permissions: ['contents: read'],
    secrets: [
      'BACKUP_REPO_AZURE_DEVOPS_SSH_KEY',
      'BACKUP_REPO_AZURE_DEVOPS_REPO_URL',
      'BACKUP_REPO_GITLAB_SSH_KEY',
      'BACKUP_REPO_GITLAB_REPO_URL',
    ],
  },
  'upstream-sync': {
    file: 'upstream-sync.yml',
    workflow: 'upstream-sync',
    name: 'Upstream Sync',
    on: "on:\n  schedule:\n    - cron: '17 2 * * 1'\n  workflow_dispatch:\n",
    permissions: ['contents: write'],
    secrets: [],
  },
};

/**
 * The explicit `secrets:` mapping of a caller. `secrets: inherit` passes nothing to a caller outside the SDK's
 * organization or enterprise, and hands the called workflow every secret the caller has even inside it; naming each
 * one works everywhere and is least privilege. A workflow with nothing to map has no block.
 */
export function secretsBlock(names: readonly string[], indent = 4): string[] {
  if (names.length === 0) return [];
  const pad = ' '.repeat(indent);
  return [`${pad}secrets:`, ...names.map((name) => `${pad}  ${name}: \${{ secrets.${name} }}`)];
}

/**
 * The secrets a caller of this kind maps, which are the ones its reusable workflow declares.
 */
export function callerSecrets(kind: CallerKind): readonly string[] {
  return SPECS[kind].secrets;
}

/**
 * A caller workflow: the whole file is one `uses:` of the SDK's reusable workflow with the secrets it declares, mapped by name.
 * Inputs (`with:`) are the repo's to add; `rexezuge sync` replaces a workflow that is not a caller and leaves one that is.
 */
export function renderCaller(kind: CallerKind): string {
  const spec = SPECS[kind];
  return [
    `# A thin caller: the pipeline lives in ${WORKFLOW_REF}/${spec.workflow}.yml (tag ${WORKFLOW_TAG}).`,
    `# Jobs switch on .rexezuge.jsonc features; change behaviour there or in the SDK, not here.`,
    `name: ${spec.name}\n`,
    spec.on,
    'jobs:',
    `  ${spec.workflow}:`,
    '    permissions:',
    ...spec.permissions.map((permission) => `      ${permission}`),
    `    uses: ${WORKFLOW_REF}/${spec.workflow}.yml@${WORKFLOW_TAG}`,
    ...secretsBlock(spec.secrets),
    '',
  ].join('\n');
}

/**
 * The callers a repo with these features carries: CI, CD, the version bump and the `main` mirror (secrets-gated: it skips with no `BACKUP_REPO_*` secret) always; the nightly D1 backup with `backupD1`.
 */
export function callersFor(manifest: FamilyManifest | null): Array<{ path: string; content: string }> {
  const kinds: CallerKind[] = ['ci', 'cd', 'version-update', 'backup-main'];
  if (manifest?.features?.backupD1 === true) kinds.push('backup-d1');
  return kinds.map((kind) => ({ path: `.github/workflows/${SPECS[kind].file}`, content: renderCaller(kind) }));
}

/**
 * Which caller replaces a workflow file, by the file name a consumer repo uses. Unknown names return null:
 * a workflow the family has no equivalent for is the repo's own and is never replaced.
 */
export function callerKindForFile(file: string): CallerKind | null {
  const base = file.replace(/^.*\//, '').replace(/\.ya?ml$/, '');
  const table: Record<string, CallerKind> = {
    'continuous-integration': 'ci',
    ci: 'ci',
    'worker-ci': 'ci',
    'continuous-deployment': 'cd',
    cd: 'cd',
    deploy: 'cd',
    'worker-cd': 'cd',
    'scheduled-version-update': 'version-update',
    'version-update': 'version-update',
    'backup-d1': 'backup-d1',
    'backup-main': 'backup-main',
    'upstream-sync': 'upstream-sync',
  };
  return table[base] ?? null;
}

/**
 * The caller kind of a reusable workflow, by the name `uses:` gives it (`worker-cd` is `cd`), or null for one the family does not ship.
 */
export function callerKindForWorkflow(workflow: string): CallerKind | null {
  const found = (Object.entries(SPECS) as Array<[CallerKind, CallerSpec]>).find(([, spec]) => spec.workflow === workflow);
  return found?.[0] ?? null;
}

export function callerFile(kind: CallerKind): string {
  return SPECS[kind].file;
}
