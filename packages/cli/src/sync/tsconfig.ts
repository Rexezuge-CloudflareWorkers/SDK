import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { applyEdits, findNodeAtLocation, modify, parse, parseTree } from 'jsonc-parser';

const FORMAT = { insertSpaces: true, tabSize: 2, eol: '\n' } as const;
const require = createRequire(import.meta.url);

type Options = Record<string, unknown>;

/**
 * The `compilerOptions` a tooling preset sets, with its `extends` chain applied (`web` over `base`).
 */
export function presetCompilerOptions(preset: string): Options {
  const read = (file: string): Options => {
    const json = parse(readFileSync(file, 'utf8')) as { extends?: string; compilerOptions?: Options };
    const parent = typeof json.extends === 'string' ? read(path.resolve(path.dirname(file), json.extends)) : {};
    return { ...parent, ...json.compilerOptions };
  };
  return read(require.resolve(`@rexezuge/tooling/tsconfig/${preset}.json`));
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/**
 * Delete one property of an object by text edit, taking the comma that separated it and nothing else, so the
 * rest of the file keeps its formatting (`modify` would re-indent the whole enclosing object).
 */
function removeProperty(text: string, jsonPath: string[]): string {
  const root = parseTree(text);
  const key = jsonPath.at(-1);
  const object = jsonPath.length === 1 ? root : root && findNodeAtLocation(root, jsonPath.slice(0, -1));
  const props = object?.type === 'object' ? (object.children ?? []) : [];
  const index = props.findIndex((prop) => prop.children?.[0]?.value === key);
  const prop = props[index];
  if (object === undefined || prop === undefined) return text;
  const next = props[index + 1];
  if (next !== undefined) return text.slice(0, prop.offset) + text.slice(next.offset);
  const previous = props[index - 1];
  if (previous !== undefined) return text.slice(0, previous.offset + previous.length) + text.slice(prop.offset + prop.length);
  return text.slice(0, object.offset + 1) + text.slice(object.offset + object.length - 1);
}

/**
 * Insert `"extends"` as the first key, indented like the file's own first property.
 */
function insertExtendsFirst(text: string, value: string): string {
  const root = parseTree(text);
  const first = root?.type === 'object' ? root.children?.[0] : undefined;
  if (root === undefined || first === undefined) {
    return applyEdits(text, modify(text, ['extends'], value, { formattingOptions: FORMAT }));
  }
  const open = root.offset + 1;
  const gap = text.slice(open, first.offset);
  const lastLine = gap.slice(gap.lastIndexOf('\n') + 1);
  const indent = gap.includes('\n') ? lastLine.slice(0, lastLine.length - lastLine.trimStart().length) : null;
  const entry = `"extends": ${JSON.stringify(value)},`;
  return text.slice(0, open) + (indent === null ? ` ${entry}` : `\n${indent}${entry}`) + text.slice(open);
}

/**
 * Point a tsconfig at a preset: `extends` becomes the first key, every other key keeps its formatting (text edits, not
 * a re-serialisation), and a `compilerOptions` entry exactly equal to what the preset already sets is dropped.
 * A differing value is never touched.
 */
export function applyPreset(text: string, preset: string): string {
  let next = removeProperty(text, ['extends']);
  next = insertExtendsFirst(next, `@rexezuge/tooling/tsconfig/${preset}.json`);
  const own = (parse(next) as { compilerOptions?: unknown } | undefined)?.compilerOptions;
  if (typeof own !== 'object' || own === null || Array.isArray(own)) return next;
  const options = own as Options;
  const inherited = presetCompilerOptions(preset);
  const redundant = Object.keys(options).filter((key) => key in inherited && same(options[key], inherited[key]));
  for (const key of redundant) next = removeProperty(next, ['compilerOptions', key]);
  if (redundant.length > 0 && redundant.length === Object.keys(options).length) next = removeProperty(next, ['compilerOptions']);
  return next;
}
