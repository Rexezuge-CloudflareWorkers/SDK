/**
 * The file half of the multipart server: media-type matching (exact or a wildcard family), magic-byte sniffing, and the
 * resolution of a body's file declarations (fixed names and indexed patterns) against the parts a request carried.
 * Every message is static: no part name or value is echoed.
 */
import { BadRequestError, PayloadTooLargeError, UnsupportedMediaTypeError } from '@rexezuge/errors';
import { isActiveContentType, isFilePattern, looksLikeActiveContent, patternPrefix } from '@rexezuge/contracts';
import type { MultipartFilePattern, MultipartFileSpec } from '@rexezuge/contracts';

type FileSpecs = Readonly<Record<string, MultipartFileSpec>>;

/**
Leading-byte signatures of the formats a client most often mislabels. Anything not listed is declaration-only.
*/
const SIGNATURES: Readonly<Record<string, (head: Uint8Array) => boolean>> = {
  'image/png': (head) => startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  'image/jpeg': (head) => startsWith(head, [0xff, 0xd8, 0xff]),
  'image/gif': (head) => startsWith(head, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || startsWith(head, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61]),
  'image/webp': (head) => startsWith(head, [0x52, 0x49, 0x46, 0x46]) && startsWith(head.subarray(8), [0x57, 0x45, 0x42, 0x50]),
  'image/avif': (head) =>
    startsWith(head.subarray(4), [0x66, 0x74, 0x79, 0x70]) &&
    (startsWith(head.subarray(8), [0x61, 0x76, 0x69, 0x66]) || startsWith(head.subarray(8), [0x61, 0x76, 0x69, 0x73])),
  'application/pdf': (head) => startsWith(head, [0x25, 0x50, 0x44, 0x46, 0x2d]),
};

function startsWith(bytes: Uint8Array, prefix: readonly number[]): boolean {
  return bytes.length >= prefix.length && prefix.every((byte, index) => bytes[index] === byte);
}

/**
 * Whether `head` (the first bytes of a file) matches the signature of `mediaType`. `null` when the kit has no
 * signature for that type (the caller then trusts the declaration alone).
 */
function matchesSignature(mediaType: string, head: Uint8Array): boolean | null {
  const check = Object.hasOwn(SIGNATURES, mediaType) ? SIGNATURES[mediaType] : undefined;
  return check === undefined ? null : check(head);
}

function baseType(value: string): string {
  return (value.split(';', 1)[0] ?? '').trim().toLowerCase();
}

/**
A well-formed concrete `type/subtype`: what a declared part type must look like to fall in a wildcard family.
*/
const CONCRETE_TYPE = /^[a-z\d][a-z\d!#$&^_.+-]{0,126}\/[a-z\d][a-z\d!#$&^_.+-]{0,126}$/;

/**
 * How `declared` (a part's lower-cased type, parameters stripped) is allowed by `mediaTypes`: `'exact'` when listed,
 * `'family'` when only inside a listed `family/*`, `null` when not. A wildcard never admits an empty or malformed type,
 * the literal `image/*`, or active content (`ACTIVE_CONTENT_MEDIA_TYPES`, any `+xml`): those only match exactly.
 */
function mediaTypeMatch(declared: string, mediaTypes: readonly string[]): 'exact' | 'family' | null {
  if (!CONCRETE_TYPE.test(declared)) return null;
  if (mediaTypes.includes(declared)) return 'exact';
  if (isActiveContentType(declared)) return null;
  return mediaTypes.includes(`${declared.slice(0, declared.indexOf('/'))}/*`) ? 'family' : null;
}

function mediaTypeAllowed(declared: string, mediaTypes: readonly string[]): boolean {
  return mediaTypeMatch(declared, mediaTypes) !== null;
}

async function checkFile(file: File, spec: MultipartFileSpec): Promise<void> {
  if (file.size > spec.maxBytes) throw new PayloadTooLargeError('A file in the request is larger than this endpoint allows.');
  const declared = baseType(file.type);
  const match = mediaTypeMatch(declared, spec.mediaTypes);
  if (match === null) {
    throw new UnsupportedMediaTypeError('A file in the request has a media type this endpoint does not accept.');
  }
  // Exact or under a wildcard: a type the kit can sniff must match its bytes.
  const head = new Uint8Array(await file.slice(0, 512).arrayBuffer());
  if (matchesSignature(declared, head.subarray(0, 16)) === false) {
    throw new UnsupportedMediaTypeError('A file in the request does not match its declared media type.');
  }
  // Admitted only by a family: bytes that read as SVG, HTML or XML are refused whatever the part declares.
  if (match === 'family' && looksLikeActiveContent(head)) {
    throw new UnsupportedMediaTypeError('A file in the request does not match its declared media type.');
  }
}

/**
The parts of a form that are files, sorted into fixed names and pattern indexes.
*/
interface FileParts {
  singles: Map<string, File>;
  /**
  Pattern key to index to file.
  */
  indexed: Map<string, Map<number, File>>;
}

const INDEX = /^(?:0|[1-9]\d{0,2})$/;

/**
 * Where a part name belongs among the declared files: `{ key }` for a fixed file, `{ key, index }` for a pattern slot,
 * `null` for anything else. An index is decimal, without a leading zero, and below the pattern's `maxCount`.
 */
function locateFile(name: string, specs: FileSpecs): { key: string; index: number | null } | null {
  if (Object.hasOwn(specs, name) && !isFilePattern(specs[name])) return { key: name, index: null };
  for (const [key, spec] of Object.entries(specs)) {
    if (!isFilePattern(spec)) continue;
    const prefix = `${patternPrefix(spec.pattern)}[`;
    if (!name.startsWith(prefix) || !name.endsWith(']')) continue;
    const digits = name.slice(prefix.length, -1);
    if (!INDEX.test(digits) || Number(digits) >= spec.maxCount) return null;
    return { key, index: Number(digits) };
  }
  return null;
}

function newFileParts(): FileParts {
  return { singles: new Map(), indexed: new Map() };
}

function addFile(parts: FileParts, at: { key: string; index: number | null }, file: File): void {
  if (at.index === null) {
    parts.singles.set(at.key, file);
    return;
  }
  const slots = parts.indexed.get(at.key) ?? new Map<number, File>();
  slots.set(at.index, file);
  parts.indexed.set(at.key, slots);
}

async function resolvePattern(spec: MultipartFilePattern, slots: Map<number, File> | undefined): Promise<File[]> {
  const files = [...(slots ?? [])].sort((left, right) => left[0] - right[0]).map(([, file]) => file);
  if (files.length === 0) {
    if (spec.optional !== true) throw new BadRequestError('A required file is missing from the request.');
    return [];
  }
  let total = 0;
  for (const file of files) {
    if (file.size > spec.maxBytes) throw new PayloadTooLargeError('A file in the request is larger than this endpoint allows.');
    total += file.size;
  }
  if (total > (spec.maxTotalBytes ?? spec.maxBytes * spec.maxCount)) {
    throw new PayloadTooLargeError('The files in the request are together larger than this endpoint allows.');
  }
  for (const file of files) await checkFile(file, spec);
  return files;
}

/**
 * Check every declared file against what the request carried: a missing required file is `400`, a size over its limit
 * `413`, a media type outside the list or contradicted by the bytes `415`. A pattern resolves to an array in index
 * order, a fixed file to the file or `undefined` (optional and absent).
 */
async function resolveFiles(specs: FileSpecs, parts: FileParts): Promise<Record<string, File | File[] | undefined>> {
  const out: Record<string, File | File[] | undefined> = {};
  for (const [key, spec] of Object.entries(specs)) {
    if (isFilePattern(spec)) {
      out[key] = await resolvePattern(spec, parts.indexed.get(key));
      continue;
    }
    const file = parts.singles.get(key);
    if (file === undefined) {
      if (spec.optional !== true) throw new BadRequestError('A required file is missing from the request.');
      out[key] = undefined;
      continue;
    }
    await checkFile(file, spec);
    out[key] = file;
  }
  return out;
}

/**
What a handler gets for a JSON-form request: no files (`[]` for a pattern, `undefined` for a fixed file).
*/
function noFiles(specs: FileSpecs): Record<string, File | File[] | undefined> {
  return Object.fromEntries(Object.entries(specs).map(([key, spec]) => [key, isFilePattern(spec) ? [] : undefined]));
}

export { addFile, baseType, locateFile, matchesSignature, mediaTypeAllowed, newFileParts, noFiles, resolveFiles };
export type { FileParts, FileSpecs };
