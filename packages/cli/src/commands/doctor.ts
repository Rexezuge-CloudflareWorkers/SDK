import { parseCommand } from '../args.ts';
import { runDoctor } from '../doctor/run.ts';
import type { DoctorReport } from '../doctor/types.ts';
import type { Io } from '../io.ts';

export function formatReport(report: DoctorReport): string[] {
  const lines = [
    `rexezuge doctor: ${report.root} (cli ${report.cliVersion})`,
    `Score: ${report.score}/100 (${report.errors} error(s), ${report.warnings} warning(s))`,
    '',
  ];
  for (const finding of report.findings) {
    if (finding.status === 'fail') {
      lines.push(`FAIL ${finding.severity.toUpperCase()} ${finding.id}: ${finding.message}`);
      for (const detail of finding.details) lines.push(`    - ${detail}`);
      lines.push(`    fix: ${finding.fix}${finding.autoFixable ? ' [auto-fixable: rexezuge sync --write]' : ''}`);
    } else if (finding.status === 'pass' && finding.notes !== undefined) {
      for (const note of finding.notes) lines.push(`INFO ${finding.id}: ${note}`);
    } else if (finding.status === 'disabled') {
      lines.push(`OFF  ${finding.severity.toUpperCase()} ${finding.id}: disabled (${finding.reason ?? ''})`);
    }
  }
  const passed = report.findings.filter((finding) => finding.status === 'pass').length;
  const skipped = report.findings.filter((finding) => finding.status === 'skipped').length;
  lines.push(`${passed} passed, ${skipped} not applicable`);
  return lines;
}

/**
 * `rexezuge doctor [--json] [--strict]`. Exit 1 when an ERROR check fails (with `--strict`, a WARN too).
 */
export async function doctorCommand(args: readonly string[], io: Io): Promise<number> {
  const { cwd, json, values } = parseCommand(args, { strict: { type: 'boolean' } } as const);
  const report = await runDoctor(cwd);
  if (json) io.out(JSON.stringify(report, null, 2));
  else for (const line of formatReport(report)) io.out(line);
  return report.errors > 0 || (values.strict === true && report.warnings > 0) ? 1 : 0;
}
