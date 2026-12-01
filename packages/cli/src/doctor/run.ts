import { loadRepo } from '../repo.ts';
import type { Repo } from '../repo.ts';
import { CLI_VERSION } from '../version.ts';
import { loadExtensions } from './extensions.ts';
import { BUILTIN_CHECKS } from './registry.ts';
import type { Check, DoctorReport, Finding } from './types.ts';

const WEIGHT = { error: 3, warn: 1 } as const;

/**
 * `floor(earned / total * 100)`: 100 means every applicable check passed, never a rounded-up near miss.
 * Skipped and disabled checks are outside both sums.
 */
export function scoreOf(findings: readonly Finding[]): number {
  const counted = findings.filter((finding) => finding.status === 'pass' || finding.status === 'fail');
  const total = counted.reduce((sum, finding) => sum + WEIGHT[finding.severity], 0);
  const earned = counted.filter((finding) => finding.status === 'pass').reduce((sum, finding) => sum + WEIGHT[finding.severity], 0);
  return total === 0 ? 100 : Math.floor((earned / total) * 100);
}

async function runCheck(check: Check, repo: Repo, disabledReason: string | undefined): Promise<Finding> {
  const base = { id: check.id, severity: check.severity, title: check.title, fix: check.fix, autoFixable: check.autoFixable };
  if (disabledReason !== undefined) return { ...base, status: 'disabled', message: '', details: [], reason: disabledReason };
  try {
    const outcome = await check.run(repo);
    if (outcome.skipped !== undefined) return { ...base, status: 'skipped', message: '', details: [], reason: outcome.skipped };
    if (outcome.ok) {
      return { ...base, status: 'pass', message: '', details: [], ...(outcome.notes?.length ? { notes: outcome.notes } : {}) };
    }
    return { ...base, status: 'fail', message: check.message, details: outcome.details ?? [] };
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : String(error);
    return { ...base, status: 'fail', message: check.message, details: [`the check itself threw: ${reason}`] };
  }
}

/**
 * Run every check (built-in, then the repo's own) against an already-loaded repo.
 */
export async function diagnose(repo: Repo): Promise<DoctorReport> {
  const extensions = await loadExtensions(repo, BUILTIN_CHECKS);
  const disabled = new Map(extensions.disabled.map((entry) => [entry.id, entry.reason]));
  const findings: Finding[] = [];
  for (const check of [...BUILTIN_CHECKS, ...extensions.checks]) findings.push(await runCheck(check, repo, disabled.get(check.id)));
  if (extensions.problems.length > 0) {
    findings.push({
      id: 'doctor.config',
      severity: 'error',
      status: 'fail',
      title: 'extensions.doctor is valid',
      message: 'The doctor extension block is invalid, so its checks and disables were not applied as written.',
      fix: 'Fix extensions.doctor in .rexezuge.jsonc: only WARN checks can be disabled, each with a reason.',
      autoFixable: false,
      details: extensions.problems,
    });
  }
  return {
    root: repo.root,
    cliVersion: CLI_VERSION,
    score: scoreOf(findings),
    errors: findings.filter((finding) => finding.status === 'fail' && finding.severity === 'error').length,
    warnings: findings.filter((finding) => finding.status === 'fail' && finding.severity === 'warn').length,
    findings,
  };
}

export async function runDoctor(root: string): Promise<DoctorReport> {
  return diagnose(loadRepo(root));
}
