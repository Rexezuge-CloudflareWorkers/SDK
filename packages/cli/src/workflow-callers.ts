import type { FamilyManifest } from '@rexezuge/tooling/manifest';

/**
 * The SDK's reusable workflows, which a consumer calls instead of copying (RFC 0001, "Repo workflows").
 * They land in the SDK's `.github/workflows` and are tagged `v1`; until then the callers below are the contract.
 */
export const WORKFLOW_REF = 'Rexezuge-CloudflareWorkers/SDK/.github/workflows';
export const WORKFLOW_TAG = 'v1';

export type CallerKind = 'ci' | 'cd' | 'version-update' | 'backup-d1' | 'backup-main' | 'upstream-sync';

interface CallerSpec {
  readonly file: string;
  readonly workflow: string;
  readonly name: string;
  readonly on: string;
}

const SPECS: Record<CallerKind, CallerSpec> = {
  ci: {
    file: 'continuous-integration.yml',
    workflow: 'worker-ci',
    name: 'Continuous Integration',
    on: 'on:\n  push:\n    branches: [main]\n  pull_request:\n  workflow_dispatch:\n',
  },
  cd: {
    file: 'continuous-deployment.yml',
    workflow: 'worker-cd',
    name: 'Continuous Deployment',
    on: "on:\n  workflow_run:\n    workflows: ['Continuous Integration']\n    types: [completed]\n    branches: [main]\n  workflow_dispatch:\n",
  },
  'version-update': {
    file: 'scheduled-version-update.yml',
    workflow: 'version-update',
    name: 'Scheduled Version Update',
    on: "on:\n  schedule:\n    - cron: '0 0 1,15 * *'\n  workflow_dispatch:\n",
  },
  'backup-d1': {
    file: 'backup-d1.yml',
    workflow: 'backup-d1',
    name: 'Backup D1',
    on: "on:\n  schedule:\n    - cron: '0 3 * * *'\n  workflow_dispatch:\n",
  },
  'backup-main': {
    file: 'backup-main.yml',
    workflow: 'backup-main',
    name: 'Backup Main',
    on: "on:\n  push:\n    branches: [main]\n  schedule:\n    - cron: '0 0 5 * *'\n",
  },
  'upstream-sync': {
    file: 'upstream-sync.yml',
    workflow: 'upstream-sync',
    name: 'Upstream Sync',
    on: "on:\n  schedule:\n    - cron: '0 6 * * 1'\n  workflow_dispatch:\n",
  },
};

/**
 * A caller workflow: the whole file is one `uses:` of the SDK's reusable workflow with the repo's secrets.
 */
export function renderCaller(kind: CallerKind): string {
  const spec = SPECS[kind];
  const permissions = kind === 'version-update' ? 'permissions:\n  contents: write\n\n' : '';
  return [
    `# A thin caller: the pipeline lives in ${WORKFLOW_REF}/${spec.workflow}.yml (tag ${WORKFLOW_TAG}).`,
    `# Jobs switch on .rexezuge.jsonc features; change behaviour there or in the SDK, not here.`,
    `name: ${spec.name}\n`,
    spec.on,
    `${permissions}jobs:`,
    `  ${spec.workflow}:`,
    `    uses: ${WORKFLOW_REF}/${spec.workflow}.yml@${WORKFLOW_TAG}`,
    '    secrets: inherit',
    '',
  ].join('\n');
}

/**
 * The callers a repo with these features carries: CI, CD and the version bump always; the nightly D1 backup with `backupD1`.
 */
export function callersFor(manifest: FamilyManifest | null): Array<{ path: string; content: string }> {
  const kinds: CallerKind[] = ['ci', 'cd', 'version-update'];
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

export function callerFile(kind: CallerKind): string {
  return SPECS[kind].file;
}
