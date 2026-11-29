/**
 * A reader and editor for the three `pnpm-workspace.yaml` sections doctor and sync care about
 * (`catalog`, `catalogs`, `overrides`), without a YAML dependency. It understands the shape pnpm
 * writes (two-space indentation, `key: value`, quoted keys) and leaves every other line untouched.
 */

export interface WorkspaceYaml {
  readonly text: string;
  /**
  Entries of the default `catalog:` section.
  */
  readonly catalog: ReadonlyMap<string, string>;
  /**
  Entries of every named catalog under `catalogs:`.
  */
  readonly namedCatalogs: ReadonlyMap<string, ReadonlyMap<string, string>>;
  readonly overrides: ReadonlyMap<string, string>;
}

function unquote(raw: string): string {
  const comment = raw.indexOf(' #');
  const trimmed = (comment === -1 ? raw : raw.slice(0, comment)).trim();
  const quote = trimmed[0];
  return (quote === "'" || quote === '"') && trimmed.endsWith(quote) && trimmed.length >= 2 ? trimmed.slice(1, -1) : trimmed;
}

function splitEntry(line: string): [string, string] | null {
  const body = line.trim();
  if (body === '' || body.startsWith('#')) return null;
  const quote = body[0];
  let keyEnd: number;
  if (quote === "'" || quote === '"') {
    keyEnd = body.indexOf(quote, 1);
    if (keyEnd < 0) return null;
    keyEnd += 1;
  } else {
    keyEnd = body.indexOf(':');
    if (keyEnd < 0) return null;
  }
  const colon = body.indexOf(':', keyEnd);
  if (colon === -1) return null;
  return [unquote(body.slice(0, keyEnd)), unquote(body.slice(colon + 1))];
}

/**
 * The line range `[start, end)` of a top-level section's body (the lines under `name:`), or null.
 */
function sectionRange(lines: readonly string[], name: string): { header: number; start: number; end: number } | null {
  const header = lines.findIndex((line) => line.trimEnd() === `${name}:`);
  if (header === -1) return null;
  let end = header + 1;
  while (end < lines.length && (lines[end] === '' || /^\s/.test(lines[end] ?? ''))) end += 1;
  // Trailing blank lines belong to the gap between sections, not to the body.
  while (end > header + 1 && lines[end - 1] === '') end -= 1;
  return { header, start: header + 1, end };
}

function entriesOf(lines: readonly string[], name: string): Map<string, string> {
  const range = sectionRange(lines, name);
  const out = new Map<string, string>();
  if (range === null) return out;
  for (const line of lines.slice(range.start, range.end)) {
    const entry = splitEntry(line);
    if (entry !== null) out.set(entry[0], entry[1]);
  }
  return out;
}

export function parseWorkspaceYaml(text: string): WorkspaceYaml {
  const lines = text.split('\n');
  const named = new Map<string, Map<string, string>>();
  const catalogs = sectionRange(lines, 'catalogs');
  if (catalogs !== null) {
    let current: Map<string, string> | null = null;
    for (const line of lines.slice(catalogs.start, catalogs.end)) {
      const indent = /^ */.exec(line)?.[0].length ?? 0;
      const entry = splitEntry(line);
      if (entry === null) continue;
      if (indent <= 2 && entry[1] === '') {
        current = new Map();
        named.set(entry[0], current);
      } else if (current !== null) {
        current.set(entry[0], entry[1]);
      }
    }
  }
  return { text, catalog: entriesOf(lines, 'catalog'), namedCatalogs: named, overrides: entriesOf(lines, 'overrides') };
}

const quoteKey = (key: string): string => `'${key}'`;

/**
 * Set entries in the default `catalog:` section: existing keys are rewritten in place, new ones appended,
 * and the section is created at the end of the file when absent.
 */
export function setCatalogEntries(text: string, entries: ReadonlyMap<string, string>): string {
  const lines = text.split('\n');
  const range = sectionRange(lines, 'catalog');
  if (range === null) {
    const body = [...entries].map(([key, version]) => `  ${quoteKey(key)}: ${version}`);
    const base = text.endsWith('\n') || text === '' ? text : `${text}\n`;
    return `${base}${base === '' ? '' : '\n'}catalog:\n${body.join('\n')}\n`;
  }
  const pending = new Map(entries);
  for (let index = range.start; index < range.end; index += 1) {
    const entry = splitEntry(lines[index] ?? '');
    const next = entry === null ? undefined : pending.get(entry[0]);
    if (entry === null || next === undefined) {
      continue;
    }

    lines[index] = `  ${quoteKey(entry[0])}: ${next}`;
    pending.delete(entry[0]);
  }
  const added = [...pending].map(([key, version]) => `  ${quoteKey(key)}: ${version}`);
  lines.splice(range.end, 0, ...added);
  return lines.join('\n');
}

/**
 * Remove `overrides:` entries whose key matches, dropping the section header when it empties.
 */
export function removeOverrides(text: string, matches: (key: string) => boolean): string {
  const lines = text.split('\n');
  const range = sectionRange(lines, 'overrides');
  if (range === null) return text;
  const kept = lines.filter((line, index) => {
    if (index < range.start || index >= range.end) return true;
    const entry = splitEntry(line);
    return entry === null || !matches(entry[0]);
  });
  const after = sectionRange(kept, 'overrides');
  if (after !== null && kept.slice(after.start, after.end).every((line) => splitEntry(line) === null)) {
    kept.splice(after.header, after.end - after.header);
  }
  return kept.join('\n');
}
