import path from 'node:path';
import { checkGodFiles, readAllowlistEntries, SOFT_LIMIT } from '@rexezuge/tooling/scripts/check-god-files';
import { ratchetLines, updateAllowlist } from '@rexezuge/tooling/scripts/god-files-ratchet';
import { loadManifest } from '@rexezuge/tooling/manifest';
import { parseCommand } from '../args.ts';
import { UsageError } from '../io.ts';
import type { Io } from '../io.ts';

/**
 * `rexezuge god-files [--allowlist <file>] [--fail-on-hard] [--ratchet|--update] [--json]`: the 300 / 400 line guard,
 * warn-only unless `--fail-on-hard`. The manifest's `quality.godFiles` may only lower the limits.
 *
 * Allowlist entries may carry a recorded size (`{ "file", "lines" }`): a listed file may shrink but never grow (the
 * run fails). `--ratchet` (alias `--update`) rewrites the allowlist so it only ever goes down: it records a missing
 * count at the current size, lowers a shrunk one and drops a file now under the soft limit. It never raises a count
 * or adds an entry.
 */
export function godFilesCommand(args: readonly string[], io: Io): number {
  const { cwd, json, positionals, values } = parseCommand(args, {
    allowlist: { type: 'string' },
    'fail-on-hard': { type: 'boolean' },
    ratchet: { type: 'boolean' },
    update: { type: 'boolean' },
  } as const);
  if (positionals.length > 0) throw new UsageError(`god-files takes no arguments, got: ${positionals.join(' ')}`);
  const allowlistFile = path.resolve(cwd, values.allowlist ?? 'scripts/god-files.allowlist.json');
  const limits = loadManifest(cwd)?.quality?.godFiles;
  const report = checkGodFiles({
    root: cwd,
    allowlist: readAllowlistEntries(allowlistFile),
    ...limits,
    failOnHard: values['fail-on-hard'] === true,
  });
  const ratcheting = values.ratchet === true || values.update === true;
  const updated = ratcheting && updateAllowlist(allowlistFile, report.measured, limits?.soft ?? SOFT_LIMIT);
  // After a write the lowering notes are resolved; only a grown file (never raised by a write) is still news.
  const notes = ratchetLines(ratcheting ? { ...report.ratchet, shrunk: [], removable: [], stale: [], unratcheted: [] } : report.ratchet);
  if (json) {
    io.out(
      JSON.stringify(
        {
          ok: report.passed,
          scanned: report.scanned,
          findings: report.findings,
          allowlisted: report.allowlisted,
          ratchet: ratcheting ? { ...report.ratchet, shrunk: [], removable: [], stale: [], unratcheted: [], updated } : report.ratchet,
        },
        null,
        2,
      ),
    );
  } else {
    if (updated) io.out(`Allowlist ratcheted: ${path.relative(cwd, allowlistFile)}`);
    io.out(report.reported);
    for (const finding of report.findings) io.out(`${finding.level === 'critical' ? 'CRITICAL' : 'WARN'} ${finding.lines} ${finding.file}`);
    for (const finding of report.allowlisted) io.out(`ALLOWLISTED ${finding.lines} ${finding.file}`);
    for (const line of notes) io.out(line);
  }
  return report.passed ? 0 : 1;
}
