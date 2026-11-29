import { lstatSync, mkdirSync, readdirSync, readlinkSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Repo } from '../repo.ts';

export type Change =
  | { readonly op: 'write'; readonly path: string; readonly content: string; readonly note: string }
  | { readonly op: 'symlink'; readonly path: string; readonly target: string; readonly note: string }
  | { readonly op: 'delete'; readonly path: string; readonly note: string };

/**
 * The edits a sync would make, applied on top of the repo in memory so two fixes touching one file
 * (the catalog and the overrides both live in pnpm-workspace.yaml) compose instead of overwriting each other.
 */
export class Plan {
  private readonly changes = new Map<string, Change>();

  private readonly notes = new Set<string>();

  constructor(private readonly repo: Repo) {}

  /**
  Something a fix left alone on purpose and the report should say.
  */
  note(message: string): void {
    this.notes.add(message);
  }

  get reported(): readonly string[] {
    return [...this.notes];
  }

  /**
  The file as it will be after the plan, or null.
  */
  read(rel: string): string | null {
    const change = this.changes.get(rel);
    if (change === undefined) return this.repo.read(rel);
    return change.op === 'write' ? change.content : null;
  }

  write(rel: string, content: string, note: string): void {
    // Every file sync writes ends with exactly one newline (an empty file stays empty).
    let end = content.length;
    while (end > 0 && content[end - 1] === '\n') end -= 1;
    this.changes.set(rel, { op: 'write', path: rel, content: end === 0 ? '' : `${content.slice(0, end)}\n`, note });
  }

  symlink(rel: string, target: string, note: string): void {
    this.changes.set(rel, { op: 'symlink', path: rel, target, note });
  }

  delete(rel: string, note: string): void {
    this.changes.set(rel, { op: 'delete', path: rel, note });
  }

  get list(): readonly Change[] {
    return [...this.changes.values()].sort((a, b) => a.path.localeCompare(b.path));
  }

  /**
  Write the plan to disk. Idempotent: a file already holding the planned content is rewritten with it.
  */
  apply(): void {
    for (const change of this.list) {
      const full = path.join(this.repo.root, change.path);
      if (change.op === 'delete') {
        rmSync(full, { force: true });
        pruneEmptyDirs(path.dirname(full), this.repo.root);
        continue;
      }
      mkdirSync(path.dirname(full), { recursive: true });
      if (change.op === 'write') {
        writeFileSync(full, change.content);
        continue;
      }
      if (lstatSync(full, { throwIfNoEntry: false }) !== undefined && readlinkSyncSafe(full) !== change.target)
        rmSync(full, { force: true });
      if (readlinkSyncSafe(full) !== change.target) symlinkSync(change.target, full);
    }
  }
}

/**
Remove `dir` and its parents while they are empty, never `root` itself.
*/
function pruneEmptyDirs(dir: string, root: string): void {
  let current = dir;
  try {
    while (current !== root && current.startsWith(root) && readdirSync(current).length === 0) {
      rmdirSync(current);
      current = path.dirname(current);
    }
  } catch {
    // The directory is already gone or not ours to remove: nothing to prune.
  }
}

function readlinkSyncSafe(file: string): string | null {
  try {
    return readlinkSync(file);
  } catch {
    return null;
  }
}

/**
 * `+added -removed` line counts between two texts: a multiset comparison of lines, which is exact for
 * pure additions and removals and an approximation for reorderings. A summary, not a patch.
 */
export function lineDelta(before: string | null, after: string): { added: number; removed: number } {
  const counts = new Map<string, number>();
  for (const line of (before ?? '').split('\n')) counts.set(line, (counts.get(line) ?? 0) + 1);
  let added = 0;
  for (const line of after.split('\n')) {
    const have = counts.get(line) ?? 0;
    if (have > 0) counts.set(line, have - 1);
    else added += 1;
  }
  let removed = 0;
  for (const count of counts.values()) removed += count;
  return { added, removed: before === null ? 0 : removed };
}
