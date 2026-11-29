import type { D1Result } from './D1Types.ts';

/**
 * Allow-list one SQL identifier segment. Values never go through this — they
 * are always bound; this exists purely for the table/column names that
 * parameter binding cannot express.
 */
function assertSqlIdentifier(value: string, label: string): void {
  if (!/^[A-Z_]\w*$/i.test(value)) {
    throw new Error(`Unsafe SQL identifier for ${label}: ${JSON.stringify(value)}`);
  }
}

function changesOf(result: D1Result): number {
  return (result.meta as { changes?: number })?.changes ?? 0;
}

/**
 * The write verb's table name, or `null` when the SQL does not name one.
 *
 * The verb is anchored at the **start** of the statement, after leading
 * whitespace and comments — a bare `/\bINSERT\s+INTO\s+(\w+)/` also matches a
 * verb quoted inside a string literal, and a table read out of a `SELECT`'s
 * projection is worse than no answer at all. An unreadable statement returns
 * `null` for the caller to charge the worst case against, rather than throwing:
 * accounting must not be the thing that turns a failed write into a crashed
 * request.
 */
function statementTable(sql: string): string | null {
  if (typeof sql !== 'string') return null;
  let rest = sql.replace(/^\s+/, '');
  // A `while` rather than a repeated strip: comments are the only noise, and a
  // bounded loop cannot be made quadratic by a statement full of them.
  while (rest.startsWith('--')) {
    const newline = rest.indexOf('\n');
    if (newline === -1) return null;
    rest = rest.slice(newline + 1).replace(/^\s+/, '');
  }
  const verb = /^(?:INSERT|REPLACE|UPDATE|DELETE)\b/i.exec(rest);
  if (!verb) return null;
  rest = consume(rest.slice(verb[0].length));

  // `INSERT OR REPLACE`, `UPDATE OR IGNORE` — a conflict clause between the verb and
  // the table. This is why the parse is stepwise rather than one anchored pattern:
  // a single pattern either grows a nested quantifier the complexity gate rejects,
  // or drops the clause and reads `REPLACE` as a table name.
  rest = consume(rest, /^(?:OR\s+[A-Z_]+\s+)?/i);
  rest = consume(rest, /^(?:INTO\s+|FROM\s+)?/i);
  return /^["`[]?([A-Z_]\w*)/i.exec(rest)?.[1] ?? null;
}

/**
 * Drop a leading match and the whitespace after it.
 */
function consume(sql: string, pattern?: RegExp): string {
  const matched = pattern?.exec(sql)?.[0] ?? '';
  return sql.slice(matched.length).replace(/^\s+/, '');
}

export { assertSqlIdentifier, changesOf, statementTable };
