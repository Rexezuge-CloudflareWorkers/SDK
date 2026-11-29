import { callerKindForFile, WORKFLOW_REF } from '../../workflow-callers.ts';
import type { Repo } from '../../repo.ts';
import type { Check } from '../types.ts';

/**
 * The composite actions the family used to copy into every repo and the reusable workflows now inline.
 * Only these are ever removed; any other `.github/actions/*` is the repo's own.
 */
export const FAMILY_ACTIONS: readonly string[] = ['setup-env', 'retry-step'];

const WORKFLOW_FILE = /^\.github\/workflows\/[^/]+\.ya?ml$/;

/**
 * Whether sync replaces this workflow with a caller, so what it references is about to disappear.
 */
function replaced(repo: Repo, file: string): boolean {
  return !(repo.read(file) ?? '').includes(`uses: ${WORKFLOW_REF}/`) && callerKindForFile(file) !== null;
}

const mentions = (text: string, name: string): boolean => new RegExp(String.raw`\.github/actions/${name}(?![\w-])`).test(text);

/**
 * The family action directories no remaining workflow references (directly, or through another referenced action).
 * A workflow that sync will replace with a caller does not count: its references go with it.
 */
export function staleActions(repo: Repo): Array<{ name: string; files: string[] }> {
  const present = FAMILY_ACTIONS.filter((name) => repo.files.some((file) => file.startsWith(`.github/actions/${name}/`)));
  const texts = repo.files.filter((file) => WORKFLOW_FILE.test(file) && !replaced(repo, file)).map((file) => repo.read(file) ?? '');
  const filesOf = (name: string): string[] => repo.files.filter((file) => file.startsWith(`.github/actions/${name}/`));
  const used = new Set<string>();
  let queue = [...texts];
  while (queue.length > 0) {
    const next: string[] = [];
    for (const name of present) {
      if (used.has(name) || queue.every((text) => !mentions(text, name))) continue;
      used.add(name);
      next.push(...filesOf(name).map((file) => repo.read(file) ?? ''));
    }
    queue = next;
  }
  return present.filter((name) => !used.has(name)).map((name) => ({ name, files: filesOf(name) }));
}

export const actionChecks: readonly Check[] = [
  {
    id: 'workflows.stale-actions',
    severity: 'warn',
    title: 'No unreferenced copy of the deleted family composite actions',
    message: 'A `setup-env` / `retry-step` composite action no workflow uses is still in .github/actions.',
    fix: 'Delete it (rexezuge sync --write): the reusable workflows install the toolchain themselves.',
    autoFixable: true,
    run: (repo) => {
      const stale = staleActions(repo);
      return stale.length === 0 ? { ok: true } : { ok: false, details: stale.map((entry) => `.github/actions/${entry.name}`) };
    },
  },
];
