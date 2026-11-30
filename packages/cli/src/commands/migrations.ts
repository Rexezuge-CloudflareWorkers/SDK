import path from 'node:path';
import { LOCK_NAME, verifyMigrations } from '@rexezuge/tooling/scripts/verify-migrations';
import { parseCommand } from '../args.ts';
import { UsageError } from '../io.ts';
import type { Io } from '../io.ts';
import { addIdentity } from './identity.ts';
import { migrationsDirFor } from './scripts.ts';

/**
 * `rexezuge migrations verify|lock|add-identity [--dir <migrations>]`. `verify` is read-only (the CI gate);
 * `lock` is the add-only lock write; `add-identity` writes the next numbered `@rexezuge/identity` migration.
 */
export function migrationsCommand(args: readonly string[], io: Io): number {
  const { cwd, json, positionals, values } = parseCommand(args, {
    dir: { type: 'string' },
    'dry-run': { type: 'boolean' },
  } as const);
  const [sub, ...extra] = positionals;
  if ((sub !== 'verify' && sub !== 'lock' && sub !== 'add-identity') || extra.length > 0) {
    throw new UsageError('usage: rexezuge migrations <verify|lock|add-identity>');
  }
  const dir = migrationsDirFor(cwd, values.dir);
  if (sub === 'add-identity') return addIdentity({ dir, dryRun: values['dry-run'] === true, json }, io);

  const write = sub === 'lock';
  const written = write ? verifyMigrations(dir, { write }) : null;
  // `lock` is add-only, so an edited migration survives the write: re-check from disk, as CI will, so the
  // exit code tells the truth instead of reporting a write that blessed nothing.
  const report = written !== null && written.problems.length > 0 ? written : verifyMigrations(dir);
  const ok = report.problems.length === 0;
  if (json) {
    io.out(
      JSON.stringify({ ok, dir: path.relative(cwd, dir), files: report.files, problems: report.problems.map((p) => p.problem) }, null, 2),
    );
  } else if (ok) {
    io.out(
      write
        ? `wrote ${path.join(dir, LOCK_NAME)} (${report.files.length} migration(s) recorded)${written?.legacy === true ? '; upgraded the legacy map-format lock, every digest kept' : ''}`
        : `Migration validation passed (${report.files.length} files, lock in sync).`,
    );
  } else {
    io.err(`Migration ${write ? 'lock' : 'validation'} failed for ${dir}:`);
    for (const problem of report.problems) io.err(`  - ${problem.problem}`);
  }
  return ok ? 0 : 1;
}
