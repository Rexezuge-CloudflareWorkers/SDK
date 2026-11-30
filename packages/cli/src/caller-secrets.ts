import { callerKindForWorkflow, callerSecrets, secretsBlock, WORKFLOW_REF } from './workflow-callers.ts';

const USES = new RegExp(String.raw`^(\s*)uses:\s*${WORKFLOW_REF.replaceAll('.', String.raw`\.`)}/([\w-]+)\.ya?ml@\S+`);
const INHERIT = /^\s*secrets:\s*inherit\s*(?:#.*)?$/;
const SECRETS_KEY = /^\s*secrets:/;
const significant = (line: string): boolean => line.trim() !== '' && !line.trimStart().startsWith('#');
const indentOf = (line: string): number => line.length - line.trimStart().length;

/**
 * One job that calls an SDK reusable workflow: where its `uses:` is, which workflow, and where its `secrets:` key is.
 */
interface CallerJob {
  readonly uses: number;
  readonly indent: number;
  readonly workflow: string;
  readonly secrets: number | null;
  readonly inherits: boolean;
}

function callerJobs(lines: readonly string[]): CallerJob[] {
  const jobs: CallerJob[] = [];
  lines.forEach((line, uses) => {
    const match = USES.exec(line);
    if (match === null) return;
    const indent = (match[1] ?? '').length;
    let end = uses + 1;
    while (end < lines.length && (!significant(lines[end] ?? '') || indentOf(lines[end] ?? '') >= indent)) end += 1;
    let start = uses - 1;
    while (start >= 0 && (!significant(lines[start] ?? '') || indentOf(lines[start] ?? '') >= indent)) start -= 1;
    let secrets: number | null = null;
    for (let at = start + 1; at < end; at += 1) {
      if (indentOf(lines[at] ?? '') === indent && SECRETS_KEY.test(lines[at] ?? '')) secrets = at;
    }
    jobs.push({ uses, indent, workflow: match[2] ?? '', secrets, inherits: secrets !== null && INHERIT.test(lines[secrets] ?? '') });
  });
  return jobs;
}

/**
 * Whether a workflow file passes `secrets: inherit` to an SDK reusable workflow.
 */
export function inheritsSecrets(text: string): boolean {
  return callerJobs(text.split('\n')).some((job) => job.inherits);
}

/**
 * The file with each SDK caller job's secrets mapped by name: only the `secrets: inherit` line is rewritten, in place,
 * so `with:`, `permissions:` and every comment around it stay. A job whose kind needs secrets and has no `secrets:` key
 * gets the block right after its `uses:`; a workflow with nothing to map loses the `inherit` line. A job that already
 * maps its own secrets, and any workflow the family does not know, is left as it is.
 */
export function mapCallerSecrets(text: string): string {
  const lines = text.split('\n');
  const edits = new Map<number, { replace: string[]; keep: boolean }>();
  for (const job of callerJobs(lines)) {
    const kind = callerKindForWorkflow(job.workflow);
    if (kind === null) continue;
    const block = secretsBlock(callerSecrets(kind), job.indent);
    if (job.inherits && job.secrets !== null) edits.set(job.secrets, { replace: block, keep: false });
    else if (job.secrets === null && block.length > 0) edits.set(job.uses, { replace: block, keep: true });
  }
  return lines
    .flatMap((line, at) => {
      const edit = edits.get(at);
      if (edit === undefined) return [line];
      return edit.keep ? [line, ...edit.replace] : edit.replace;
    })
    .join('\n');
}
