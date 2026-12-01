import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { runDoctor } from '@rexezuge/cli';
import { describe, expect, it } from 'vitest';
import { KNOWN_FEATURES, parseFeatures } from './features.ts';
import { scaffold } from './scaffold.ts';

/**
 * Every combination of the known features the scaffolder accepts, derived from `KNOWN_FEATURES` itself: a feature
 * added without a matrix row cannot exist, because the row is generated.
 */
function supportedCombinations(): string[] {
  const combinations: string[] = [];
  for (let mask = 0; mask < 1 << KNOWN_FEATURES.length; mask += 1) {
    const list = KNOWN_FEATURES.filter((_, index) => (mask & (1 << index)) !== 0).join(',');
    try {
      parseFeatures(list);
      combinations.push(list);
    } catch {
      // An unsupported combination (backup-d1 without d1) is refused by the parser, so it is not scaffolded.
    }
  }
  return combinations;
}

function filesUnder(dir: string, prefix = ''): string[] {
  return readdirSync(path.join(dir, prefix)).flatMap((entry) => {
    const rel = prefix === '' ? entry : `${prefix}/${entry}`;
    return statSync(path.join(dir, rel)).isDirectory() ? filesUnder(dir, rel) : [rel];
  });
}

const COMBINATIONS = supportedCombinations();

describe('scaffold feature matrix', () => {
  it('covers every combination the parser accepts (12 for the four known features)', () => {
    expect(KNOWN_FEATURES).toEqual(['d1', 'web', 'background', 'backup-d1']);
    expect(COMBINATIONS).toHaveLength(12);
    expect(COMBINATIONS).toContain('');
    expect(COMBINATIONS).toContain('d1,web,background,backup-d1');
    expect(COMBINATIONS).not.toContain('backup-d1');
  });

  it.each(COMBINATIONS)('scaffolds "%s" and passes every doctor check, with no install', async (features) => {
    const dir = path.join(mkdtempSync(path.join(tmpdir(), 'create-worker-matrix-')), 'lean');
    scaffold({ dir, name: 'lean', features: parseFeatures(features), year: '2026' });

    const report = await runDoctor(dir);
    const failed = report.findings.filter((finding) => finding.status === 'fail');
    expect(failed, failed.map((finding) => `${finding.id}: ${finding.details.join('; ')}`).join('\n')).toEqual([]);
    expect(report.errors).toBe(0);
    expect(report.warnings).toBe(0);
    expect(report.score).toBe(100);
    expect(existsSync(path.join(dir, 'node_modules'))).toBe(false);

    const on = new Set(features.split(',').filter(Boolean));
    const has = (rel: string): boolean => existsSync(path.join(dir, rel));
    expect(has('migrations')).toBe(on.has('d1'));
    expect(has('apps/web')).toBe(on.has('web'));
    expect(has('functions/[[path]].ts')).toBe(on.has('web'));
    expect(has('apps/background')).toBe(on.has('background'));
    expect(has('.github/workflows/backup-d1.yml')).toBe(on.has('backup-d1'));
    expect(readFileSync(path.join(dir, 'apps/api/src/index.ts'), 'utf8').includes('UserIdentityService')).toBe(on.has('d1'));

    // No template tag survives rendering in any generated text file, whatever the feature mix.
    for (const rel of filesUnder(dir)) {
      if (rel === 'CLAUDE.md') continue;
      expect(readFileSync(path.join(dir, rel), 'utf8'), rel).not.toMatch(/\{\{[#^/]/);
    }
  });
});
