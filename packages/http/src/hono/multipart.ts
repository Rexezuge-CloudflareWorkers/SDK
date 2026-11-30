/**
 * The server half of a contract's `multipart/form-data` body.
 *
 * ## Closed
 *
 * - Only declared parts are accepted. An unknown part, a repeated part, a file where a text field was declared (or the
 *   reverse), and a body that is not parseable `multipart/form-data` are `400`; a declared file that is missing is
 *   `400` unless it is `optional`.
 * - Each file's `maxBytes` is enforced after the app's body cap (`413`); its declared media type must be in its
 *   allow-list or inside a listed `family/*` (`415`), and for the common image formats and PDF the leading bytes must
 *   match the declared type's signature, exact or wildcard (`415`): a script uploaded as `image/png` is refused. A type
 *   without a known signature is checked by its declaration only, which the client controls.
 * - An indexed pattern (`files[n]`) takes `files[0]` to `files[maxCount - 1]` and nothing else (decimal, no leading
 *   zero, each index once): a count cap, a per-file cap and a total cap (`413`), unknown parts still `400`.
 * - `json-or-multipart` bodies are parsed in `jsonOrMultipart.ts` from the same pieces.
 * - A multipart endpoint registered through `registerContract` is admitted by the content-type guard for **its own
 *   method and path only**, and for it the guard accepts `multipart/form-data` and nothing else (a `json-or-multipart`
 *   route: exactly `application/json` and `multipart/form-data`). Every other route
 *   keeps the app's allow-list. The origin guard is unaffected.
 *
 * The body is parsed with `Request.formData()`, which buffers it: size the app's `hardening.maxBodyBytes` for the
 * route (the sum of the files plus their headers).
 */
import { BadRequestError, UnsupportedMediaTypeError } from '@rexezuge/errors';
import type { JsonOrMultipartBody, MultipartBody } from '@rexezuge/contracts';
import { addFile, baseType, locateFile, newFileParts, resolveFiles } from './multipartFiles.ts';
import type { FileParts, FileSpecs } from './multipartFiles.ts';

const MULTIPART_TYPE = 'multipart/form-data';

/**
 * The routes registered with a multipart body, so the content-type guard can admit them (and only them), each with
 * the media types the route accepts.
 */
class MultipartRegistry {
  private readonly routes: { method: string; segments: readonly string[]; wildcard: boolean; types: readonly string[] }[] = [];

  add(method: string, template: string, types: readonly string[] = [MULTIPART_TYPE]): void {
    const segments = template.split('/');
    const last = segments.at(-1) ?? '';
    const wildcard = last === '*' || (last.startsWith(':') && last.endsWith('*'));
    this.routes.push({ method: method.toUpperCase(), segments: wildcard ? segments.slice(0, -1) : segments, wildcard, types });
  }

  /**
   * The media types of the registered multipart route `method` + `pathname` names, or `null` when it is none. Segment
   * by segment: a `:name` segment matches any one non-empty segment and a trailing wildcard one or more, so there is
   * no pattern to backtrack.
   */
  typesFor(method: string, pathname: string): readonly string[] | null {
    const upper = method.toUpperCase();
    const parts = pathname.split('/');
    const route = this.routes.find((candidate) => {
      if (candidate.method !== upper) return false;
      if (candidate.wildcard ? parts.length <= candidate.segments.length : parts.length !== candidate.segments.length) return false;
      return candidate.segments.every((segment, index) => {
        const part = parts[index] ?? '';
        return segment.startsWith(':') ? part !== '' : segment === part;
      });
    });
    return route?.types ?? null;
  }

  /**
  Whether `method` + `pathname` is a registered multipart route.
  */
  admits(method: string, pathname: string): boolean {
    return this.typesFor(method, pathname) !== null;
  }
}

/**
 * The registry of each `createApiApp` app. A WeakMap, so an app that is dropped drops its registry.
 */
const REGISTRIES = new WeakMap<object, MultipartRegistry>();

/**
 * What a form carried, sorted by what each part is. Throws `BadRequestError` for an unknown or repeated part, a file
 * where text was declared (or the reverse). `jsonField` is the one text part a `json-or-multipart` body adds.
 */
function collectParts(
  form: FormData,
  rules: { files: FileSpecs; textFields: ReadonlySet<string>; jsonField?: string },
): { text: [string, string][]; json: string | null; files: FileParts } {
  const seen = new Set<string>();
  const text: [string, string][] = [];
  const files = newFileParts();
  let json: string | null = null;
  for (const [name, value] of form) {
    if (seen.has(name)) throw new BadRequestError('A part of the request is repeated.');
    seen.add(name);
    const at = locateFile(name, rules.files);
    if (name === rules.jsonField) {
      if (typeof value !== 'string') throw new BadRequestError('A part of the request must be text.');
      json = value;
    } else if (at !== null) {
      if (typeof value === 'string') throw new BadRequestError('A part of the request must be a file.');
      addFile(files, at, value);
    } else if (rules.textFields.has(name)) {
      if (typeof value !== 'string') throw new BadRequestError('A part of the request must be text.');
      text.push([name, value]);
    } else {
      throw new BadRequestError('The request has a part this endpoint does not accept.');
    }
  }
  return { text, json, files };
}

async function readForm(request: Request): Promise<FormData> {
  if (baseType(request.headers.get('content-type') ?? '') !== MULTIPART_TYPE) {
    throw new UnsupportedMediaTypeError('This endpoint takes multipart/form-data.');
  }
  try {
    return await request.formData();
  } catch {
    throw new BadRequestError('The multipart body could not be read.');
  }
}

interface ParsedMultipart {
  fields: unknown;
  files: Record<string, File | File[] | undefined>;
}

/**
 * Parse and validate a request's multipart body against its declaration. Throws a `BadRequestError`,
 * `PayloadTooLargeError` or `UnsupportedMediaTypeError`; every message is static (no part name or value is echoed).
 */
async function readMultipart(request: Request, body: MultipartBody): Promise<ParsedMultipart> {
  const form = await readForm(request);
  const fieldShape = (body.fields as { shape?: Record<string, unknown> } | undefined)?.shape ?? {};
  const parts = collectParts(form, { files: body.files, textFields: new Set(Object.keys(fieldShape)) });
  const files = await resolveFiles(body.files, parts.files);

  let fields: unknown = {};
  if (body.fields !== undefined) {
    const parsed = body.fields.safeParse(Object.fromEntries(parts.text));
    if (!parsed.success) {
      const names = [...new Set(parsed.error.issues.map((issue) => issue.path.map(String).join('.')))].filter((path) => path !== '');
      throw new BadRequestError(names.length === 0 ? 'The form fields are invalid.' : `Invalid form field: ${names.join(', ')}`);
    }
    fields = parsed.data;
  }
  return { fields, files };
}

/**
 * The multipart form of a `json-or-multipart` body: the `jsonField` part's text (a JSON document, checked to parse
 * here and validated by the route's own schema afterwards) and the checked files.
 */
async function readJsonPart(
  request: Request,
  body: JsonOrMultipartBody,
): Promise<{ jsonText: string; files: Record<string, File | File[] | undefined> }> {
  const form = await readForm(request);
  const { files: specs, jsonField } = body.multipart;
  const parts = collectParts(form, { files: specs, textFields: new Set(), jsonField });
  if (parts.json === null) throw new BadRequestError('The JSON part of the request is missing.');
  try {
    JSON.parse(parts.json);
  } catch {
    throw new BadRequestError('The JSON part of the request is not valid JSON.');
  }
  return { jsonText: parts.json, files: await resolveFiles(specs, parts.files) };
}

export { baseType, matchesSignature } from './multipartFiles.ts';
export { MultipartRegistry, readJsonPart, readMultipart, REGISTRIES };
export type { ParsedMultipart };
