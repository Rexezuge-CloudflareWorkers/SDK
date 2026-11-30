/**
 * Definition-time checks for the multipart body declarations. Every problem is reported through `fail`, which throws,
 * so a bad contract fails every test that imports it.
 */
import { isFilePattern, patternPrefix } from './multipart.ts';
import type { JsonOrMultipartBody, MultipartBody, MultipartFileSpec } from './multipart.ts';

const PART_NAME = /^\w[\w.-]{0,63}$/;
const MEDIA_TYPE = /^[a-z\d][a-z\d!#$&^_.+-]{0,126}\/[a-z\d][a-z\d!#$&^_.+-]{0,126}$/;
const PATTERN = /^\w[\w.-]{0,62}\[n\]$/;

/**
The wildcard families a `mediaTypes` entry may name (`image/*`). Nothing else, and never a bare any-type wildcard.
*/
const WILDCARD_FAMILIES: readonly string[] = ['image', 'video', 'audio', 'text'];

/*
 * The most parts a pattern may admit.
 */
const MAX_PATTERN_COUNT = 100;

type Fail = (problem: string) => never;

function checkMediaTypes(name: string, spec: MultipartFileSpec, fail: Fail): void {
  if (!Array.isArray(spec.mediaTypes) || spec.mediaTypes.length === 0) fail(`multipart file "${name}" needs mediaTypes`);
  for (const type of spec.mediaTypes) {
    if (typeof type === 'string' && type.endsWith('/*')) {
      if (type === '*/*') fail(`multipart file "${name}" mediaType must not be a bare any-type wildcard`);
      if (!WILDCARD_FAMILIES.includes(type.slice(0, -2))) {
        fail(`multipart file "${name}" mediaType ${type} is not a wildcard family (${WILDCARD_FAMILIES.map((f) => `${f}/*`).join(', ')})`);
      }
    } else if (typeof type !== 'string' || !MEDIA_TYPE.test(type)) {
      fail(`multipart file "${name}" mediaType must be an exact lower-case type/subtype or a family such as image/*, not ${String(type)}`);
    }
  }
}

function checkFilePattern(name: string, spec: MultipartFileSpec & { pattern: string }, fail: Fail): void {
  if (!PATTERN.test(spec.pattern)) fail(`multipart file "${name}" pattern must be a part name followed by [n], like files[n]`);
  const { maxCount, maxBytes, maxTotalBytes } = spec as { maxCount: unknown; maxBytes: number; maxTotalBytes?: unknown };
  if (!Number.isSafeInteger(maxCount) || (maxCount as number) < 1 || (maxCount as number) > MAX_PATTERN_COUNT) {
    fail(`multipart file "${name}" needs a maxCount from 1 to ${MAX_PATTERN_COUNT}`);
  }
  if (maxTotalBytes === undefined) return;
  if (!Number.isSafeInteger(maxTotalBytes) || (maxTotalBytes as number) <= 0)
    fail(`multipart file "${name}" needs a positive maxTotalBytes`);
  if ((maxTotalBytes as number) > maxBytes * (maxCount as number))
    fail(`multipart file "${name}" maxTotalBytes exceeds maxBytes * maxCount`);
}

/**
 * The shared check of a `files` map; returns the part names it claims (a fixed file's name, a pattern's prefix) so the
 * caller can reject a clash with a text field.
 */
function checkFiles(files: unknown, fail: Fail): string[] {
  if (typeof files !== 'object' || files === null) fail('multipart body needs a files map');
  const specs = files as Readonly<Record<string, MultipartFileSpec>>;
  const keys = Object.keys(specs);
  if (keys.length === 0) fail('multipart body must declare at least one file');
  const claimed: string[] = [];
  for (const key of keys) {
    const spec = specs[key];
    if (!PART_NAME.test(key) || key === '__proto__') fail(`multipart part name "${key}" must match ${String(PART_NAME)}`);
    if (!Number.isSafeInteger(spec.maxBytes) || spec.maxBytes <= 0) fail(`multipart file "${key}" needs a positive maxBytes`);
    checkMediaTypes(key, spec, fail);
    let part = key;
    if (isFilePattern(spec)) {
      checkFilePattern(key, spec, fail);
      part = patternPrefix(spec.pattern);
    }
    if (claimed.includes(part)) fail(`multipart part "${part}" is declared twice`);
    claimed.push(part);
  }
  return claimed;
}

function checkMultipart(body: MultipartBody, fail: Fail): void {
  const claimed = checkFiles(body.files, fail);
  const fieldShape = body.fields === undefined ? undefined : (body.fields as { shape?: unknown }).shape;
  if (body.fields !== undefined && (typeof fieldShape !== 'object' || fieldShape === null)) {
    fail('multipart fields must be a zod object schema');
  }
  const fieldNames = typeof fieldShape === 'object' && fieldShape !== null ? Object.keys(fieldShape) : [];
  for (const name of fieldNames) {
    if (!PART_NAME.test(name) || name === '__proto__') fail(`multipart part name "${name}" must match ${String(PART_NAME)}`);
    if (claimed.includes(name)) fail(`multipart part "${name}" is both a field and a file`);
  }
}

function checkJsonOrMultipart(body: JsonOrMultipartBody, fail: Fail): void {
  if (typeof (body.json as { safeParse?: unknown } | undefined)?.safeParse !== 'function')
    fail('json-or-multipart body needs a json zod schema');
  const multipart = body.multipart as JsonOrMultipartBody['multipart'] | undefined;
  if (typeof multipart !== 'object' || multipart === null) fail('json-or-multipart body needs a multipart declaration');
  const { jsonField } = multipart;
  if (typeof jsonField !== 'string' || !PART_NAME.test(jsonField) || jsonField === '__proto__') {
    fail(`json-or-multipart jsonField must match ${String(PART_NAME)}`);
  }
  const claimed = checkFiles(multipart.files, fail);
  if (claimed.includes(jsonField)) fail(`multipart part "${jsonField}" is both the jsonField and a file`);
  for (const [name, spec] of Object.entries(multipart.files)) {
    if (spec.optional !== true) fail(`json-or-multipart file "${name}" must be optional: the JSON form carries no files`);
  }
}

export { checkJsonOrMultipart, checkMultipart, MAX_PATTERN_COUNT, WILDCARD_FAMILIES };
