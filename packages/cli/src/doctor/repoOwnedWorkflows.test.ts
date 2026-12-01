import { describe, expect, it } from 'vitest';
import { GENERATED_WORKFLOW_FILES } from '@rexezuge/tooling/manifest';
import { conformantFiles, linkIn, makeRepo } from '../../test-support/fixture.ts';
import { callersFor } from '../workflow-callers.ts';
import { formatReport } from '../commands/doctor.ts';
import { runDoctor } from './run.ts';

const OWNED = 'name: Android\non: workflow_dispatch\njobs:\n  build:\n    runs-on: ubuntu-latest\n';

function manifest(repoOwned: unknown): string {
  return JSON.stringify({
    name: 'demo',
    scope: '@demo',
    features: { d1: { binding: 'DB', database: 'demo', migrationsDir: 'migrations' } },
    workflows: { repoOwned },
  });
}

async function callers(files: Record<string, string>): Promise<{ status: string; details: readonly string[]; notes?: readonly string[] }> {
  const root = makeRepo(files);
  linkIn(root, 'CLAUDE.md', 'AGENTS.md');
  const report = await runDoctor(root);
  const finding = report.findings.find((entry) => entry.id === 'workflows.callers');
  if (finding === undefined) throw new Error('no workflows.callers finding');
  return { status: finding.status, details: finding.details, ...(finding.notes === undefined ? {} : { notes: finding.notes }) };
}

describe('doctor workflows.callers with workflows.repoOwned', () => {
  const declared = [{ file: 'android-build.yml', reason: 'Builds the signed APK with the Android SDK.' }];

  it('fails an undeclared full pipeline', async () => {
    const result = await callers({ ...conformantFiles(), '.github/workflows/android-build.yml': OWNED });
    expect(result.status).toBe('fail');
    expect(result.details).toEqual([
      '.github/workflows/android-build.yml does not call Rexezuge-CloudflareWorkers/SDK/.github/workflows/*',
    ]);
  });

  it('passes a declared one and reports it as an info note with its reason', async () => {
    const result = await callers({
      ...conformantFiles(),
      '.rexezuge.jsonc': manifest(declared),
      '.github/workflows/android-build.yml': OWNED,
    });
    expect(result.status).toBe('pass');
    expect(result.notes).toEqual([
      '.github/workflows/android-build.yml is repo-owned (workflows.repoOwned): Builds the signed APK with the Android SDK.',
    ]);
  });

  it('prints the note as an INFO line in the report', async () => {
    const root = makeRepo({ ...conformantFiles(), '.rexezuge.jsonc': manifest(declared), '.github/workflows/android-build.yml': OWNED });
    linkIn(root, 'CLAUDE.md', 'AGENTS.md');
    expect(formatReport(await runDoctor(root))).toContain(
      'INFO workflows.callers: .github/workflows/android-build.yml is repo-owned (workflows.repoOwned): Builds the signed APK with the Android SDK.',
    );
  });

  it('exempts only the declared file: another non-caller still fails', async () => {
    const result = await callers({
      ...conformantFiles(),
      '.rexezuge.jsonc': manifest(declared),
      '.github/workflows/android-build.yml': OWNED,
      '.github/workflows/other.yml': OWNED,
    });
    expect(result.status).toBe('fail');
    expect(result.details).toEqual(['.github/workflows/other.yml does not call Rexezuge-CloudflareWorkers/SDK/.github/workflows/*']);
  });

  it('fails a declared file that does not exist', async () => {
    const result = await callers({ ...conformantFiles(), '.rexezuge.jsonc': manifest(declared) });
    expect(result.status).toBe('fail');
    expect(result.details).toEqual(['.github/workflows/android-build.yml is declared in workflows.repoOwned but does not exist']);
  });

  it('never exempts the CI or CD file: the manifest itself is refused, so the workflow is judged as a non-caller', async () => {
    const files = {
      ...conformantFiles(),
      '.rexezuge.jsonc': manifest([{ file: 'continuous-integration.yml', reason: 'mine' }]),
      '.github/workflows/continuous-integration.yml': OWNED,
    };
    const root = makeRepo(files);
    linkIn(root, 'CLAUDE.md', 'AGENTS.md');
    const failing = (await runDoctor(root)).findings.filter((entry) => entry.status === 'fail').map((entry) => entry.id);
    expect(failing).toEqual(expect.arrayContaining(['manifest.valid', 'workflows.callers']));
  });

  it('refuses a missing or empty reason as an invalid manifest, so nothing is exempted', async () => {
    for (const entry of [{ file: 'android-build.yml' }, { file: 'android-build.yml', reason: '' }]) {
      const result = await callers({
        ...conformantFiles(),
        '.rexezuge.jsonc': manifest([entry]),
        '.github/workflows/android-build.yml': OWNED,
      });
      expect(result.status).toBe('fail');
    }
  });

  it('sync never replaces a declared file, because no name sync maps can be declared', async () => {
    const root = makeRepo({
      ...conformantFiles(),
      '.rexezuge.jsonc': manifest([{ file: 'android-build.yml', reason: 'Builds the APK.' }]),
      '.github/workflows/android-build.yml': OWNED,
    });
    linkIn(root, 'CLAUDE.md', 'AGENTS.md');
    const { runSync } = await import('../sync/run.ts');
    const result = await runSync(root, false);
    expect(result.changes.filter((change) => change.path.includes('android-build'))).toEqual([]);
  });

  it('keeps the tooling reserved list in step with the callers sync generates', () => {
    const generated = callersFor({ name: 'x', scope: '@x', features: { backupD1: true } }).map((caller) =>
      caller.path.replace(/^.*\//, ''),
    );
    for (const file of generated) expect(GENERATED_WORKFLOW_FILES).toContain(file);
    expect(GENERATED_WORKFLOW_FILES).toContain('upstream-sync.yml');
  });
});
