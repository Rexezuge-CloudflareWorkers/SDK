/**
 * Apply the 2.0 moves: a symbol that now lives at another subpath of the same kit package, and a kit specifier that no
 * longer exists.
 *
 * `rename-symbols.ts` changes a name; this changes where a name is imported from, so a clause such as
 * `import { rateLimit, resetRateLimitForTests } from '@rexezuge/http'` is split in two. Only `import` and `export ... from`
 * clauses naming the exact source specifier are touched, and only the moved names leave the original clause, so a clause that
 * carries other names keeps them where they were.
 */
import { PACKAGE_SYMBOL_MOVES, SPECIFIER_MOVES } from './mapping';

export interface MoveResult {
  output: string;
  changes: number;
}

function escapeRegExp(value: string): string {
  return value.replaceAll(/[$()*+.?[\\\]^{|}]/g, String.raw`\$&`);
}

/**
 * The name an entry exports, without its alias: `a as b` is `a`.
 */
function importedName(entry: string): string {
  return entry.split(' as ', 1)[0]?.trim() ?? entry;
}

function splitClauses(source: string, specifier: string, moves: Readonly<Record<string, string>>): { output: string; changes: number } {
  const clause = new RegExp(
    String.raw`(?<keyword>import|export)(?<type> type)?\s?\{(?<names>[^}]*)\}\s?from\s?(?<quote>['"])${escapeRegExp(specifier)}\k<quote>(?<semi>;?)`,
    'g',
  );
  let changes = 0;
  const output = source.replaceAll(clause, (...args: unknown[]) => {
    const groups = args.at(-1) as { keyword: string; type?: string; names: string; quote: string; semi: string };
    const entries = groups.names
      .split(',')
      .map((entry) => entry.trim())
      .filter(Boolean);
    const kept: string[] = [];
    const moved = new Map<string, string[]>();
    for (const entry of entries) {
      const target = Object.hasOwn(moves, importedName(entry)) ? moves[importedName(entry)] : undefined;
      if (target === undefined) {
        kept.push(entry);
        continue;
      }
      changes += 1;
      moved.set(target, [...(moved.get(target) ?? []), entry]);
    }
    if (moved.size === 0) return args[0] as string;
    const head = `${groups.keyword}${groups.type ?? ''}`;
    const statement = (names: readonly string[], from: string): string =>
      `${head} { ${names.join(', ')} } from ${groups.quote}${from}${groups.quote}${groups.semi}`;
    return [
      ...(kept.length > 0 ? [statement(kept, specifier)] : []),
      ...[...moved].map(([target, names]) => statement(names, target)),
    ].join('\n');
  });
  return { output, changes };
}

export function moveSymbols(
  source: string,
  moves: Readonly<Record<string, Readonly<Record<string, string>>>> = PACKAGE_SYMBOL_MOVES,
  specifierMoves: Readonly<Record<string, string>> = SPECIFIER_MOVES,
): MoveResult {
  let output = source;
  let changes = 0;
  for (const [specifier, table] of Object.entries(moves)) {
    const result = splitClauses(output, specifier, table);
    output = result.output;
    changes += result.changes;
  }
  for (const [from, to] of Object.entries(specifierMoves)) {
    const quoted = new RegExp(String.raw`(?<quote>['"])${escapeRegExp(from)}\k<quote>`, 'g');
    output = output.replaceAll(quoted, (_match, quote: string) => {
      changes += 1;
      return `${quote}${to}${quote}`;
    });
  }
  return { output, changes };
}
