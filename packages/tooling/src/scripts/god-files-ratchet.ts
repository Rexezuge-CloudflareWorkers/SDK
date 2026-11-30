/**
 * The allowlist ratchet behind `check-god-files`.
 *
 * An allowlist that only says "this file is known" lets a known offender keep growing: nothing in the report changes
 * while a 420-line module becomes a 900-line one. The ratchet records each listed file's size and refuses growth.
 *
 * ## The format
 *
 * `scripts/god-files.allowlist.json` is a JSON array whose entries are either
 *
 * - a plain path string (`"src/big.ts"`) or a `dir/` prefix: the original form, still valid and still exempting, or
 * - `{ "file": "src/big.ts", "lines": 412 }`: a path with its recorded line count.
 *
 * ## The rules
 *
 * - A counted file that now has **more** lines than recorded **fails** the check (`grown`), in warn-only mode too.
 *   The record cannot be raised by `--ratchet`: raising it is a reviewed, hand-edited diff.
 * - A counted file now **under the soft limit** is `removable` (the entry has done its job), and one that merely
 *   shrank is `shrunk` (the record can be lowered). Neither fails.
 * - A plain path has no record yet: it is `unratcheted` (a directory prefix always is) and does not fail. The
 *   first write (`--ratchet`) records its **current** size, so a repo migrates by running it once.
 * - An entry whose file no longer exists or is exempt (`stale`) is dropped by the write.
 * - The write only ever **lowers** (or first records, or removes): it never adds an entry and never raises a count.
 */
import { readFileSync, writeFileSync } from 'node:fs';

/**
A counted allowlist entry.
*/
export interface CountedAllowlistEntry {
  readonly file: string;
  /**
  The most lines the file may have.
  */
  readonly lines: number;
}

/**
One allowlist entry, plain or counted.
*/
export type AllowlistEntry = string | CountedAllowlistEntry;

/**
What the ratchet found for the allowlisted files of one run.
*/
export interface RatchetReport {
  /**
  Counted files that grew past their record: the failures.
  */
  readonly grown: readonly { file: string; lines: number; recorded: number }[];
  /**
  Counted files smaller than their record but still over the soft limit.
  */
  readonly shrunk: readonly { file: string; lines: number; recorded: number }[];
  /**
  Entries whose file is now at or under the soft limit: remove them.
  */
  readonly removable: readonly string[];
  /**
  Plain entries with no recorded count (including directory prefixes).
  */
  readonly unratcheted: readonly string[];
  /**
  Entries naming a file that was not measured (gone, or exempt from the check).
  */
  readonly stale: readonly string[];
}

/**
The path an entry names.
*/
export function entryPath(entry: AllowlistEntry): string {
  return typeof entry === 'string' ? entry : entry.file;
}

/**
The recorded line count, or `null` for a plain entry.
*/
export function entryLines(entry: AllowlistEntry): number | null {
  return typeof entry === 'string' ? null : entry.lines;
}

/**
 * Validate a parsed allowlist. A malformed entry is an error rather than being dropped, because dropping it silently
 * un-reports a known offender.
 */
export function parseAllowlistEntries(parsed: unknown, file: string): AllowlistEntry[] {
  if (!Array.isArray(parsed)) throw new Error(`${file} must be a JSON array of repo-relative path strings or { file, lines } objects.`);
  const out: AllowlistEntry[] = [];
  for (const entry of parsed as unknown[]) {
    const counted = entry as Partial<CountedAllowlistEntry> | null;
    if (typeof entry === 'string') {
      out.push(entry);
    } else if (
      typeof counted === 'object' &&
      counted !== null &&
      typeof counted.file === 'string' &&
      typeof counted.lines === 'number' &&
      Number.isSafeInteger(counted.lines) &&
      counted.lines > 0
    ) {
      out.push({ file: counted.file, lines: counted.lines });
    } else {
      throw new Error(`${file} must be a JSON array of repo-relative path strings or { file, lines } objects.`);
    }
  }
  return out;
}

/**
 * Compare the allowlist with the measured sizes (repo-relative path to line count, for every scanned file).
 */
export function evaluateRatchet(entries: readonly AllowlistEntry[], measured: ReadonlyMap<string, number>, soft: number): RatchetReport {
  const grown: { file: string; lines: number; recorded: number }[] = [];
  const shrunk: { file: string; lines: number; recorded: number }[] = [];
  const removable: string[] = [];
  const unratcheted: string[] = [];
  const stale: string[] = [];
  for (const entry of entries) {
    const file = entryPath(entry);
    if (file.endsWith('/')) {
      unratcheted.push(file);
      continue;
    }
    const recorded = entryLines(entry);
    const lines = measured.get(file);
    if (lines === undefined) stale.push(file);
    else if (lines <= soft) removable.push(file);
    else if (recorded === null) unratcheted.push(file);
    else if (lines > recorded) grown.push({ file, lines, recorded });
    else if (lines < recorded) shrunk.push({ file, lines, recorded });
  }
  return { grown, shrunk, removable, unratcheted, stale };
}

/**
 * The allowlist after a `--ratchet` write: counts recorded where missing, lowered where the file shrank, entries
 * removed where the file is under the soft limit or gone. Never raises a count (a grown file keeps its record and
 * keeps failing) and never adds an entry. Directory prefixes pass through unchanged.
 */
export function ratchetEntries(entries: readonly AllowlistEntry[], measured: ReadonlyMap<string, number>, soft: number): AllowlistEntry[] {
  const out: AllowlistEntry[] = [];
  for (const entry of entries) {
    const file = entryPath(entry);
    if (file.endsWith('/')) {
      out.push(entry);
      continue;
    }
    const lines = measured.get(file);
    if (lines === undefined || lines <= soft) continue;
    const recorded = entryLines(entry);
    out.push({ file, lines: recorded === null ? lines : Math.min(recorded, lines) });
  }
  return out;
}

/**
 * Read the allowlist with its counts, or `[]` when the file is absent (a repo with no known offenders). A malformed
 * file throws.
 */
export function readAllowlistEntries(file: string): AllowlistEntry[] {
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error: unknown) {
    throw new Error(`${file} is not valid JSON: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  }
  return parseAllowlistEntries(parsed, file);
}

/**
Write the allowlist back, one entry per line so a diff reads as one file at a time.
*/
export function writeAllowlistEntries(file: string, entries: readonly AllowlistEntry[]): void {
  const lines = entries.map((entry) => `  ${JSON.stringify(entry)}`);
  writeFileSync(file, entries.length === 0 ? '[]\n' : `[\n${lines.join(',\n')}\n]\n`, 'utf8');
}

/**
Print-ready notes for a ratchet report: what grew, shrank, is removable, stale or unratcheted.
*/
export function ratchetLines(ratchet: RatchetReport): string[] {
  return [
    ...ratchet.grown.map((f) => `GROWN ${f.lines} > ${f.recorded} ${f.file}`),
    ...ratchet.shrunk.map((f) => `SHRUNK ${f.lines} < ${f.recorded} ${f.file} (run --ratchet to lower the record)`),
    ...ratchet.removable.map((file) => `REMOVABLE ${file} (now under the soft limit: drop it from the allowlist)`),
    ...ratchet.stale.map((file) => `STALE ${file} (not found among the checked files)`),
    ...ratchet.unratcheted.map((file) => `UNRATCHETED ${file} (no recorded size: run --ratchet to record the current one)`),
  ];
}

/**
 * `--ratchet` / `--update`: rewrite the allowlist file so it only ever goes down (see {@link ratchetEntries}).
 * Returns whether the file changed.
 */
export function updateAllowlist(file: string, measured: ReadonlyMap<string, number>, soft: number): boolean {
  const before = readAllowlistEntries(file);
  const after = ratchetEntries(before, measured, soft);
  if (JSON.stringify(before) === JSON.stringify(after)) return false;
  writeAllowlistEntries(file, after);
  return true;
}
