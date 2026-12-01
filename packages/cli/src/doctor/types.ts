import type { Repo } from '../repo.ts';

export type Severity = 'error' | 'warn';

/**
 * What a check answers about one repo. `skipped` carries the reason the check does not apply
 * (a repo without D1 has no migrations lock to require); a skipped check is left out of the score.
 */
export type CheckOutcome =
  | { readonly ok: true; readonly notes?: readonly string[]; readonly skipped?: undefined }
  | { readonly ok: false; readonly details?: readonly string[]; readonly skipped?: undefined }
  | { readonly skipped: string; readonly ok?: undefined };

/**
 * One conformance rule. The registry is the open side of doctor: the built-ins below, and the
 * checks a repo adds through `extensions.doctor.checks`, are the same shape.
 */
export interface Check {
  /**
  Stable, dotted, lower-case: `catalog.no-overrides`. A repo disables a WARN check by this id.
  */
  readonly id: string;
  readonly severity: Severity;
  /**
  What the check requires, as a statement that is true when it passes.
  */
  readonly title: string;
  /**
  Why it failed, shown with the details.
  */
  readonly message: string;
  /**
  What a human does about it.
  */
  readonly fix: string;
  /**
  Whether `rexezuge sync --write` repairs it.
  */
  readonly autoFixable: boolean;
  run(repo: Repo): CheckOutcome | Promise<CheckOutcome>;
}

export type FindingStatus = 'pass' | 'fail' | 'skipped' | 'disabled';

export interface Finding {
  readonly id: string;
  readonly severity: Severity;
  readonly status: FindingStatus;
  readonly title: string;
  /**
  Empty when the check passed.
  */
  readonly message: string;
  readonly fix: string;
  readonly autoFixable: boolean;
  readonly details: readonly string[];
  /**
  Informational lines of a check that passed (a declared exemption the report keeps visible). Absent when there are none.
  */
  readonly notes?: readonly string[];
  /**
  Why it was skipped or disabled.
  */
  readonly reason?: string;
}

export interface DoctorReport {
  readonly root: string;
  readonly cliVersion: string;
  /**
  0 to 100; 100 only when every applicable check passes.
  */
  readonly score: number;
  readonly errors: number;
  readonly warnings: number;
  readonly findings: readonly Finding[];
}
