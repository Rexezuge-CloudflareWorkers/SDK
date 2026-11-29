import { rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { conformantFiles, linkIn, makeRepo } from '../../test-support/fixture.ts';
import { runDoctor } from './run.ts';

function withDoctorBlock(block: unknown, extra: Record<string, string> = {}): string {
  const root = makeRepo({
    ...conformantFiles(),
    '.rexezuge.jsonc': JSON.stringify({ name: 'demo', scope: '@demo', extensions: { doctor: block } }),
    ...extra,
  });
  linkIn(root, 'CLAUDE.md', 'AGENTS.md');
  return root;
}

const CUSTOM = `export default [{
  id: 'demo.readme', severity: 'warn', title: 'README exists', message: 'No README', fix: 'Add one',
  run: (repo) => (repo.exists('README.md') ? { ok: true } : { ok: false, details: ['README.md'] }),
}];`;

describe('doctor extensions', () => {
  it('runs a repo check from a module, in the same report', async () => {
    const root = withDoctorBlock({ checks: './doctor-checks.mjs' }, { 'doctor-checks.mjs': CUSTOM });
    const report = await runDoctor(root);
    const custom = report.findings.find((finding) => finding.id === 'demo.readme');
    expect(custom).toMatchObject({ status: 'fail', severity: 'warn', autoFixable: false, details: ['README.md'] });
    expect(report.warnings).toBe(1);
    writeFileSync(path.join(root, 'README.md'), '# demo');
    expect((await runDoctor(root)).score).toBe(100);
  });

  it('accepts a function export and reports a check that throws as failing', async () => {
    const source = `export default () => [{ id: 'demo.boom', severity: 'error', title: 't', message: 'm', fix: 'f', run() { throw new Error('boom'); } }];`;
    const report = await runDoctor(withDoctorBlock({ checks: './c.mjs' }, { 'c.mjs': source }));
    expect(report.findings.find((finding) => finding.id === 'demo.boom')?.details).toEqual(['the check itself threw: boom']);
  });

  it('disables a WARN check with a reason, and leaves it out of the score', async () => {
    const root = withDoctorBlock({ disable: [{ id: 'files.editorconfig', reason: 'repo uses biome' }] });
    rmSync(path.join(root, '.editorconfig'));
    const report = await runDoctor(root);
    expect(report.findings.find((finding) => finding.id === 'files.editorconfig')).toMatchObject({
      status: 'disabled',
      reason: 'repo uses biome',
    });
    expect(report.score).toBe(100);
  });

  it('refuses to disable an ERROR check, an unknown id, or a disable with no reason', async () => {
    const report = await runDoctor(
      withDoctorBlock({
        disable: [
          { id: 'catalog.no-overrides', reason: 'because' },
          { id: 'nope.nope', reason: 'x' },
          { id: 'files.editorconfig', reason: ' ' },
          'junk',
        ],
      }),
    );
    const config = report.findings.find((finding) => finding.id === 'doctor.config');
    expect(config?.status).toBe('fail');
    expect(config?.details.join('\n')).toContain('ERROR check and cannot be disabled');
    expect(config?.details.join('\n')).toContain('unknown check nope.nope');
    expect(config?.details.join('\n')).toContain('needs a non-empty reason');
    expect(report.findings.find((finding) => finding.id === 'catalog.no-overrides')?.status).toBe('pass'); // still ran
    expect(report.errors).toBe(1);
  });

  it('reports a bad extension module, a colliding id and malformed blocks', async () => {
    const collide = `export default [{ id: 'catalog.present', severity: 'warn', title: 't', message: 'm', fix: 'f', run: () => ({ ok: true }) }, { id: 'BAD' }];`;
    const colliding = (await runDoctor(withDoctorBlock({ checks: './c.mjs' }, { 'c.mjs': collide }))).findings.find(
      (finding) => finding.id === 'doctor.config',
    );
    expect(colliding?.details.join('\n')).toContain('collides with a built-in check');
    expect(colliding?.details.join('\n')).toContain('not a valid check');

    const missing = (await runDoctor(withDoctorBlock({ checks: './absent.mjs' }))).findings.find(
      (finding) => finding.id === 'doctor.config',
    );
    expect(missing?.details.join('\n')).toContain('could not be loaded');

    const notArray = (await runDoctor(withDoctorBlock({ checks: './c.mjs' }, { 'c.mjs': 'export default 5;' }))).findings.find(
      (finding) => finding.id === 'doctor.config',
    );
    expect(notArray?.details.join('\n')).toContain('must export an array');

    const shape = (await runDoctor(withDoctorBlock({ checks: 5, disable: 'x' }))).findings.find(
      (finding) => finding.id === 'doctor.config',
    );
    expect(shape?.details.join('\n')).toContain('disable must be an array');
    expect(shape?.details.join('\n')).toContain('checks must be a module path');
  });
});
