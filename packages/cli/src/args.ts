import path from 'node:path';
import { parseArgs } from 'node:util';
import { UsageError } from './io.ts';

type OptionSpec = Readonly<Record<string, { readonly type: 'string' | 'boolean'; readonly short?: string }>>;

/**
 * Parsed arguments for one command: `--cwd` (resolved to an absolute path) and `--json` are common to all.
 */
export interface Parsed<S extends OptionSpec> {
  readonly cwd: string;
  readonly json: boolean;
  readonly positionals: readonly string[];
  readonly values: { readonly [K in keyof S]?: S[K]['type'] extends 'boolean' ? boolean : string };
}

/**
 * `node:util` `parseArgs`, strict, with the options every command shares. Unknown flags are a `UsageError`
 * naming the flag: a mistyped `--write` must not degrade into a read-only run that reports success.
 */
export function parseCommand<S extends OptionSpec>(args: readonly string[], spec: S): Parsed<S> {
  try {
    const { values, positionals } = parseArgs({
      args: [...args],
      allowPositionals: true,
      strict: true,
      options: { cwd: { type: 'string' }, json: { type: 'boolean' }, ...spec },
    });
    const { cwd, json, ...rest } = values as Record<string, string | boolean | undefined>;
    return {
      cwd: path.resolve(typeof cwd === 'string' ? cwd : process.cwd()),
      json: json === true,
      positionals,
      values: rest as Parsed<S>['values'],
    };
  } catch (error: unknown) {
    throw new UsageError(error instanceof Error ? error.message : String(error));
  }
}
