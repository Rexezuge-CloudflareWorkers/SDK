/**
 * `defineEndpoint`: one object that describes a route to both ends.
 *
 * Twelve repos hand-copied their API's request and response shapes into
 * `apps/web/src/types.ts`, and a copy is the half of a contract nobody checks:
 * a renamed field compiled on both sides and failed only in a browser. An
 * endpoint here is the single source. The backend turns it into a chanfana
 * route (`@rexezuge/http/hono`'s `routeFromEndpoint`), whose schema validates the
 * request and documents the responses. The SPA turns it into a typed call
 * (`@rexezuge/web`'s `createContractClient`). There is no code generation, so
 * there is no generated file to go stale.
 *
 * ## Closed
 *
 * - The definition is **validated once**, at module load: a malformed path, a
 *   `:param` without a schema entry (or a schema entry without a `:param`), a
 *   `GET` with a body, an error status outside 400–599. Each throws a
 *   `TypeError`, so a bad contract fails every test that imports it.
 * - The result is **frozen**, and only `defineEndpoint` makes one
 *   (`isEndpoint` checks a private brand), so a contract cannot be patched
 *   after the backend registered it.
 * - The errors every endpoint can produce are **implied**, never forgotten:
 *   `400` when it validates input, `401`/`403` on an authenticated surface,
 *   `500` always. `errors` adds to that set.
 *
 * ## Open
 *
 * Your schemas (zod 4, the major chanfana 3 uses), `summary`/`description`/
 * `tags`, the auth surface, and the extra error statuses with your own wording.
 *
 * This module imports nothing from zod at runtime. It only reads `.shape` from
 * a params object, so zod is a peer you need to *write* a contract, and the
 * client bundle carries no second copy.
 */
import type * as z from 'zod';
import { pathParamNames } from './path.ts';
import type { PathParamNames, PathValue } from './path.ts';

type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';

/**
 * Which authenticated surface serves the endpoint.
 *
 * - `access`: Cloudflare Access (`accessAuth`), the SPA's `/user/*` surface.
 * - `apiKey`: a key or token surface (`apiKeyAuth`).
 * - `public`: no authentication.
 *
 * The backend adapter fails closed on it. An `access` or `apiKey` endpoint
 * served without an authenticated user answers `401`, even if the app forgot
 * to mount the auth middleware on its path.
 */
type AuthSurface = 'access' | 'apiKey' | 'public';

/**
Extra error statuses: a list (catalog wording) or status → description.
*/
type EndpointErrors = readonly number[] | Readonly<Record<number, string>>;

/**
 * A non-JSON success response: `{ kind: 'text' }` is `text/plain`. The handler returns a string, the OpenAPI
 * schema documents `string` under that media type, and the client resolves it to the string, unparsed.
 */
interface TextResponse {
  readonly kind: 'text';
  /**
  The media type, any `text/*`. Defaults to `text/plain`.
  */
  readonly mediaType?: `text/${string}`;
}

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
 * The success statuses an endpoint may declare. `204` is the only one without a body; `205` and `206` are
 * absent because they change how the client treats the document, which a JSON contract does not model.
 */
type SuccessStatus = 200 | 201 | 202 | 203 | 204;

/**
 * What you write. `response: null` declares a `204 No Content` endpoint, and
 * the client resolves it to `null`; `response: { kind: 'text' }` a text body (see {@link TextResponse}).
 */
interface EndpointDefinition {
  method: HttpMethod;
  path: string;
  summary?: string;
  description?: string;
  tags?: readonly string[];
  auth: AuthSurface;
  /**
  Required when `path` has `:params`; its keys must be exactly those names.
  */
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType | MultipartBody;
  response: z.ZodType | TextResponse | null;
  /**
   * The success status. Defaults to `200`, or `204` for `response: null`. `201` (created), `202` (accepted) and
   * `203` carry the response body; `204` means **no body** and is the only status `response: null` may take, and
   * the only one it must. The adapter answers it, OpenAPI documents it and the client accepts it.
   */
  status?: SuccessStatus;
  errors?: EndpointErrors;
}

/**
One documented error status. `description` is `null` for the catalog wording.
*/
interface EndpointError {
  status: number;
  description: string | null;
}

declare const ENDPOINT_BRAND: unique symbol;

/**
 * A defined endpoint: your definition, frozen, plus the derived facts both
 * adapters read.
 */
type Endpoint<D extends EndpointDefinition = EndpointDefinition> = Readonly<D> & {
  readonly [ENDPOINT_BRAND]: true;
  /**
  The template's parameter names, in order.
  */
  readonly pathParams: readonly string[];
  /**
  Every error status the endpoint documents: implied ones first, then yours.
  */
  readonly errorResponses: readonly EndpointError[];
  /**
  The success status, resolved: what `status` declared, else `204` for a null response, else `200`.
  */
  readonly successStatus: SuccessStatus;
};

/**
`params` is required by the type as soon as the template has a `:name`.
*/
type RequireParams<D extends EndpointDefinition> = [PathParamNames<D['path']>] extends [never]
  ? unknown
  : { params: z.ZodObject<Record<PathParamNames<D['path']>, z.ZodType>> };

/**
The empty slot set: an endpoint that takes no input.
*/
type NoSlots = Record<never, never>;

type Simplify<T> = { [K in keyof T]: T[K] };

/**
`{ key: T }` when `T` must be given, `{ key?: T }` when it may be omitted.
*/
type Slot<K extends string, T> = undefined extends T ? { [P in K]?: T } : NoSlots extends T ? { [P in K]?: T } : { [P in K]: T };

/**
 * What a caller passes: `params` (typed from the schema, or from the template's
 * names), `query` and `body` (each a zod *input*), each present only when the
 * endpoint declares it.
 */
type EndpointInput<E extends EndpointDefinition> = Simplify<
  (E extends { params: infer P extends z.ZodType }
    ? { params: z.input<P> }
    : [PathParamNames<E['path']>] extends [never]
      ? NoSlots
      : { params: Record<PathParamNames<E['path']>, PathValue> }) &
    (E extends { query: infer Q extends z.ZodType } ? Slot<'query', z.input<Q>> : NoSlots) &
    (E extends { body: MultipartBody }
      ? { body: FormData }
      : E extends { body: infer B extends z.ZodType }
        ? Slot<'body', z.input<B>>
        : NoSlots)
>;

/**
What the handler receives: the same slots, as validated zod *output*.
*/
type EndpointServerInput<E extends EndpointDefinition> = Simplify<
  (E extends { params: infer P extends z.ZodType } ? { params: z.output<P> } : NoSlots) &
    (E extends { query: infer Q extends z.ZodType } ? { query: z.output<Q> } : NoSlots) &
    (E extends { body: infer B extends MultipartBody }
      ? { body: MultipartInput<B> }
      : E extends { body: infer B extends z.ZodType }
        ? { body: z.output<B> }
        : NoSlots)
>;

/**
What a handler receives for a {@link MultipartBody}: the validated text `fields`, and each declared file (`undefined`
only for an `optional` one that was not sent).
*/
type MultipartInput<M extends MultipartBody> = {
  fields: M extends { fields: infer F extends z.ZodType } ? z.output<F> : Record<never, never>;
  files: { [K in keyof M['files']]: M['files'][K] extends { optional: true } ? File | undefined : File };
};

/**
What the client resolves to: the response schema's output, or `null` for a 204.
*/
type EndpointOutput<E extends EndpointDefinition> = E extends { response: TextResponse }
  ? string
  : E extends { response: infer R extends z.ZodType }
    ? z.output<R>
    : null;

/**
What a handler returns for serialization: the response schema's *input*, or `null`.
*/
type EndpointResult<E extends EndpointDefinition> = E extends { response: TextResponse }
  ? string
  : E extends { response: infer R extends z.ZodType }
    ? z.input<R>
    : null;

const METHODS: readonly HttpMethod[] = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];
const AUTH_SURFACES: readonly AuthSurface[] = ['access', 'apiKey', 'public'];
const SUCCESS_STATUSES: readonly SuccessStatus[] = [200, 201, 202, 203, 204];

function resolveSuccessStatus(definition: EndpointDefinition): SuccessStatus {
  const { status, response } = definition;
  if (status === undefined) return response === null ? 204 : 200;
  if (!SUCCESS_STATUSES.includes(status)) fail(definition, `status must be one of ${SUCCESS_STATUSES.join(', ')}`);
  if (response === null && status !== 204) fail(definition, `a null response is 204 No Content, not ${status}`);
  if (response !== null && status === 204) fail(definition, 'status 204 has no body: declare response: null (or pick another status)');
  return status;
}

/**
Whether a response declaration is the text form (a zod schema has no `kind`).
*/
function isTextResponse(response: EndpointDefinition['response']): response is TextResponse {
  return typeof response === 'object' && response !== null && (response as { kind?: unknown }).kind === 'text';
}

/**
The media type of a text response.
*/
function textMediaType(response: TextResponse): string {
  return response.mediaType ?? 'text/plain';
}

/**
Whether a body declaration is the multipart form (a zod schema has no `kind`).
*/
function isMultipartBody(body: EndpointDefinition['body']): body is MultipartBody {
  return typeof body === 'object' && body !== null && (body as { kind?: unknown }).kind === 'multipart';
}

const PART_NAME = /^\w[\w.-]{0,63}$/;
const MEDIA_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]{0,126}\/[a-z0-9][a-z0-9!#$&^_.+-]{0,126}$/;

function checkMultipart(definition: EndpointDefinition, body: MultipartBody): void {
  if (typeof body.files !== 'object' || body.files === null) fail(definition, 'multipart body needs a files map');
  const fileNames = Object.keys(body.files);
  if (fileNames.length === 0) fail(definition, 'multipart body must declare at least one file');
  const fieldShape = body.fields === undefined ? undefined : (body.fields as { shape?: unknown }).shape;
  if (body.fields !== undefined && (typeof fieldShape !== 'object' || fieldShape === null)) {
    fail(definition, 'multipart fields must be a zod object schema');
  }
  const fieldNames = typeof fieldShape === 'object' && fieldShape !== null ? Object.keys(fieldShape) : [];
  for (const name of [...fileNames, ...fieldNames]) {
    if (!PART_NAME.test(name) || name === '__proto__') fail(definition, `multipart part name "${name}" must match ${String(PART_NAME)}`);
  }
  for (const name of fileNames) {
    if (fieldNames.includes(name)) fail(definition, `multipart part "${name}" is both a field and a file`);
    const file = body.files[name];
    if (!Number.isSafeInteger(file.maxBytes) || file.maxBytes <= 0) fail(definition, `multipart file "${name}" needs a positive maxBytes`);
    if (!Array.isArray(file.mediaTypes) || file.mediaTypes.length === 0) fail(definition, `multipart file "${name}" needs mediaTypes`);
    for (const type of file.mediaTypes) {
      if (typeof type !== 'string' || !MEDIA_TYPE.test(type)) {
        fail(definition, `multipart file "${name}" mediaType must be an exact lower-case type/subtype, not ${String(type)}`);
      }
    }
  }
}

/**
Endpoints `defineEndpoint` made: the brand that cannot be forged by spreading.
*/
const DEFINED = new WeakSet<object>();

function fail(definition: { method?: unknown; path?: unknown }, problem: string): never {
  throw new TypeError(`Invalid endpoint ${String(definition.method)} ${String(definition.path)}: ${problem}`);
}

function checkParams(definition: EndpointDefinition, names: readonly string[]): void {
  if (definition.params === undefined) {
    if (names.length > 0) fail(definition, `path declares ${names.map((name) => `:${name}`).join(', ')} but no params schema`);
    return;
  }
  const shape = (definition.params as { shape?: unknown }).shape;
  if (typeof shape !== 'object' || shape === null) fail(definition, 'params must be a zod object schema');
  const keys = Object.keys(shape).sort((left, right) => left.localeCompare(right));
  const expected = [...names].sort((left, right) => left.localeCompare(right));
  if (keys.join(',') !== expected.join(',')) {
    fail(definition, `params keys [${keys.join(', ')}] must match the path's [${expected.join(', ')}]`);
  }
}

function normalizeErrors(definition: EndpointDefinition): EndpointError[] {
  const implied: number[] = [];
  if (definition.params !== undefined || definition.query !== undefined || definition.body !== undefined) implied.push(400);
  if (isMultipartBody(definition.body)) implied.push(413, 415);
  if (definition.auth !== 'public') implied.push(401, 403);
  implied.push(500);

  const given: EndpointError[] = Array.isArray(definition.errors)
    ? (definition.errors as readonly number[]).map((status) => ({ status, description: null }))
    : Object.entries((definition.errors ?? {}) as Readonly<Record<number, string>>).map(([status, description]) => ({
        status: Number(status),
        description,
      }));
  for (const { status } of given) {
    if (!Number.isInteger(status) || status < 400 || status > 599) fail(definition, `error status ${status} is not 400–599`);
  }

  const byStatus = new Map<number, EndpointError>();
  for (const status of implied) byStatus.set(status, { status, description: null });
  // Yours win: the same status with your wording replaces the catalog one.
  for (const entry of given) byStatus.set(entry.status, Object.freeze({ ...entry }));
  return [...byStatus.values()].sort((left, right) => left.status - right.status).map((entry) => Object.freeze(entry));
}

/**
 * Define one endpoint.
 *
 * ```ts
 * const getItem = defineEndpoint({
 *   method: 'GET',
 *   path: '/user/items/:id',
 *   auth: 'access',
 *   params: z.object({ id: z.string() }),
 *   response: Item,
 *   errors: { 404: 'No such item' },
 * });
 * ```
 */
function defineEndpoint<const D extends EndpointDefinition>(definition: D & RequireParams<D>): Endpoint<D> {
  if (!METHODS.includes(definition.method)) fail(definition, `method must be one of ${METHODS.join(', ')}`);
  if (!AUTH_SURFACES.includes(definition.auth)) fail(definition, `auth must be one of ${AUTH_SURFACES.join(', ')}`);
  if (definition.response === undefined) fail(definition, "response is required (a schema, { kind: 'text' }, or null for 204)");
  if (isTextResponse(definition.response) && !/^text\/[\w.+-]+$/.test(textMediaType(definition.response))) {
    fail(definition, `text response mediaType ${textMediaType(definition.response)} must be text/*`);
  }
  if (definition.method === 'GET' && definition.body !== undefined) fail(definition, 'a GET endpoint cannot declare a body');
  if (isMultipartBody(definition.body)) checkMultipart(definition, definition.body);
  let names: string[];
  try {
    names = pathParamNames(definition.path);
  } catch (error: unknown) {
    fail(definition, (error as Error).message);
  }
  checkParams(definition, names);

  const endpoint = {
    ...definition,
    ...(isMultipartBody(definition.body) && { body: freezeMultipart(definition.body) }),
    ...(definition.tags !== undefined && { tags: Object.freeze([...definition.tags]) }),
    pathParams: Object.freeze(names),
    errorResponses: Object.freeze(normalizeErrors(definition)),
    successStatus: resolveSuccessStatus(definition),
  };
  Object.freeze(endpoint);
  DEFINED.add(endpoint);
  return endpoint as unknown as Endpoint<D>;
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

/**
Whether `value` came from `defineEndpoint`.
*/
function isEndpoint(value: unknown): value is Endpoint {
  return typeof value === 'object' && value !== null && DEFINED.has(value);
}

export { defineEndpoint, isEndpoint, isMultipartBody, isTextResponse, textMediaType };
export type {
  AuthSurface,
  Endpoint,
  EndpointDefinition,
  EndpointError,
  EndpointErrors,
  EndpointInput,
  EndpointOutput,
  EndpointResult,
  EndpointServerInput,
  HttpMethod,
  MultipartBody,
  MultipartFile,
  MultipartInput,
  SuccessStatus,
  TextResponse,
};
