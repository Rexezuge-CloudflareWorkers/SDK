import { BaseDAO } from '@rexezuge/d1';
import type { D1Queryable } from '@rexezuge/d1';
import type { SubrequestMeter } from '@rexezuge/shared';
import { newAccountId } from './ResolvedAccount.ts';
import type { UserRow } from './ResolvedAccount.ts';

/**
 * The stored form of a handle: lowercase.
 *
 * Every username read and every username write goes through this, so the two
 * can never disagree about case. That agreement is not cosmetic: `username` has
 * no `COLLATE NOCASE` (SQLite defaults to BINARY), so a stored `Alice2` is a
 * *different value* from `alice2` and a lookup that lowercased its parameter
 * would never find it. Normalising at the write points rather than relying on
 * each caller means a future caller cannot reintroduce an unfindable handle by
 * forgetting.
 */
function normalizeUsername(username: string): string {
  return username.trim().toLowerCase();
}

/**
 * `users` rows. Converged from `backend-data/src/dao/UserDAO.ts` (identical in
 * Durable-DAV, Durable-DAV-Router, Edge-Git, Mail-Otter, Mail-Meow; AWS keeps
 * the id/email core without the username methods).
 *
 * Case rule everywhere in this DAO: lowercase the *parameter*, never the
 * column — `lower(col)` makes the index or primary key unusable. It is only
 * sound because every writer stores lowercase through this DAO's own
 * normalisers.
 */
export class UserDAO extends BaseDAO {
  /**
   * @param database The binding.
   * @param meter The invocation's subrequest counter. Optional since 1.10 and
   *   defaulted to unmetered, exactly like `UserEmailDAO`'s: a consumer that
   *   meters its own DAOs must be able to meter this one, or its statements are
   *   subrequests the ceiling never saw.
   */
  public constructor(database: D1Queryable, meter?: SubrequestMeter) {
    super(database, meter);
  }

  /**
   * Create an account, stamped with the identity columns.
   *
   * `INSERT ... ON CONFLICT DO NOTHING` with **no conflict target**, deliberately.
   * `users` carries two unique constraints — the anchor primary key and the
   * unique index on `current_email` — and SQLite applies `DO NOTHING` only to
   * the constraints a named target covers. Naming the anchor therefore left a
   * `current_email` collision as a raised error, which callers cannot tell from
   * a transient D1 failure: it propagated instead of returning `null`, so the
   * opaque-anchor retry never ran and every login request answered 500.
   *
   * Returns the new account's id, or `null` when the insert was a silent no-op —
   * which this DAO establishes by reading the anchor row back and requiring its
   * own generated id to be the one there. The read-back lives here rather than
   * in the caller because a caller that trusted the generated id on a taken
   * anchor would point the address registry at a *phantom* account: the address
   * then resolves to nothing, and the opaque-anchor retry fails the same way.
   * Making the no-op detectable here is what keeps registration from stranding
   * an address forever.
   *
   * The row is stamped `updated_at = now` as well as `created_at`. The canonical
   * schema types `updated_at` nullable, so this is additive there — but a
   * consumer whose `updated_at` is `NOT NULL` cannot relax that through `ALTER`,
   * and D1 forbids the table rebuild that could, so omitting the column left
   * `createUser` — and with it the whole identity package — unusable on such a
   * schema. A created account is a touched account: there is no window in which
   * the row exists with no update timestamp.
   */
  public async createUser(input: { anchor: string; loginEmail: string; now: number }): Promise<string | null> {
    const anchor = input.anchor.toLowerCase();
    const loginEmail = input.loginEmail.toLowerCase();
    const id = newAccountId();
    await this.run('INSERT INTO users (email, created_at, id, current_email, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING', [
      anchor,
      input.now,
      id,
      loginEmail,
      input.now,
    ]);
    const row = await this.getByEmail(anchor);
    return row?.id === id ? id : null;
  }

  /**
   * @param idOrEmail The stable account key, or an anchor address as the
   *   pre-identity fallback. `WHERE id = ? OR email = ?` cannot use either index
   *   as a seek, so this stays off the hot path; login resolves through
   *   `UserIdentityService` instead.
   */
  public async ensureUsername(idOrEmail: string, username: string, now: number): Promise<void> {
    await this.run('UPDATE users SET username = COALESCE(username, ?), updated_at = COALESCE(updated_at, ?) WHERE id = ? OR email = ?', [
      normalizeUsername(username),
      now,
      idOrEmail,
      idOrEmail,
    ]);
  }

  /**
  @param idOrEmail The stable account key, or an anchor address.
  */
  public async setUsername(idOrEmail: string, username: string, now: number): Promise<void> {
    await this.run('UPDATE users SET username = ?, updated_at = ? WHERE id = ? OR email = ?', [
      normalizeUsername(username),
      now,
      idOrEmail,
      idOrEmail,
    ]);
  }

  /**
   * Anchor lookup — used for legacy `*_email` values and cascade resolution.
   *
   * This is *not* a login lookup: an account that has changed its address is not
   * findable here by its new one. It is the pre-identity floor and the
   * attribution read.
   */
  public async getByEmail(email: string): Promise<UserRow | null> {
    return this.first<UserRow>('SELECT * FROM users WHERE email = ? LIMIT 1', [email.toLowerCase()]);
  }

  /**
  The account behind a stable key. Null on a pre-identity database.
  */
  public async getById(id: string): Promise<UserRow | null> {
    return this.first<UserRow>('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
  }

  /**
  The account currently signing in with this address. Identity-era only.
  */
  public async getByCurrentEmail(email: string): Promise<UserRow | null> {
    return this.first<UserRow>('SELECT * FROM users WHERE current_email = ? LIMIT 1', [email.toLowerCase()]);
  }

  /**
   * Move an account's sign-in address.
   *
   * The anchor `email` is deliberately untouched: it is what every legacy
   * `*_email` column and foreign key resolves against. Ordering matters — the
   * caller claims the new address first and revokes the old one third, so a
   * failure between steps never leaves the account without a way to sign in.
   */
  public async setCurrentEmail(id: string, email: string, now: number): Promise<void> {
    await this.run('UPDATE users SET current_email = ?, updated_at = ? WHERE id = ?', [email.toLowerCase(), now, id]);
  }

  /**
  Lookup by handle.
  */
  public async getByUsernameCi(usernameCi: string): Promise<UserRow | null> {
    return this.first<UserRow>('SELECT * FROM users WHERE username = ? LIMIT 1', [usernameCi.toLowerCase()]);
  }
}

export { normalizeUsername };

export { type UserRow } from './ResolvedAccount.ts';
