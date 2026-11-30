/**
 * Multipart request bodies of a contract: the declaration types, their definition-time checks and the frozen copy.
 * Imports nothing from `endpoint.ts` (which imports this), so there is no cycle.
 */
import type * as z from 'zod';

/**
 * One file part of a {@link MultipartBody}. Both limits are closed: a part over `maxBytes` is `413`, a part whose
 * media type is not listed is `415`.
 */
interface MultipartFile {
  /**
  The most bytes this part may carry (a positive safe integer). Enforced on top of the app's body cap.
  */
  readonly maxBytes: number;
  /**
   * The accepted media types, exact and lower-case (`'image/png'`; no wildcards, no parameters). The part's declared
   * type must be listed. For `image/png`, `image/jpeg`, `image/gif` and `image/webp` the leading bytes must also match
   * that format's signature (a script labelled `image/png` is refused); any other type is checked by its declaration only.
   */
  readonly mediaTypes: readonly string[];
  /**
  Absent is a `400`. Defaults to required.
  */
  readonly optional?: boolean;
}

/**
 * A `multipart/form-data` body: text `fields` (validated by a zod object, whose inputs are strings) and named `files`.
 * The server refuses every part it does not declare (`400`), a repeated part (`400`) and a request whose
 * `Content-Type` is not `multipart/form-data` (`415`). The route is admitted by the content-type guard on its own
 * method and path only. The client passes a `FormData` through untouched.
 */
interface MultipartBody {
  readonly kind: 'multipart';
  readonly fields?: z.ZodObject;
  readonly files: Readonly<Record<string, MultipartFile>>;
}

/**
What a handler receives for a {@link MultipartBody}: the validated text `fields`, and each declared file (`undefined`
only for an `optional` one that was not sent).
*/
type MultipartInput<M extends MultipartBody> = {
  fields: M extends { fields: infer F extends z.ZodType } ? z.output<F> : Record<never, never>;
  files: { [K in keyof M['files']]: M['files'][K] extends { optional: true } ? File | undefined : File };
};

/**
Whether a body declaration is the multipart form (a zod schema has no `kind`).
*/
function isMultipartBody(body: unknown): body is MultipartBody {
  return typeof body === 'object' && body !== null && (body as { kind?: unknown }).kind === 'multipart';
}

const PART_NAME = /^\w[\w.-]{0,63}$/;
const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;

function checkMultipart(body: MultipartBody, fail: (problem: string) => never): void {
  if (typeof body.files !== 'object' || body.files === null) fail('multipart body needs a files map');
  const fileNames = Object.keys(body.files);
  if (fileNames.length === 0) fail('multipart body must declare at least one file');
  const fieldShape = body.fields === undefined ? undefined : (body.fields as { shape?: unknown }).shape;
  if (body.fields !== undefined && (typeof fieldShape !== 'object' || fieldShape === null)) {
    fail('multipart fields must be a zod object schema');
  }
  const fieldNames = typeof fieldShape === 'object' && fieldShape !== null ? Object.keys(fieldShape) : [];
  for (const name of [...fileNames, ...fieldNames]) {
    if (!PART_NAME.test(name) || name === '__proto__') fail(`multipart part name "${name}" must match ${String(PART_NAME)}`);
  }
  for (const name of fileNames) {
    if (fieldNames.includes(name)) fail(`multipart part "${name}" is both a field and a file`);
    const file = body.files[name];
    if (!Number.isSafeInteger(file.maxBytes) || file.maxBytes <= 0) fail(`multipart file "${name}" needs a positive maxBytes`);
    if (!Array.isArray(file.mediaTypes) || file.mediaTypes.length === 0) fail(`multipart file "${name}" needs mediaTypes`);
    for (const type of file.mediaTypes) {
      if (typeof type !== 'string' || !MEDIA_TYPE.test(type)) {
        fail(`multipart file "${name}" mediaType must be an exact lower-case type/subtype, not ${String(type)}`);
      }
    }
  }
}

/**
A frozen deep copy, so the limits cannot be patched after the backend registered the route.
*/
function freezeMultipart(body: MultipartBody): MultipartBody {
  const files = Object.fromEntries(
    Object.entries(body.files).map(([name, file]) => [
      name,
      Object.freeze({ ...file, mediaTypes: Object.freeze(file.mediaTypes.map((type) => type.toLowerCase())) }),
    ]),
  );
  return Object.freeze({ ...body, files: Object.freeze(files) });
}

export { checkMultipart, freezeMultipart, isMultipartBody };
export type { MultipartBody, MultipartFile, MultipartInput };
