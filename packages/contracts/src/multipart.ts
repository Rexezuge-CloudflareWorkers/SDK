/**
 * Multipart request bodies of a contract: the declaration types and the frozen copy. Their definition-time checks are
 * in `multipartCheck.ts`. Imports nothing from `endpoint.ts` (which imports this), so there is no cycle.
 */
import type * as z from 'zod';

/**
 * One named file part of a {@link MultipartBody}. Both limits are closed: a part over `maxBytes` is `413`, a part whose
 * media type is not allowed is `415`.
 */
interface MultipartFile {
  /**
  The most bytes this part may carry (a positive safe integer). Enforced on top of the app's body cap.
  */
  readonly maxBytes: number;
  /**
   * The accepted media types, lower-case, no parameters: exact (`'image/png'`) or one wildcard **family**
   * (`'image/*'`, `'video/*'`, `'audio/*'`, `'text/*'`). A bare any-type wildcard is refused at definition time.
   *
   * The part's declared type must be listed or fall in a listed family (`415` otherwise). Whatever the list says, a
   * declared type the kit can sniff (`image/png`, `image/jpeg`, `image/gif`, `image/webp`, `image/avif`,
   * `application/pdf`) must also match its leading bytes (a script labelled `image/png` is refused), also under a
   * wildcard. Any other type is checked by its declaration only, which the client controls.
   */
  readonly mediaTypes: readonly string[];
  /**
  Absent is a `400`. Defaults to required.
  */
  readonly optional?: boolean;
}

/**
 * A repeated or indexed file part, the Discord webhook shape: `files[0]`, `files[1]`, ... Strictly bounded: at most
 * `maxCount` parts (an index is decimal, with no leading zero, below `maxCount`), each at most `maxBytes`, all together
 * at most `maxTotalBytes`. A part named otherwise is still `400`, and so is a repeated index. The handler receives the
 * files as an array in index order (empty only when `optional`). `mediaTypes` and the sniffing are those of
 * {@link MultipartFile}.
 */
interface MultipartFilePattern {
  /**
  The part-name template: a name, then `[n]`. `'files[n]'` matches `files[0]` to `files[maxCount - 1]`.
  */
  readonly pattern: `${string}[n]`;
  /**
  The most parts (1 to 100).
  */
  readonly maxCount: number;
  readonly maxBytes: number;
  /**
  The most bytes over all the parts (`413` beyond it). Defaults to `maxBytes * maxCount`; it may only lower that.
  */
  readonly maxTotalBytes?: number;
  readonly mediaTypes: readonly string[];
  /**
  `true` admits no file at all (an empty array). Defaults to required: at least one.
  */
  readonly optional?: boolean;
}

/**
Either kind of file declaration.
*/
type MultipartFileSpec = MultipartFile | MultipartFilePattern;

/**
 * A `multipart/form-data` body: text `fields` (validated by a zod object, whose inputs are strings) and named `files`.
 * The server refuses every part it does not declare (`400`), a repeated part (`400`) and a request whose
 * `Content-Type` is not `multipart/form-data` (`415`). The route is admitted by the content-type guard on its own
 * method and path only. The client passes a `FormData` through untouched.
 */
interface MultipartBody {
  readonly kind: 'multipart';
  readonly fields?: z.ZodObject;
  readonly files: Readonly<Record<string, MultipartFileSpec>>;
}

/**
 * A body that is either JSON or multipart (the Discord webhook: `payload_json` plus `files[n]`). One `json` schema
 * validates both forms: the JSON form directly, the multipart form through its `jsonField` part, so the handler gets
 * `{ json, files }` either way. The content-type guard admits exactly `application/json` and `multipart/form-data`
 * on the route; OpenAPI documents both; the client sends `FormData` as is and anything else as JSON.
 *
 * Every file must be `optional`, because the JSON form carries none (its `files` are `undefined` or `[]`).
 */
interface JsonOrMultipartBody {
  readonly kind: 'json-or-multipart';
  readonly json: z.ZodType;
  readonly multipart: {
    /**
    The text part holding the JSON document, e.g. `'payload_json'`. Required in the multipart form.
    */
    readonly jsonField: string;
    readonly files: Readonly<Record<string, MultipartFileSpec>>;
  };
}

/**
What a handler receives for a set of file declarations: a file (`undefined` only for an `optional` one that was not
sent), or an array for a {@link MultipartFilePattern}.
*/
type FilesInput<F extends Readonly<Record<string, MultipartFileSpec>>> = {
  [K in keyof F]: F[K] extends { pattern: string } ? File[] : F[K] extends { optional: true } ? File | undefined : File;
};

/**
What a handler receives for a {@link MultipartBody}: the validated text `fields`, and each declared file.
*/
type MultipartInput<M extends MultipartBody> = {
  fields: M extends { fields: infer F extends z.ZodType } ? z.output<F> : Record<never, never>;
  files: FilesInput<M['files']>;
};

/**
What a handler receives for a {@link JsonOrMultipartBody}: the validated `json`, and the files (none in the JSON form).
*/
type JsonOrMultipartInput<B extends JsonOrMultipartBody> = {
  json: z.output<B['json']>;
  files: FilesInput<B['multipart']['files']>;
};

/**
Whether a body declaration is the multipart form (a zod schema has no `kind`).
*/
function isMultipartBody(body: unknown): body is MultipartBody {
  return typeof body === 'object' && body !== null && (body as { kind?: unknown }).kind === 'multipart';
}

/**
Whether a body declaration is the JSON-or-multipart form.
*/
function isJsonOrMultipartBody(body: unknown): body is JsonOrMultipartBody {
  return typeof body === 'object' && body !== null && (body as { kind?: unknown }).kind === 'json-or-multipart';
}

/**
Whether a file declaration is an indexed {@link MultipartFilePattern}.
*/
function isFilePattern(spec: MultipartFileSpec): spec is MultipartFilePattern {
  return Object.hasOwn(spec, 'pattern');
}

/**
 * The part-name prefix of a pattern: `'files[n]'` is `'files'`.
 */
function patternPrefix(pattern: string): string {
  return pattern.slice(0, -3);
}

function freezeFiles(files: Readonly<Record<string, MultipartFileSpec>>): Readonly<Record<string, MultipartFileSpec>> {
  return Object.freeze(
    Object.fromEntries(
      Object.entries(files).map(([name, file]) => [
        name,
        Object.freeze({ ...file, mediaTypes: Object.freeze(file.mediaTypes.map((type) => type.toLowerCase())) }),
      ]),
    ),
  );
}

/**
A frozen deep copy, so the limits cannot be patched after the backend registered the route.
*/
function freezeMultipart<B extends MultipartBody | JsonOrMultipartBody>(body: B): B {
  if (isJsonOrMultipartBody(body)) {
    return Object.freeze({
      ...body,
      multipart: Object.freeze({ ...body.multipart, files: freezeFiles(body.multipart.files) }),
    }) as unknown as B;
  }
  return Object.freeze({ ...body, files: freezeFiles(body.files) }) as unknown as B;
}

export { freezeMultipart, isFilePattern, isJsonOrMultipartBody, isMultipartBody, patternPrefix };
export type {
  FilesInput,
  JsonOrMultipartBody,
  JsonOrMultipartInput,
  MultipartBody,
  MultipartFile,
  MultipartFilePattern,
  MultipartFileSpec,
  MultipartInput,
};
