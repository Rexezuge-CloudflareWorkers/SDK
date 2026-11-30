/**
 * Reading `migrations.lock.json`: the kit format and the legacy map format.
 */
import { readFileSync } from 'node:fs';
import type { MigrationEntry, MigrationLockFile } from '../verify-migrations.ts';

/**
The lock's format version. Bumped only on an incompatible shape change.
*/
const LOCK_VERSION = 1;

const DIGEST_PATTERN = /^(?:sha256:)?([a-f0-9]{64})$/;

/**
 * Parse a lock's JSON into the kit shape. Accepts the kit format (`migrations: [{ name, sha256 }]`) and the
 * legacy map format (`migrations: { "<file>": "<digest>" }`, the digest optionally `sha256:`-prefixed) that
 * pre-kit repos wrote. A legacy lock is normalised in memory and flagged; its digests are carried over verbatim
 * (prefix stripped), so an upgrade never re-blesses a drifted file. Anything else, including a malformed digest,
 * is `null` (never guessed at).
 */
function readLock(parsed: unknown): { lock: MigrationLockFile; legacy: boolean } | null {
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const { migrations, baseline } = parsed as { migrations?: unknown; baseline?: unknown };
  if (baseline !== undefined && typeof baseline !== 'string') return null;
  const base = typeof baseline === 'string' ? { baseline } : {};
  if (Array.isArray(migrations)) {
    const entries: MigrationEntry[] = [];
    for (const item of migrations as unknown[]) {
      const entry = item as { name?: unknown; sha256?: unknown } | null;
      if (typeof entry?.name !== 'string' || typeof entry.sha256 !== 'string') return null;
      entries.push({ name: entry.name, sha256: entry.sha256 });
    }
    return { lock: { version: LOCK_VERSION, ...base, migrations: entries }, legacy: false };
  }
  if (typeof migrations === 'object' && migrations !== null) {
    const entries: MigrationEntry[] = [];
    for (const [name, digest] of Object.entries(migrations)) {
      const match = typeof digest === 'string' ? DIGEST_PATTERN.exec(digest) : null;
      if (match?.[1] === undefined) return null;
      entries.push({ name, sha256: match[1] });
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    return { lock: { version: LOCK_VERSION, ...base, migrations: entries }, legacy: true };
  }
  return null;
}

/**
 * Read and normalise the lock at `lockPath`: the lock and whether it was the legacy format, or the problem to report
 * (invalid JSON, an unrecognised shape).
 */
function readLockFile(lockPath: string, name: string): { lock: MigrationLockFile; legacy: boolean } | { problem: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(lockPath, 'utf8'));
  } catch {
    return { problem: `${name} is not valid JSON` };
  }
  return readLock(parsed) ?? { problem: `${name} has an unrecognised shape (expected { version, migrations: [{ name, sha256 }] })` };
}

export { LOCK_VERSION, readLockFile };
