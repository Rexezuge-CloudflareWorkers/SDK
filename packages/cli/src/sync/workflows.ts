import { WORKFLOW_REF } from '../workflow-callers.ts';
import { callerFile, callerKindForFile, renderCaller } from '../workflow-callers.ts';
import type { Repo } from '../repo.ts';
import type { Plan } from './plan.ts';

const isCaller = (content: string): boolean => content.includes(`uses: ${WORKFLOW_REF}/`);

/**
 * Replace every non-caller workflow whose name the family knows with its caller. The file keeps its
 * name when it already has the family's, and is renamed to it otherwise (one caller per kind).
 */
export function workflowFixes(repo: Repo, plan: Plan): void {
  const claimed = new Set<string>();
  const workflows = repo.files.filter((entry) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(entry));
  for (const file of workflows) {
    if (isCaller(repo.read(file) ?? '')) continue;
    const kind = callerKindForFile(file);
    if (kind === null || claimed.has(kind)) continue;
    claimed.add(kind);
    const target = `.github/workflows/${callerFile(kind)}`;
    if (target !== file) plan.delete(file, `replaced by ${callerFile(kind)}`);
    plan.write(target, renderCaller(kind), `caller of ${kind}`);
  }
}
