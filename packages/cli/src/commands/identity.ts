import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { IDENTITY_MIGRATIONS } from '@rexezuge/identity';
import type { Io } from '../io.ts';

export interface AddIdentityOptions {
  readonly dir: string;
  readonly dryRun: boolean;
  readonly json: boolean;
}

export type IdentityPlan =
  | { readonly action: 'write'; readonly mode: 'fresh' | 'upgrade'; readonly file: string; readonly sql: string }
  | { readonly action: 'refuse'; readonly reason: string };

const CREATE = (table: string): RegExp =>
  new RegExp(String.raw`CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["\`\[]?${table}\b["\`\]]?\s*\(`, 'i');

/**
 * Decide what `add-identity` does for a migrations directory.
 *
 * The family's hand-written `NNNN_user_identity.sql` files all do what `IDENTITY_MIGRATIONS[1]` does for a database
 * whose `users` predates the identity columns (add `id`, `current_email`, backfill `user_emails`). A repo that already
 * created `user_emails` (or `users.current_email`) has applied it, in the kit's shape or its own, and a second
 * application is not additive: the command refuses and says which file did it.
 */
export function planIdentity(dir: string): IdentityPlan {
  const names = existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => name.endsWith('.sql'))
        .sort((a, b) => a.localeCompare(b))
    : [];
  const sources = names.map((name) => ({ name, sql: readFileSync(path.join(dir, name), 'utf8') }));
  for (const { name, sql } of sources) {
    const applied = CREATE('user_emails').test(sql) || /ADD\s+COLUMN\s+current_email\b/i.test(sql) || /\bcurrent_email\s+TEXT\b/i.test(sql);
    if (applied)
      return {
        action: 'refuse',
        reason: `${name} already creates the identity tables (user_emails / users.current_email); nothing to add`,
      };
  }
  const named = names.find((name) => /user_identity/i.test(name));
  if (named !== undefined) return { action: 'refuse', reason: `${named} is an identity migration already; nothing to add` };

  const hasUsers = sources.some(({ sql }) => CREATE('users').test(sql));
  const [fresh, upgrade] = IDENTITY_MIGRATIONS;
  const picked = hasUsers ? upgrade : fresh;
  if (picked === undefined) return { action: 'refuse', reason: '@rexezuge/identity ships no migrations' };
  const numbers = names.map((name) => /^(\d+)_/.exec(name)?.[1]).filter((n): n is string => n !== undefined);
  const width = Math.max(4, ...numbers.map((n) => n.length));
  const next = Math.max(0, ...numbers.map(Number)) + 1;
  const header = hasUsers
    ? '-- Identity upgrade from @rexezuge/identity (IDENTITY_MIGRATIONS[1]): the legacy `users` table gains id, current_email and the user_emails registry.\n-- Append one additive phase per legacy table that references users(email): a *_user_id column, backfilled through user_emails.\n'
    : '-- Canonical identity schema from @rexezuge/identity (IDENTITY_MIGRATIONS[0]): users and user_emails.\n';
  return {
    action: 'write',
    mode: hasUsers ? 'upgrade' : 'fresh',
    file: `${String(next).padStart(width, '0')}_user_identity.sql`,
    sql: `${header}${picked.sql.trimStart()}`,
  };
}

export function addIdentity(options: AddIdentityOptions, io: Io): number {
  const plan = planIdentity(options.dir);
  if (plan.action === 'refuse') {
    if (options.json) io.out(JSON.stringify({ ok: false, action: 'refuse', reason: plan.reason }, null, 2));
    else io.err(`add-identity refused: ${plan.reason}`);
    return 1;
  }
  const target = path.join(options.dir, plan.file);
  if (!options.dryRun) {
    mkdirSync(options.dir, { recursive: true });
    writeFileSync(target, plan.sql.endsWith('\n') ? plan.sql : `${plan.sql}\n`, { flag: 'wx' });
  }
  if (options.json)
    io.out(JSON.stringify({ ok: true, action: options.dryRun ? 'dry-run' : 'write', mode: plan.mode, file: plan.file }, null, 2));
  else {
    io.out(`${options.dryRun ? 'would write' : 'wrote'} ${target} (${plan.mode} identity migration)`);
    if (!options.dryRun) io.out('Next: rexezuge migrations lock');
  }
  return 0;
}
