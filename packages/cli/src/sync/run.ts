import { loadRepo } from '../repo.ts';
import { diagnose } from '../doctor/run.ts';
import type { DoctorReport } from '../doctor/types.ts';
import { FIXES } from './fixes.ts';
import { lineDelta, Plan } from './plan.ts';
import type { Change } from './plan.ts';

export interface SyncResult {
  readonly root: string;
  readonly write: boolean;
  readonly before: DoctorReport;
  /**
  Score after the plan is applied; null in a dry run, which changes nothing.
  */
  readonly after: DoctorReport | null;
  readonly changes: ReadonlyArray<Change & { added?: number; removed?: number }>;
  /**
  Failing auto-fixable checks whose fix declined to act (a file that is the repo's own).
  */
  readonly unfixed: readonly string[];
  /**
  What a fix deliberately left alone (an unpublished package, a `link:` specifier).
  */
  readonly notes: readonly string[];
}

/**
 * Compute the plan for every failing auto-fixable check and, with `write`, apply it. Dry run is the default.
 */
export async function runSync(root: string, write: boolean): Promise<SyncResult> {
  const repo = loadRepo(root);
  const before = await diagnose(repo);
  const plan = new Plan(repo);
  const unfixed: string[] = [];
  for (const finding of before.findings) {
    const fix = FIXES[finding.id];
    if (finding.status !== 'fail' || fix === undefined) continue;
    const size = plan.list.length;
    const touched = JSON.stringify(plan.list);
    fix(repo, plan);
    if (plan.list.length === size && JSON.stringify(plan.list) === touched) unfixed.push(finding.id);
  }
  const changes = plan.list.map((change) => {
    if (change.op !== 'write') return change;
    return { ...change, ...lineDelta(repo.read(change.path), change.content) };
  });
  if (!write) return { root: repo.root, write, before, after: null, changes, unfixed, notes: plan.reported };
  plan.apply();
  return { root: repo.root, write, before, after: await diagnose(loadRepo(root)), changes, unfixed, notes: plan.reported };
}
