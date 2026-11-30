import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { checkGodFiles, checkGodFilesCli, readAllowlist } from './check-god-files.ts';
import {
  evaluateRatchet,
  parseAllowlistEntries,
  ratchetEntries,
  ratchetLines,
  readAllowlistEntries,
  updateAllowlist,
  writeAllowlistEntries,
} from './god-files-ratchet.ts';

function tempTree(files: Record<string, string>): string {
  const root = mkdtempSync(path.join(tmpdir(), 'god-ratchet-'));
  for (const [name, content] of Object.entries(files)) {
    const file = path.join(root, name);
    mkdirSync(path.join(file, '..'), { recursive: true });
    writeFileSync(file, content, 'utf8');
  }
  return root;
}

const pad = (lines: number): string => Array.from({ length: lines }, (_, index) => `// line ${index}`).join('\n');

describe('the allowlist ratchet', () => {
  it('fails a counted file that grew, even in warn-only mode', () => {
    const root = tempTree({ 'src/big.ts': pad(360) });
    const report = checkGodFiles({ root, allowlist: [{ file: 'src/big.ts', lines: 350 }] });
    expect(report.passed).toBe(false);
    expect(report.ratchet.grown).toStrictEqual([{ file: 'src/big.ts', lines: 360, recorded: 350 }]);
    expect(report.reported).toContain('grew past their recorded size');
    expect(ratchetLines(report.ratchet)[0]).toBe('GROWN 360 > 350 src/big.ts');
  });

  it('passes a counted file at or below its record, and reports shrinkage', () => {
    const root = tempTree({ 'src/big.ts': pad(330) });
    expect(checkGodFiles({ root, allowlist: [{ file: 'src/big.ts', lines: 330 }] }).passed).toBe(true);
    const shrunk = checkGodFiles({ root, allowlist: [{ file: 'src/big.ts', lines: 400 }] });
    expect(shrunk.passed).toBe(true);
    expect(shrunk.ratchet.shrunk).toStrictEqual([{ file: 'src/big.ts', lines: 330, recorded: 400 }]);
  });

  it('reports a file under the soft limit as removable and a missing one as stale', () => {
    const root = tempTree({ 'src/small.ts': pad(20) });
    const report = checkGodFiles({ root, allowlist: [{ file: 'src/small.ts', lines: 500 }, 'src/gone.ts'] });
    expect(report.passed).toBe(true);
    expect(report.ratchet.removable).toStrictEqual(['src/small.ts']);
    expect(report.ratchet.stale).toStrictEqual(['src/gone.ts']);
  });

  it('keeps plain paths and directory prefixes working, unratcheted and never failing', () => {
    const root = tempTree({ 'src/big.ts': pad(900), 'legacy/a.ts': pad(500) });
    const report = checkGodFiles({ root, allowlist: ['src/big.ts', 'legacy/'], failOnHard: true });
    expect(report.passed).toBe(true);
    expect(report.findings).toStrictEqual([]);
    expect(report.ratchet.unratcheted).toStrictEqual(['src/big.ts', 'legacy/']);
    // The path-only reader still answers what it always did.
    expect(evaluateRatchet(['src/big.ts'], new Map([['src/big.ts', 900]]), 300).unratcheted).toStrictEqual(['src/big.ts']);
  });

  it('migrates a plain list: the first write records current sizes, and writes only ever lower', () => {
    const measured = new Map([
      ['a.ts', 450],
      ['b.ts', 380],
      ['c.ts', 250],
      ['d.ts', 520],
    ]);
    const next = ratchetEntries(
      ['a.ts', { file: 'b.ts', lines: 400 }, { file: 'c.ts', lines: 600 }, { file: 'd.ts', lines: 500 }, 'gone.ts', 'dir/'],
      measured,
      300,
    );
    expect(next).toStrictEqual([
      { file: 'a.ts', lines: 450 }, // first run: current size
      { file: 'b.ts', lines: 380 }, // lowered
      // c.ts dropped (under the soft limit)
      { file: 'd.ts', lines: 500 }, // grew to 520: the record is never raised
      'dir/',
    ]);
    // Idempotent.
    expect(ratchetEntries(next, measured, 300)).toStrictEqual(next);
  });

  it('never adds an entry for a new offender', () => {
    expect(ratchetEntries([], new Map([['new.ts', 999]]), 300)).toStrictEqual([]);
  });

  it('round-trips the file, and refuses a malformed one', () => {
    const root = tempTree({ 'allow.json': '[]' });
    const file = path.join(root, 'allow.json');
    expect(readAllowlistEntries(path.join(root, 'absent.json'))).toStrictEqual([]);
    writeAllowlistEntries(file, ['src/a.ts', { file: 'src/b.ts', lines: 410 }]);
    expect(readAllowlistEntries(file)).toStrictEqual(['src/a.ts', { file: 'src/b.ts', lines: 410 }]);
    expect(readAllowlist(file)).toStrictEqual(['src/a.ts', 'src/b.ts']);
    writeAllowlistEntries(file, []);
    expect(readFileSync(file, 'utf8')).toBe('[]\n');
    for (const bad of [{}, [5], [{ file: 'a.ts' }], [{ file: 'a.ts', lines: 0 }], [{ file: 'a.ts', lines: 1.5 }], [null]]) {
      expect(() => parseAllowlistEntries(bad, 'x.json')).toThrow(/must be a JSON array/);
    }
  });

  it('updateAllowlist rewrites the file only when something lowers', () => {
    const root = tempTree({ 'allow.json': JSON.stringify(['src/big.ts']) });
    const file = path.join(root, 'allow.json');
    const measured = new Map([['src/big.ts', 420]]);
    expect(updateAllowlist(file, measured, 300)).toBe(true);
    expect(readAllowlistEntries(file)).toStrictEqual([{ file: 'src/big.ts', lines: 420 }]);
    expect(updateAllowlist(file, measured, 300)).toBe(false);
  });

  it('--ratchet on the script CLI migrates, then guards', () => {
    const root = tempTree({ 'src/big.ts': pad(350), 'scripts/god-files.allowlist.json': JSON.stringify(['src/big.ts']) });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(checkGodFilesCli([root, '--ratchet'])).toBe(0);
    expect(readAllowlistEntries(path.join(root, 'scripts/god-files.allowlist.json'))).toStrictEqual([{ file: 'src/big.ts', lines: 350 }]);
    writeFileSync(path.join(root, 'src/big.ts'), pad(360));
    log.mockClear();
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit');
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => checkGodFilesCli([root])).toThrow('exit');
    exit.mockRestore();
    error.mockRestore();
    expect(log.mock.calls.flat().join('\n')).toContain('GROWN 360 > 350 src/big.ts');
    // `--ratchet` never raises the record.
    writeFileSync(path.join(root, 'src/big.ts'), pad(340));
    expect(checkGodFilesCli([root, '--update'])).toBe(0);
    expect(readAllowlistEntries(path.join(root, 'scripts/god-files.allowlist.json'))).toStrictEqual([{ file: 'src/big.ts', lines: 340 }]);
    log.mockRestore();
  });
});
