import path from 'node:path';
import { checkGodFiles, readAllowlist } from '@rexezuge/tooling/scripts/check-god-files';
import { loadManifest } from '@rexezuge/tooling/manifest';
import { parseCommand } from '../args.ts';
import { UsageError } from '../io.ts';
import type { Io } from '../io.ts';

/**
 * `rexezuge god-files [--allowlist <file>] [--fail-on-hard] [--json]`: the 300 / 400 line guard,
 * warn-only unless `--fail-on-hard`. The manifest's `quality.godFiles` may only lower the limits.
 */
export function godFilesCommand(args: readonly string[], io: Io): number {
  const { cwd, json, positionals, values } = parseCommand(args, {
    allowlist: { type: 'string' },
    'fail-on-hard': { type: 'boolean' },
  } as const);
  if (positionals.length > 0) throw new UsageError(`god-files takes no arguments, got: ${positionals.join(' ')}`);
  const allowlist = readAllowlist(path.resolve(cwd, values.allowlist ?? 'scripts/god-files.allowlist.json'));
  const report = checkGodFiles({
    root: cwd,
    allowlist,
    ...loadManifest(cwd)?.quality?.godFiles,
    failOnHard: values['fail-on-hard'] === true,
  });
  if (json) {
    io.out(
      JSON.stringify({ ok: report.passed, scanned: report.scanned, findings: report.findings, allowlisted: report.allowlisted }, null, 2),
    );
  } else {
    io.out(report.reported);
    for (const finding of report.findings) io.out(`${finding.level === 'critical' ? 'CRITICAL' : 'WARN'} ${finding.lines} ${finding.file}`);
    for (const finding of report.allowlisted) io.out(`ALLOWLISTED ${finding.lines} ${finding.file}`);
  }
  return report.passed ? 0 : 1;
}
