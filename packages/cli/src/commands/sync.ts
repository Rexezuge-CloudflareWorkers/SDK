import { parseCommand } from '../args.ts';
import { runSync } from '../sync/run.ts';
import type { Io } from '../io.ts';

/**
 * `rexezuge sync [--write] [--json]`: the repairs for what doctor found. A dry run unless `--write`.
 * Exit 0 when nothing failed to apply; 1 when an auto-fixable check was left failing (see `unfixed`).
 */
export async function syncCommand(args: readonly string[], io: Io): Promise<number> {
  const { cwd, json, values } = parseCommand(args, { write: { type: 'boolean' } } as const);
  const result = await runSync(cwd, values.write === true);
  if (json) {
    io.out(JSON.stringify({ ...result, before: result.before.score, after: result.after?.score ?? null }, null, 2));
  } else {
    io.out(`rexezuge sync ${result.write ? '--write' : '(dry run; pass --write to apply)'}: ${result.root}`);
    for (const change of result.changes) {
      const stat = change.op === 'write' ? ` (+${change.added ?? 0} -${change.removed ?? 0})` : '';
      const mark = { write: 'M', symlink: 'L', delete: 'D' }[change.op];
      io.out(`  ${mark} ${change.path}${stat}: ${change.note}`);
    }
    if (result.changes.length === 0) io.out('  nothing to change');
    for (const id of result.unfixed) io.out(`  ! ${id}: needs a human (the file is repo code, not a safe replacement)`);
    for (const note of result.notes) io.out(`  - ${note}`);
    io.out(`Score: ${result.before.score}${result.after === null ? '' : ` -> ${result.after.score}`}/100`);
  }
  return result.unfixed.length > 0 ? 1 : 0;
}
