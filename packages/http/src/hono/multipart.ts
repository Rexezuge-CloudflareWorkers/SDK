/**
 * The server half of a contract's `multipart/form-data` body.
 *
 * ## Closed
 *
 * - Only declared parts are accepted. An unknown part, a repeated part, a file where a text field was declared (or the
 *   reverse), and a body that is not parseable `multipart/form-data` are `400`; a declared file that is missing is
 *   `400` unless it is `optional`.
 * - Each file's `maxBytes` is enforced after the app's body cap (`413`); its declared media type must be in its
 *   allow-list (`415`), and for the common image formats and PDF the leading bytes must match the declared type's
 *   signature (`415`): a script uploaded as `image/png` is refused. A type without a known signature is checked by
 *   its declaration only, which the client controls.
 * - A multipart endpoint registered through `registerContract` is admitted by the content-type guard for **its own
 *   method and path only**, and for it the guard accepts `multipart/form-data` and nothing else. Every other route
 *   keeps the app's allow-list. The origin guard is unaffected.
 *
 * The body is parsed with `Request.formData()`, which buffers it: size the app's `hardening.maxBodyBytes` for the
 * route (the sum of the files plus their headers).
 */
import { BadRequestError, PayloadTooLargeError, UnsupportedMediaTypeError } from '@rexezuge/errors';
import type { MultipartBody, MultipartFile } from '@rexezuge/contracts';

/**
 * The routes registered with a multipart body, so the content-type guard can admit them (and only them).
 */
class MultipartRegistry {
  private readonly routes: { method: string; segments: readonly string[]; wildcard: boolean }[] = [];

  add(method: string, template: string): void {
    const segments = template.split('/');
    const last = segments.at(-1) ?? '';
    const wildcard = last === '*' || (last.startsWith(':') && last.endsWith('*'));
    this.routes.push({ method: method.toUpperCase(), segments: wildcard ? segments.slice(0, -1) : segments, wildcard });
  }

  /**
   * Whether `method` + `pathname` is a registered multipart route. Segment by segment: a `:name` segment matches any
   * one non-empty segment and a trailing wildcard one or more, so there is no pattern to backtrack.
   */
  admits(method: string, pathname: string): boolean {
    const upper = method.toUpperCase();
    const parts = pathname.split('/');
    return this.routes.some((route) => {
      if (route.method !== upper) return false;
      if (route.wildcard ? parts.length <= route.segments.length : parts.length !== route.segments.length) return false;
      return route.segments.every((segment, index) => {
        const part = parts[index] ?? '';
        return segment.startsWith(':') ? part !== '' : segment === part;
      });
    });
  }
}

/**
 * The registry of each `createApiApp` app. A WeakMap, so an app that is dropped drops its registry.
 */
const REGISTRIES = new WeakMap<object, MultipartRegistry>();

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

async function checkFile(file: File, rule: MultipartFile): Promise<void> {
  if (file.size > rule.maxBytes) throw new PayloadTooLargeError('A file in the request is larger than this endpoint allows.');
  const declared = baseType(file.type);
  if (!rule.mediaTypes.includes(declared))
    throw new UnsupportedMediaTypeError('A file in the request has a media type this endpoint does not accept.');
  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  if (matchesSignature(declared, head) === false) {
    throw new UnsupportedMediaTypeError('A file in the request does not match its declared media type.');
  }
}

interface ParsedMultipart {
  fields: unknown;
  files: Record<string, File | undefined>;
}

/**
 * Parse and validate a request's multipart body against its declaration. Throws a `BadRequestError`,
 * `PayloadTooLargeError` or `UnsupportedMediaTypeError`; every message is static (no part name or value is echoed).
 */
async function readMultipart(request: Request, body: MultipartBody): Promise<ParsedMultipart> {
  if (baseType(request.headers.get('content-type') ?? '') !== 'multipart/form-data') {
    throw new UnsupportedMediaTypeError('This endpoint takes multipart/form-data.');
  }
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    throw new BadRequestError('The multipart body could not be read.');
  }
  const fieldShape = (body.fields as { shape?: Record<string, unknown> } | undefined)?.shape ?? {};
  const seen = new Set<string>();
  const textValues: [string, string][] = [];
  const fileValues = new Map<string, File>();
  for (const [name, value] of form) {
    if (seen.has(name)) throw new BadRequestError('A part of the request is repeated.');
    seen.add(name);
    if (Object.hasOwn(body.files, name)) {
      if (typeof value === 'string') throw new BadRequestError('A part of the request must be a file.');
      fileValues.set(name, value);
    } else if (Object.hasOwn(fieldShape, name)) {
      if (typeof value !== 'string') throw new BadRequestError('A part of the request must be text.');
      textValues.push([name, value]);
    } else {
      throw new BadRequestError('The request has a part this endpoint does not accept.');
    }
  }

  const files: [string, File | undefined][] = [];
  for (const [name, rule] of Object.entries(body.files)) {
    const file = fileValues.get(name);
    if (file === undefined) {
      if (rule.optional !== true) throw new BadRequestError('A required file is missing from the request.');
      files.push([name, undefined]);
      continue;
    }
    await checkFile(file, rule);
    files.push([name, file]);
  }

  let fields: unknown = {};
  if (body.fields !== undefined) {
    const parsed = body.fields.safeParse(Object.fromEntries(textValues));
    if (!parsed.success) {
      const names = [...new Set(parsed.error.issues.map((issue) => issue.path.map(String).join('.')))].filter((path) => path !== '');
      throw new BadRequestError(names.length === 0 ? 'The form fields are invalid.' : `Invalid form field: ${names.join(', ')}`);
    }
    fields = parsed.data;
  }
  return { fields, files: Object.fromEntries(files) };
}

export { MultipartRegistry, REGISTRIES, matchesSignature, readMultipart };
export type { ParsedMultipart };
