import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { conformantFiles, makeRepo } from '../test-support/fixture.ts';
import { diagnose } from './doctor/run.ts';
import { inheritsSecrets, mapCallerSecrets } from './caller-secrets.ts';
import { loadRepo } from './repo.ts';
import { runSync } from './sync/run.ts';
import { callerKindForWorkflow, callerSecrets, renderCaller, WORKFLOW_REF } from './workflow-callers.ts';

const CD = `${WORKFLOW_REF}/worker-cd.yml@v1`;
const read = (root: string, file: string): string => readFileSync(path.join(root, file), 'utf8');
const MAPPED =
  '    secrets:\n      CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_API_TOKEN }}\n      CLOUDFLARE_ACCOUNT_ID: ${{ secrets.CLOUDFLARE_ACCOUNT_ID }}\n      EXTERNAL_SECRETS_JSON: ${{ secrets.EXTERNAL_SECRETS_JSON }}\n';
const CALLER_WITH_PRE_DEPLOY = `# Mail-Meow's caller
name: Continuous Deployment
on:
  workflow_dispatch:
jobs:
  cd:
    permissions:
      contents: read
    uses: ${CD}
    with:
      pre-deploy: |
        pnpm run seed
        pnpm run check:wrangler
    secrets: inherit
`;

afterEach(() => vi.unstubAllEnvs());

describe('mapCallerSecrets', () => {
  it('rewrites only the inherit line, keeping with:, permissions and comments byte for byte', () => {
    const out = mapCallerSecrets(CALLER_WITH_PRE_DEPLOY);
    expect(out).toBe(CALLER_WITH_PRE_DEPLOY.replace('    secrets: inherit\n', MAPPED));
    expect(out).toContain('pre-deploy: |\n        pnpm run seed\n        pnpm run check:wrangler\n');
    expect(parse(out).jobs.cd.with['pre-deploy']).toBe('pnpm run seed\npnpm run check:wrangler\n');
  });

  it('inserts a secrets block after uses: when the job has none, ahead of its with:', () => {
    const text = `jobs:\n  cd:\n    uses: ${CD}\n    with:\n      pre-deploy: pnpm run seed\n`;
    expect(mapCallerSecrets(text)).toBe(`jobs:\n  cd:\n    uses: ${CD}\n${MAPPED}    with:\n      pre-deploy: pnpm run seed\n`);
  });

  it('drops the inherit line of a workflow with nothing to map, and is idempotent', () => {
    const ci = `jobs:\n  ci:\n    uses: ${WORKFLOW_REF}/worker-ci.yml@v1\n    secrets: inherit  # all of them\n    with:\n      coverage: true\n`;
    const out = mapCallerSecrets(ci);
    expect(out).toBe(`jobs:\n  ci:\n    uses: ${WORKFLOW_REF}/worker-ci.yml@v1\n    with:\n      coverage: true\n`);
    expect(mapCallerSecrets(out)).toBe(out);
    expect(mapCallerSecrets(mapCallerSecrets(CALLER_WITH_PRE_DEPLOY))).toBe(mapCallerSecrets(CALLER_WITH_PRE_DEPLOY));
  });

  it('leaves a job that maps its own secrets, an unknown workflow and a step uses: alone', () => {
    const own = `jobs:\n  cd:\n    uses: ${CD}\n    secrets:\n      CLOUDFLARE_API_TOKEN: \${{ secrets.TOKEN }}\n`;
    expect(mapCallerSecrets(own)).toBe(own);
    const other = `jobs:\n  x:\n    uses: ${WORKFLOW_REF}/not-ours.yml@v1\n    secrets: inherit\n  y:\n    steps:\n      - uses: ${WORKFLOW_REF}/worker-cd.yml@v1\n`;
    expect(mapCallerSecrets(other)).toBe(other);
  });

  it('converts each job of a file on its own, and matches what renderCaller writes for a fresh caller', () => {
    const two = `jobs:\n  a:\n    uses: ${CD}\n    secrets: inherit\n  b:\n    uses: ${WORKFLOW_REF}/backup-main.yml@v1\n    secrets: inherit\n`;
    const out = mapCallerSecrets(two);
    expect(inheritsSecrets(out)).toBe(false);
    expect(Object.keys(parse(out).jobs.a.secrets)).toStrictEqual([
      'CLOUDFLARE_API_TOKEN',
      'CLOUDFLARE_ACCOUNT_ID',
      'EXTERNAL_SECRETS_JSON',
    ]);
    expect(Object.keys(parse(out).jobs.b.secrets)).toHaveLength(4);
    const legacy = renderCaller('cd').replace(MAPPED, '    secrets: inherit\n');
    expect(mapCallerSecrets(legacy)).toBe(renderCaller('cd'));
  });

  it('knows each reusable workflow by its file name', () => {
    expect(callerKindForWorkflow('worker-cd')).toBe('cd');
    expect(callerKindForWorkflow('nope')).toBeNull();
  });
});

describe('doctor: caller secrets', () => {
  const files = { ...conformantFiles(), '.github/workflows/continuous-deployment.yml': CALLER_WITH_PRE_DEPLOY };
  const findingsOf = async (fileSet: Record<string, string>): Promise<Record<string, string>> => {
    const report = await diagnose(loadRepo(makeRepo(fileSet)));
    return Object.fromEntries(
      report.findings.filter((finding) => finding.id.startsWith('workflows.caller-secrets')).map((finding) => [finding.id, finding.status]),
    );
  };

  it('is an ERROR, and only an error, when GITHUB_REPOSITORY is owned by someone else', async () => {
    vi.stubEnv('GITHUB_REPOSITORY', 'Acme/client');
    expect(await findingsOf(files)).toStrictEqual({
      'workflows.caller-secrets-cross-org': 'fail',
      'workflows.caller-secrets-explicit': 'skipped',
    });
    const report = await diagnose(loadRepo(makeRepo(files)));
    const failed = report.findings.filter((finding) => finding.status === 'fail' && finding.id.startsWith('workflows.caller-secrets'));
    expect(failed.map((finding) => finding.severity)).toStrictEqual(['error']);
    expect(failed[0]?.details).toStrictEqual(['.github/workflows/continuous-deployment.yml']);
  });

  it('is a WARN inside the SDK owner, whatever the case', async () => {
    vi.stubEnv('GITHUB_REPOSITORY', 'rexezuge-cloudflareworkers/Mail-Meow');
    expect(await findingsOf(files)).toStrictEqual({
      'workflows.caller-secrets-cross-org': 'skipped',
      'workflows.caller-secrets-explicit': 'fail',
    });
  });

  it('skips the ERROR but still WARNs when GITHUB_REPOSITORY is unset', async () => {
    vi.stubEnv('GITHUB_REPOSITORY', '');
    expect(await findingsOf(files)).toStrictEqual({
      'workflows.caller-secrets-cross-org': 'skipped',
      'workflows.caller-secrets-explicit': 'fail',
    });
  });

  it('passes a caller that maps its secrets', async () => {
    vi.stubEnv('GITHUB_REPOSITORY', 'Acme/client');
    const mapped = { ...files, '.github/workflows/continuous-deployment.yml': mapCallerSecrets(CALLER_WITH_PRE_DEPLOY) };
    expect(await findingsOf(mapped)).toStrictEqual({
      'workflows.caller-secrets-cross-org': 'pass',
      'workflows.caller-secrets-explicit': 'skipped',
    });
  });

  it('sync --write converts the caller in place, keeping pre-deploy, and the repo then passes', async () => {
    vi.stubEnv('GITHUB_REPOSITORY', 'Acme/client');
    const root = makeRepo(files);
    const result = await runSync(root, true);
    expect(result.changes.map((change) => change.path)).toContain('.github/workflows/continuous-deployment.yml');
    expect(read(root, '.github/workflows/continuous-deployment.yml')).toBe(
      CALLER_WITH_PRE_DEPLOY.replace('    secrets: inherit\n', MAPPED),
    );
    expect(result.unfixed).not.toContain('workflows.caller-secrets-cross-org');
    expect(inheritsSecrets(read(root, '.github/workflows/continuous-deployment.yml'))).toBe(false);
    expect((await runSync(root, true)).changes.map((change) => change.path)).not.toContain('.github/workflows/continuous-deployment.yml');
  });
});

describe('worker-cd and the cd caller', () => {
  const sdk = path.resolve(import.meta.dirname, '../../..');
  const workflow = parse(readFileSync(path.join(sdk, '.github/workflows/worker-cd.yml'), 'utf8')) as {
    on: { workflow_call: { secrets: Record<string, unknown> } };
    jobs: Record<string, { env?: Record<string, string>; steps?: Array<{ name?: string; env?: Record<string, string> }> }>;
  };

  it('maps exactly the secrets the reusable workflow declares', () => {
    expect(Object.keys(workflow.on.workflow_call.secrets)).toStrictEqual(callerSecrets('cd'));
  });

  it('keeps the shipped caller template equal to what renderCaller writes', () => {
    expect(readFileSync(path.join(sdk, 'packages/tooling/src/github/workflows/continuous-deployment.yml'), 'utf8')).toBe(
      renderCaller('cd'),
    );
  });

  it('hands EXTERNAL_SECRETS_JSON to the init-secrets step only', () => {
    const holders = Object.entries(workflow.jobs).flatMap(([job, definition]) => [
      ...(definition.env?.['EXTERNAL_SECRETS_JSON'] === undefined ? [] : [`${job} (job env)`]),
      ...(definition.steps ?? []).filter((step) => step.env?.['EXTERNAL_SECRETS_JSON'] !== undefined).map((step) => step.name),
    ]);
    expect(holders).toStrictEqual(['Initialize Cloudflare Secrets']);
  });
});
