import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

interface Step {
  name?: string;
  if?: string;
  run?: string;
  uses?: string;
}
interface Workflow {
  on: { workflow_call: { inputs: Record<string, { type: string; default: string }> } };
  jobs: Record<string, { steps: Step[] }>;
}

const SDK_ROOT = path.resolve(import.meta.dirname, '../../..');
const workflow = parse(readFileSync(path.join(SDK_ROOT, '.github/workflows/worker-cd.yml'), 'utf8')) as Workflow;
const STEP = 'Export Web Build Environment';

function exportStep(job: string): Step {
  const step = workflow.jobs[job]?.steps.find((candidate) => candidate.name === STEP);
  if (step?.run === undefined) throw new Error(`${job} has no ${STEP} step`);
  return step;
}

function run(value: string, job = 'deploy-worker'): { status: number | null; env: string; out: string } {
  const dir = mkdtempSync(path.join(tmpdir(), 'web-build-env-'));
  const envFile = path.join(dir, 'github_env');
  writeFileSync(envFile, '');
  // Absolute path: the test runs the workflow step's own bash, never one found through PATH.
  const result = spawnSync('/bin/bash', ['-c', exportStep(job).run ?? ''], {
    env: { PATH: process.env['PATH'] ?? '', WEB_BUILD_ENV: value, GITHUB_ENV: envFile },
    encoding: 'utf8',
  });
  return { status: result.status, env: readFileSync(envFile, 'utf8'), out: `${result.stdout}${result.stderr}` };
}

describe('worker-cd web-build-env', () => {
  it('is an optional string input, empty by default', () => {
    expect(workflow.on.workflow_call.inputs['web-build-env']).toMatchObject({ type: 'string', default: '' });
  });

  it('runs before the SPA build in both the worker job and the Pages job, and only when supplied', () => {
    for (const [job, build] of [
      ['deploy-worker', 'Build Web App'],
      ['deploy-pages', 'Build Frontend'],
    ] as const) {
      const names = (workflow.jobs[job]?.steps ?? []).map((step) => step.name);
      expect(names.indexOf(STEP)).toBeGreaterThan(-1);
      expect(names.indexOf(STEP)).toBeLessThan(names.indexOf(build));
      expect(exportStep(job).if).toContain("inputs.web-build-env != ''");
    }
  });

  it.each(['deploy-worker', 'deploy-pages'])('exports VITE_ lines, skipping blanks and comments (%s)', (job) => {
    const result = run('VITE_API_URL=https://api.example.com/x?a=b\n\n# note\nVITE_FLAG=1\r\n', job);
    expect(result.status).toBe(0);
    expect(result.env).toBe('VITE_API_URL=https://api.example.com/x?a=b\nVITE_FLAG=1\n');
  });

  it.each([
    ['a non-VITE key', 'NODE_OPTIONS=--require /x'],
    ['PATH', 'PATH=/tmp'],
    ['a line with no equals sign', 'VITE_A'],
    ['a secret-looking name', 'VITE_API_TOKEN=abc'],
    ['a lower-case prefix', 'vite_a=1'],
    ['a key with an injection attempt', 'VITE_A B=1'],
    ['one bad line among good ones', 'VITE_OK=1\nCLOUDFLARE_API_TOKEN=x'],
  ])('refuses %s, and exports nothing from the rejected input past the bad line', (_name, value) => {
    const result = run(value);
    expect(result.status).not.toBe(0);
    expect(result.out).toContain('Invalid web-build-env');
    expect(result.env).not.toMatch(/NODE_OPTIONS|PATH=|CLOUDFLARE|TOKEN/);
  });
});
