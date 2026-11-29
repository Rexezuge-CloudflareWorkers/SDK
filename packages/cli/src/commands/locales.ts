import path from 'node:path';
import { collectLocaleProblems } from '@rexezuge/tooling/scripts/validate-locales';
import type { LocaleShape } from '@rexezuge/tooling/scripts/validate-locales';
import { parseCommand } from '../args.ts';
import { UsageError } from '../io.ts';
import type { Io } from '../io.ts';

/**
 * `rexezuge locales validate [--dir <locales-dir>] [--base en] [--shape auto|dir|file|module] [--call-sites <src>] [--tags <file>]`:
 * key parity, empty values, `{{placeholder}}` parity; optionally the `t()` call sites and the declared language tags.
 */
export function localesCommand(args: readonly string[], io: Io): number {
  const { cwd, json, positionals, values } = parseCommand(args, {
    dir: { type: 'string' },
    base: { type: 'string' },
    shape: { type: 'string' },
    'call-sites': { type: 'string' },
    tags: { type: 'string' },
  } as const);
  if (positionals.length !== 1 || positionals[0] !== 'validate') throw new UsageError('usage: rexezuge locales validate');
  const shape = values.shape ?? 'auto';
  if (!['auto', 'dir', 'file', 'module'].includes(shape)) throw new UsageError(`--shape must be auto, dir, file or module, got ${shape}`);
  const dir = path.resolve(cwd, values.dir ?? 'apps/web/src/locales');
  const resolve = (value: string | undefined): string | undefined => (value === undefined ? undefined : path.resolve(cwd, value));
  const { report, problems } = collectLocaleProblems({
    dir,
    base: values.base,
    shape: shape as LocaleShape,
    callSiteDir: resolve(values['call-sites']),
    tagsFile: resolve(values.tags),
  });
  const failures = problems.filter((problem) => problem.advisory !== true);
  if (json) {
    io.out(JSON.stringify({ ok: failures.length === 0, locales: report.locales, keys: report.keys, problems }, null, 2));
    return failures.length === 0 ? 0 : 1;
  }
  const advisories = problems.filter((entry) => entry.advisory === true);
  for (const problem of advisories) io.out(`advisory ${problem.locale}: ${problem.problem}`);
  if (failures.length > 0) {
    io.err(`Locale validation failed for ${dir} (${failures.length} problem(s)):`);
    for (const problem of failures) io.err(`  - ${problem.locale}: ${problem.problem}`);
    return 1;
  }
  io.out(`Locale validation passed (${report.locales.length} locales, ${report.keys} keys each).`);
  return 0;
}
