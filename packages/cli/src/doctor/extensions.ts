import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Repo } from '../repo.ts';
import type { Check } from './types.ts';

/**
 * A WARN check a repo switches off, with the reason that will appear in every report.
 */
export interface Disabled {
  readonly id: string;
  readonly reason: string;
}

/**
 * The open side of doctor, from `extensions.doctor` in `.rexezuge.jsonc`:
 *
 * ```jsonc
 * "extensions": { "doctor": { "checks": "./scripts/doctor-checks.mjs", "disable": [{ "id": "files.editorconfig", "reason": "..." }] } }
 * ```
 *
 * `problems` are configuration mistakes; they are reported as the failing `doctor.config` check, so a
 * bad extension block cannot quietly weaken the gate.
 */
export interface DoctorExtensions {
  readonly checks: readonly Check[];
  readonly disabled: readonly Disabled[];
  readonly problems: readonly string[];
}

const ID = /^[a-z][a-z0-9-]*(?:\.[a-z0-9-]+)+$/;

function validCheck(value: unknown): value is Check {
  const check = value as Partial<Check> | null;
  return (
    typeof check === 'object' &&
    check !== null &&
    typeof check.id === 'string' &&
    ID.test(check.id) &&
    (check.severity === 'error' || check.severity === 'warn') &&
    typeof check.title === 'string' &&
    typeof check.message === 'string' &&
    typeof check.fix === 'string' &&
    typeof check.run === 'function'
  );
}

async function loadChecks(repo: Repo, file: string, builtin: ReadonlySet<string>, problems: string[]): Promise<Check[]> {
  let loaded: unknown;
  try {
    loaded = await import(pathToFileURL(path.resolve(repo.root, file)).href);
  } catch (error: unknown) {
    problems.push(`extensions.doctor.checks ${file} could not be loaded: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
  const exported = (loaded as { default?: unknown; checks?: unknown }).default ?? (loaded as { checks?: unknown }).checks;
  const list: unknown = typeof exported === 'function' ? (exported as (repo: Repo) => unknown)(repo) : exported;
  if (!Array.isArray(list)) {
    problems.push(`extensions.doctor.checks ${file} must export an array of checks (or a function returning one)`);
    return [];
  }
  const accepted: Check[] = [];
  for (const entry of list as unknown[]) {
    if (!validCheck(entry)) {
      problems.push(`${file}: an entry is not a valid check (id, severity, title, message, fix, run)`);
    } else if (builtin.has(entry.id)) {
      problems.push(`${file}: check id ${entry.id} collides with a built-in check`);
    } else {
      accepted.push({ ...entry, autoFixable: false });
    }
  }
  return accepted;
}

export async function loadExtensions(repo: Repo, builtin: readonly Check[]): Promise<DoctorExtensions> {
  const block = repo.manifest?.extensions?.['doctor'] as { checks?: unknown; disable?: unknown } | undefined;
  const problems: string[] = [];
  if (block === undefined) return { checks: [], disabled: [], problems };

  const known = new Map(builtin.map((check) => [check.id, check]));
  const disabled: Disabled[] = [];
  if (block.disable !== undefined && !Array.isArray(block.disable)) problems.push('extensions.doctor.disable must be an array');
  for (const entry of Array.isArray(block.disable) ? (block.disable as unknown[]) : []) {
    const { id, reason } = (entry ?? {}) as { id?: unknown; reason?: unknown };
    const target = typeof id === 'string' ? known.get(id) : undefined;
    if (typeof id !== 'string' || target === undefined) {
      problems.push(`extensions.doctor.disable: unknown check ${String(id)}`);
    } else if (typeof reason !== 'string' || reason.trim() === '') {
      problems.push(`extensions.doctor.disable: ${id} needs a non-empty reason`);
    } else if (target.severity === 'error') {
      problems.push(`extensions.doctor.disable: ${id} is an ERROR check and cannot be disabled`);
    } else {
      disabled.push({ id, reason: reason.trim() });
    }
  }

  const checks = typeof block.checks === 'string' ? await loadChecks(repo, block.checks, new Set(known.keys()), problems) : [];
  if (block.checks !== undefined && typeof block.checks !== 'string') problems.push('extensions.doctor.checks must be a module path');
  return { checks, disabled, problems };
}
