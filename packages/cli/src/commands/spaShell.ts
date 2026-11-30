import path from 'node:path';
import { ensureSpaShellStub, verifySpaShell } from '@rexezuge/tooling/scripts/spa-shell';
import { parseCommand } from '../args.ts';
import { UsageError } from '../io.ts';
import type { Io } from '../io.ts';

/**
 * `rexezuge spa-shell ensure|verify`: write the empty stub when absent, or fail on a missing, stubbed
 * or half-refreshed shell. `verify` needs the build to have run first.
 */
export function spaShellCommand(args: readonly string[], io: Io): number {
  const { cwd, json, positionals } = parseCommand(args, {} as const);
  const [mode, ...extra] = positionals;
  if ((mode !== 'ensure' && mode !== 'verify') || extra.length > 0) throw new UsageError('usage: rexezuge spa-shell <ensure|verify>');
  if (mode === 'ensure') {
    const result = ensureSpaShellStub({ root: cwd });
    const file = path.relative(cwd, result.path);
    if (json) io.out(JSON.stringify({ ok: true, created: result.created, path: file }, null, 2));
    else io.out(result.created ? `created stub at ${file}` : `${file} already present, left untouched`);
    return 0;
  }
  const { problems, warnings } = verifySpaShell({ root: cwd });
  if (json) io.out(JSON.stringify({ ok: problems.length === 0, problems, warnings }, null, 2));
  else if (problems.length === 0) {
    io.out('SPA shell check passed.');
    for (const warning of warnings) io.out(`warning: ${warning}`);
  } else {
    io.err('SPA shell check failed:');
    for (const problem of problems) io.err(`  - ${problem}`);
  }
  return problems.length === 0 ? 0 : 1;
}
