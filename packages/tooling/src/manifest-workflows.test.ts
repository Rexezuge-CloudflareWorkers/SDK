import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { GENERATED_WORKFLOW_FILES, isGeneratedWorkflowFile, validateManifest } from './manifest.ts';

const MINIMAL = { name: 'pigeongram', scope: '@pigeongram' };

function errorsOf(workflows: unknown): string[] {
  const result = validateManifest({ ...MINIMAL, workflows });
  return result.ok ? [] : result.errors;
}

describe('manifest workflows.repoOwned', () => {
  it('accepts a declared repo-owned workflow with a reason', () => {
    expect(errorsOf({ repoOwned: [{ file: 'android-build.yml', reason: 'Builds the signed APK with the Android SDK.' }] })).toEqual([]);
    expect(errorsOf({})).toEqual([]);
    expect(errorsOf({ repoOwned: [] })).toEqual([]);
  });

  it('requires a non-empty reason', () => {
    expect(errorsOf({ repoOwned: [{ file: 'android-build.yml' }] })).toEqual([expect.stringContaining('reason')]);
    expect(errorsOf({ repoOwned: [{ file: 'android-build.yml', reason: '' }] })).toEqual([expect.stringContaining('reason')]);
    expect(errorsOf({ repoOwned: [{ file: 'android-build.yml', reason: ' '.repeat(3) }] })).toEqual([expect.stringContaining('reason')]);
  });

  it.each(GENERATED_WORKFLOW_FILES)('never accepts the generated file %s', (file) => {
    expect(errorsOf({ repoOwned: [{ file, reason: 'because' }] })).toEqual([expect.stringContaining('can never be repo-owned')]);
    expect(errorsOf({ repoOwned: [{ file: file.toUpperCase(), reason: 'because' }] })).toHaveLength(1);
  });

  it.each(['ci.yml', 'deploy.yaml', 'Worker-CD.yml', 'cd.yml', 'version-update.yml', 'worker-ci.yml'])(
    'refuses %s too: sync recognises it as a caller and would replace it',
    (file) => {
      expect(isGeneratedWorkflowFile(file)).toBe(true);
      expect(errorsOf({ repoOwned: [{ file, reason: 'because' }] })).toEqual([expect.stringContaining('can never be repo-owned')]);
    },
  );

  it('allows a name sync has no equivalent for', () => {
    expect(isGeneratedWorkflowFile('android-build.yml')).toBe(false);
  });

  it('keeps the CI and CD callers in the generated list', () => {
    expect(GENERATED_WORKFLOW_FILES).toEqual(expect.arrayContaining(['continuous-integration.yml', 'continuous-deployment.yml']));
  });

  it.each(['.github/workflows/x.yml', '../x.yml', 'x.txt', 'a b.yml', '', 'dir/x.yaml'])('refuses the file value %j', (file) => {
    expect(errorsOf({ repoOwned: [{ file, reason: 'because' }] })).not.toEqual([]);
  });

  it('refuses unknown keys, a non-array and duplicates', () => {
    expect(errorsOf({ repoOwned: [{ file: 'a.yml', reason: 'r', extra: 1 }] })).toEqual([expect.stringContaining('unknown key')]);
    expect(errorsOf({ other: 1 })).toEqual([expect.stringContaining('unknown key')]);
    expect(errorsOf({ repoOwned: 'a.yml' })).toEqual([expect.stringContaining('array')]);
    expect(
      errorsOf({
        repoOwned: [
          { file: 'a.yml', reason: 'r' },
          { file: 'A.yml', reason: 'r' },
        ],
      }),
    ).toEqual([expect.stringContaining('duplicate')]);
  });

  it('is described by the shipped JSON Schema, with the same reserved files', () => {
    const schema = JSON.parse(readFileSync(new URL('../schema/manifest.schema.json', import.meta.url), 'utf8')) as {
      properties: {
        workflows: { properties: { repoOwned: { items: { required: string[]; properties: { file: { not: { enum: string[] } } } } } } };
      };
    };
    const item = schema.properties.workflows.properties.repoOwned.items;
    expect(item.required).toEqual(['file', 'reason']);
    expect([...item.properties.file.not.enum].sort()).toEqual([...GENERATED_WORKFLOW_FILES].sort());
  });
});
