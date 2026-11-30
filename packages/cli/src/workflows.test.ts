import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { makeRepo } from '../test-support/fixture.ts';
import { planFor } from './manifest-plan.ts';
import { loadRepo } from './repo.ts';
import { callerFile, callersFor, callerSecrets, renderCaller, WORKFLOW_REF, WORKFLOW_TAG } from './workflow-callers.ts';
import type { CallerKind } from './workflow-callers.ts';

/**
 * Stands in for actionlint (not installable here): parses every workflow the SDK ships and asserts the family rules.
 */
const SDK_ROOT = path.resolve(import.meta.dirname, '../../..');
const WORKFLOWS = path.join(SDK_ROOT, '.github/workflows');
const CALLER_TEMPLATES = path.join(SDK_ROOT, 'packages/tooling/src/github/workflows');
const REUSABLE = ['worker-ci', 'worker-cd', 'backup-d1', 'backup-main', 'version-update', 'upstream-sync'];
const KINDS: CallerKind[] = ['ci', 'cd', 'version-update', 'backup-d1', 'backup-main', 'upstream-sync'];

interface Step {
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  env?: Record<string, unknown>;
}
interface Job {
  uses?: string;
  with?: Record<string, unknown>;
  secrets?: Record<string, string> | string;
  permissions?: Record<string, string>;
  'timeout-minutes'?: number;
  steps?: Step[];
  outputs?: Record<string, string>;
  needs?: string | string[];
}
interface Workflow {
  on: Record<string, unknown>;
  permissions?: Record<string, string>;
  jobs: Record<string, Job>;
}
interface Input {
  type: string;
  required?: boolean;
  default?: unknown;
}

const load = (file: string): Workflow => parse(readFileSync(file, 'utf8')) as Workflow;
const reusable = (name: string): Workflow => load(path.join(WORKFLOWS, `${name}.yml`));
const stepsOf = (workflow: Workflow): Array<{ job: string; step: Step }> =>
  Object.entries(workflow.jobs).flatMap(([job, body]) => (body.steps ?? []).map((step) => ({ job, step })));
const inputsOf = (workflow: Workflow): Record<string, Input> =>
  ((workflow.on['workflow_call'] as { inputs?: Record<string, Input> } | null)?.inputs ?? {}) as Record<string, Input>;
const declaredSecrets = (workflow: Workflow): string[] =>
  Object.keys((workflow.on['workflow_call'] as { secrets?: Record<string, unknown> } | null)?.secrets ?? {});
const LEVEL: Record<string, number> = { none: 0, read: 1, write: 2 };

describe('reusable workflows', () => {
  it.each(REUSABLE)('%s is on: workflow_call with minimal, explicit permissions and bounded jobs', (name) => {
    const workflow = reusable(name);
    expect(Object.keys(workflow.on)).toContain('workflow_call');
    expect(workflow.permissions).toStrictEqual({ contents: 'read' });
    for (const [key, job] of Object.entries(workflow.jobs)) {
      expect(job['timeout-minutes'], `${name}/${key} timeout-minutes`).toBeGreaterThan(0);
      expect(job.permissions, `${name}/${key} permissions`).toBeDefined();
    }
  });

  it.each(REUSABLE)('%s pins every action to a SHA or to the SDK at the major tag', (name) => {
    const text = readFileSync(path.join(WORKFLOWS, `${name}.yml`), 'utf8');
    for (const { step } of stepsOf(reusable(name))) {
      if (step.uses === undefined) continue;
      const pinned = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(step.uses);
      const sdk = step.uses.startsWith(`Rexezuge-CloudflareWorkers/SDK/.github/actions/`) && step.uses.endsWith(`@${WORKFLOW_TAG}`);
      expect(pinned || sdk, `${name}: ${step.uses}`).toBe(true);
    }
    // A SHA pin carries its release as a comment, so a human can tell what it is.
    const pinnedLines = text.split('\n').filter((entry) => /uses: .+@[0-9a-f]{40}/.test(entry));
    for (const line of pinnedLines) expect(line).toMatch(/# v\d/);
  });

  it('references only SDK composite actions that exist', () => {
    for (const name of REUSABLE) {
      for (const { step } of stepsOf(reusable(name))) {
        const match = /\/\.github\/actions\/([\w-]+)@/.exec(step.uses ?? '');
        if (match !== null)
          expect(() => readFileSync(path.join(SDK_ROOT, '.github/actions', match[1] as string, 'action.yml'))).not.toThrow();
      }
    }
  });

  it('SHA-pins the composite actions it ships, and never nests a relative composite', () => {
    for (const action of ['setup-env', 'retry-step']) {
      const { runs } = parse(readFileSync(path.join(SDK_ROOT, '.github/actions', action, 'action.yml'), 'utf8')) as {
        runs: { steps: Step[] };
      };
      for (const { uses } of runs.steps) if (uses !== undefined) expect(uses, action).toMatch(/@[0-9a-f]{40}$/);
    }
  });

  it('sends one dispatch event name, upstream-sync', () => {
    const events = new Set<string>();
    for (const name of REUSABLE) {
      for (const match of readFileSync(path.join(WORKFLOWS, `${name}.yml`), 'utf8').matchAll(
        /event_type[=:]\s*['"]?([\w -]+?)['"]?(?:\s|$)/g,
      )) {
        events.add(match[1] as string);
      }
    }
    expect([...events]).toStrictEqual(['upstream-sync']);
  });

  it('keeps the SDK own backup-main working: reusable and scheduled in one file, with no relative composite', () => {
    const workflow = reusable('backup-main');
    expect(Object.keys(workflow.on)).toStrictEqual(expect.arrayContaining(['workflow_call', 'push', 'schedule']));
    expect(readFileSync(path.join(WORKFLOWS, 'backup-main.yml'), 'utf8')).not.toContain('uses: ./');
  });

  it('every plan output a workflow reads is declared, and comes from the manifest plan', () => {
    const repo = makeRepo({ '.rexezuge.jsonc': JSON.stringify({ name: 'demo', scope: '@demo' }) });
    const loaded = loadRepo(repo);
    const keys = new Set(Object.keys(planFor(loaded.manifest!, loaded)));
    const computed = new Set(['active', 'extraGates', 'deploy', 'ref', 'branch']);
    for (const name of ['worker-ci', 'worker-cd']) {
      const workflow = reusable(name);
      const declared = new Set(Object.keys(workflow.jobs['plan']?.outputs ?? {}));
      const text = readFileSync(path.join(WORKFLOWS, `${name}.yml`), 'utf8');
      for (const match of text.matchAll(/needs\.plan\.outputs\.(\w+)/g)) expect(declared, `${name}: ${match[1]}`).toContain(match[1]);
      for (const output of declared) expect(keys.has(output) || computed.has(output), `${name} plan output ${output}`).toBe(true);
    }
  });

  it('worker-ci runs the strict gates unconditionally and the feature gates only on the plan', () => {
    const jobs = reusable('worker-ci').jobs;
    for (const gate of ['format', 'lint', 'typecheck', 'test', 'god-files', 'doctor']) {
      expect(JSON.stringify((jobs[gate] as unknown as { if: string }).if), gate).not.toMatch(/outputs\.(?!active)\w+ == 'true'/);
    }
    const doctor = stepsOf(reusable('worker-ci')).filter(({ job }) => job === 'doctor');
    expect(JSON.stringify(doctor)).toContain('rexezuge doctor --strict');
    for (const [gate, flag] of [
      ['migrations', 'd1'],
      ['locales', 'locales'],
      ['integration', 'integration'],
      ['web-tests', 'webTests'],
    ] as const) {
      expect((jobs[gate] as unknown as { if: string }).if, gate).toContain(`outputs.${flag} == 'true'`);
    }
  });
});

describe('caller templates', () => {
  it('ship one ~10-line caller per kind, identical to what rexezuge sync writes', () => {
    const files = readdirSync(CALLER_TEMPLATES).sort();
    expect(files).toStrictEqual(KINDS.map((kind) => callerFile(kind)).sort());
    for (const kind of KINDS) {
      const text = readFileSync(path.join(CALLER_TEMPLATES, callerFile(kind)), 'utf8');
      expect(text, callerFile(kind)).toBe(renderCaller(kind));
      // ~10 lines of caller, plus its `secrets:` key and one mapping line per secret the kind passes.
      const budget = 22 + (callerSecrets(kind).length === 0 ? 0 : callerSecrets(kind).length + 1);
      expect(text.split('\n').filter((line) => line.trim() !== '' && !line.startsWith('#')).length).toBeLessThanOrEqual(budget);
    }
  });

  it('call an existing reusable workflow at @v1, with inputs it declares and the permissions its jobs need', () => {
    for (const kind of KINDS) {
      const caller = load(path.join(CALLER_TEMPLATES, callerFile(kind)));
      const jobs = Object.values(caller.jobs);
      expect(jobs).toHaveLength(1);
      const job = jobs[0] as Job;
      const match = new RegExp(String.raw`^${WORKFLOW_REF}/([\w-]+)\.yml@${WORKFLOW_TAG}$`).exec(job.uses ?? '');
      expect(match, `${kind}: ${job.uses}`).not.toBeNull();
      const called = reusable(match![1] as string);
      const inputs = inputsOf(called);
      for (const key of Object.keys(job.with ?? {})) expect(inputs, `${kind}: input ${key}`).toHaveProperty(key);
      for (const [key, input] of Object.entries(inputs)) {
        if (input.required === true) expect(job.with, `${kind}: required input ${key}`).toHaveProperty(key);
      }
      for (const [calledKey, calledJob] of Object.entries(called.jobs)) {
        for (const [scope, level] of Object.entries(calledJob.permissions ?? {})) {
          expect(LEVEL[job.permissions?.[scope] ?? 'none'], `${kind}: ${calledKey} needs ${scope}: ${level}`).toBeGreaterThanOrEqual(
            LEVEL[level] ?? 0,
          );
        }
      }
    }
  });

  it('CD triggers on the CI workflow by its name', () => {
    const ci = load(path.join(CALLER_TEMPLATES, callerFile('ci')));
    const cd = load(path.join(CALLER_TEMPLATES, callerFile('cd')));
    const name = (parse(readFileSync(path.join(CALLER_TEMPLATES, callerFile('ci')), 'utf8')) as { name: string }).name;
    expect((cd.on['workflow_run'] as { workflows: string[] }).workflows).toStrictEqual([name]);
    expect((ci.on['repository_dispatch'] as { types: string[] }).types).toStrictEqual(['upstream-sync']);
    expect((cd.on['repository_dispatch'] as { types: string[] }).types).toStrictEqual(['upstream-sync']);
  });

  it('map exactly the secrets their reusable workflow declares, by name, and never inherit', () => {
    for (const kind of KINDS) {
      const text = readFileSync(path.join(CALLER_TEMPLATES, callerFile(kind)), 'utf8');
      expect(text, kind).not.toContain('inherit');
      const job = Object.values(load(path.join(CALLER_TEMPLATES, callerFile(kind))).jobs)[0] as Job;
      const called = reusable(/\/([\w-]+)\.yml@/.exec(job.uses ?? '')![1] as string);
      const mapped = job.secrets === undefined ? [] : Object.keys(job.secrets as Record<string, string>);
      expect(mapped, kind).toStrictEqual([...callerSecrets(kind)]);
      expect([...mapped].sort(), kind).toStrictEqual(declaredSecrets(called).sort());
      for (const name of mapped) expect((job.secrets as Record<string, string>)[name], `${kind} ${name}`).toBe(`\${{ secrets.${name} }}`);
    }
  });

  it('are what a manifest with backupD1 gets from the generator', () => {
    const manifest = { name: 'demo', scope: '@demo', features: { backupD1: true } };
    expect(callersFor(manifest).map((file) => path.basename(file.path))).toStrictEqual([
      'continuous-integration.yml',
      'continuous-deployment.yml',
      'scheduled-version-update.yml',
      'backup-main.yml',
      'backup-d1.yml',
    ]);
  });
});

describe('reusable workflow secrets', () => {
  it.each(REUSABLE)('%s declares, optional, every secret it reads except GITHUB_TOKEN', (name) => {
    const text = readFileSync(path.join(WORKFLOWS, `${name}.yml`), 'utf8');
    const read = new Set([...text.matchAll(/\bsecrets\.([A-Z][A-Z0-9_]*)\b/g)].map((match) => match[1] as string));
    read.delete('GITHUB_TOKEN');
    const workflow = reusable(name);
    expect(declaredSecrets(workflow).sort(), name).toStrictEqual([...read].sort());
    const declared = (workflow.on['workflow_call'] as { secrets?: Record<string, { required?: boolean }> } | null)?.secrets ?? {};
    for (const [secret, spec] of Object.entries(declared)) expect(spec.required, `${name} ${secret}`).toBe(false);
  });

  it('worker-cd verifies the Cloudflare credentials in plan, after Resolve Trigger and before Checkout, without echoing them', () => {
    const steps = reusable('worker-cd').jobs['plan']?.steps ?? [];
    const names = steps.map((step) => step.name);
    const at = names.indexOf('Verify Cloudflare Credentials');
    expect(at).toBe(names.indexOf('Resolve Trigger') + 1);
    expect(at).toBeLessThan(names.indexOf('Checkout Repository'));
    const step = steps[at] as Step;
    expect(step.if).toBe("${{ steps.trigger.outputs.deploy == 'true' }}");
    expect(step.env).toStrictEqual({
      CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}',
      CLOUDFLARE_ACCOUNT_ID: '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}',
    });
    const run = step.run ?? '';
    expect(run).not.toMatch(/echo[^\n]*\$\{?CLOUDFLARE_(API_TOKEN|ACCOUNT_ID)/);
    expect(run).not.toMatch(/set -x/);
    const annotation = run.split('\n').filter((line) => line.includes('::error'));
    expect(annotation).toHaveLength(1);
    expect(annotation[0]).toContain('Missing Cloudflare Credentials');
  });
});

describe('manifest-driven web build, Pages project and auto-merge', () => {
  const plan = Object.keys(
    planFor(
      { name: 'demo', scope: '@demo', features: { web: { pages: true, spaShell: false } } },
      loadRepo(makeRepo({ 'package.json': '{}' })),
    ),
  );

  it.each(['worker-ci', 'worker-cd'])('%s reads only plan outputs the CLI publishes', (name) => {
    const text = readFileSync(path.join(WORKFLOWS, `${name}.yml`), 'utf8');
    const used = [...text.matchAll(/needs\.plan\.outputs\.(\w+)/g)].map((match) => match[1] ?? '');
    const planJob = Object.keys(reusable(name).jobs.plan?.outputs ?? {});
    const fromManifest = planJob.filter((key) => !['active', 'extraGates', 'deploy', 'ref', 'branch'].includes(key));
    for (const output of fromManifest) expect(plan, `${name} plan output ${output}`).toContain(output);
    for (const output of used) expect(planJob, `${name} uses ${output}`).toContain(output);
  });

  it('builds the SPA through the manifest build script or the package build, in CI and CD', () => {
    for (const name of ['worker-ci', 'worker-cd']) {
      const builds = stepsOf(reusable(name)).filter(({ step }) => (step.run ?? '').includes('pnpm run "$BUILD_SCRIPT"'));
      expect(builds.length, name).toBeGreaterThan(0);
      for (const { step } of builds) {
        expect(step.run).toContain('pnpm --filter "$WEB_FILTER" run build');
        expect(step.env?.['BUILD_SCRIPT']).toBe('${{ needs.plan.outputs.webBuildScript }}');
      }
    }
  });

  it('resolves the Pages project: manifest, then the repository variable, then <name>-web', () => {
    const text = readFileSync(path.join(WORKFLOWS, 'worker-cd.yml'), 'utf8');
    expect(text).toContain(
      'PROJECT: ${{ needs.plan.outputs.pagesProject || vars.CLOUDFLARE_PAGES_PROJECT_NAME || needs.plan.outputs.pagesProjectDefault }}',
    );
  });

  it('auto-merges by Dependabot group, never by branch name, and never a major', () => {
    const job = reusable('worker-ci').jobs['dependabot-auto-merge'];
    const metadata = job?.steps?.find((step) => step.uses?.startsWith('dependabot/fetch-metadata@'));
    expect(metadata?.uses).toMatch(/^dependabot\/fetch-metadata@[0-9a-f]{40}$/);
    const merge = job?.steps?.find((step) => (step.run ?? '').includes('gh pr merge'));
    expect(merge?.run).toContain('kit | toolchain | cloudflare');
    expect(merge?.run).toContain('semver-patch');
    expect(merge?.run).not.toContain('semver-major');
    expect(merge?.run).not.toContain('HEAD_REF');
    expect(merge?.env?.['DEPENDENCY_GROUP']).toBe('${{ steps.metadata.outputs.dependency-group }}');
  });
});

describe('dependabot template', () => {
  it('groups kit, toolchain and cloudflare on the root npm ecosystem', () => {
    const config = parse(readFileSync(path.join(SDK_ROOT, 'packages/tooling/src/github/dependabot.yml'), 'utf8')) as {
      updates: Array<{ 'package-ecosystem': string; directory: string; groups: Record<string, unknown> }>;
    };
    expect(config.updates[0]).toMatchObject({ 'package-ecosystem': 'npm', directory: '/' });
    expect(Object.keys(config.updates[0]?.groups ?? {})).toStrictEqual(['kit', 'toolchain', 'cloudflare']);
  });
});
